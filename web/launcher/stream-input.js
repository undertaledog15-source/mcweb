(() => {
  const S = globalThis.LauncherSocial;
  const endpoint = "http://127.0.0.1:47981/input";
  // The Launcher Streaming app for Windows (tools/stream-app) puts its own input in the page:
  // no helper to run and no key to paste.
  const app = globalThis.launcherHost?.isApp && typeof globalThis.launcherHost.input === "function" ? globalThis.launcherHost : null;
  const position = (e) => [e.x, e.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1);
  const padMasks = [0x1000, 0x2000, 0x4000, 0x8000, 0x100, 0x200, 0, 0,
    0x20, 0x10, 0x40, 0x80, 1, 2, 4, 8, 0x400];
  const padLimits = [0xffff, 255, 255, 32767, 32767, 32767, 32767];
  const KEY = /^(Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2])|(?:Shift|Control|Alt|Meta)(?:Left|Right)|Arrow(?:Up|Down|Left|Right)|Enter|NumpadEnter|Escape|Backspace|Tab|Space|Delete|Insert|Home|End|PageUp|PageDown|CapsLock|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Numpad[0-9]|Numpad(?:Add|Subtract|Multiply|Divide|Decimal))$/;

  function clean(e) {
    if (!e || typeof e !== "object") return null;
    if (e.t === "release" || e.t === "keep") return { t: e.t };
    if (e.t === "key" && typeof e.code === "string" && KEY.test(e.code) && typeof e.down === "boolean") return { t: e.t, code: e.code, down: e.down };
    if (e.t === "button" && [0, 1, 2].includes(e.b) && typeof e.down === "boolean") {
      return position(e) ? { t: e.t, b: e.b, down: e.down, x: e.x, y: e.y } : { t: e.t, b: e.b, down: e.down };
    }
    if (e.t === "move" && position(e)) return { t: e.t, x: e.x, y: e.y };
    if (e.t === "pad" && Array.isArray(e.s) && e.s.length === padLimits.length &&
        padLimits.every((max, i) => Number.isInteger(e.s[i]) && e.s[i] >= (i < 3 ? 0 : -max) && e.s[i] <= max)) {
      return { t: e.t, s: e.s };
    }
    if (e.t === "relative" && [e.x, e.y].every((n) => Number.isInteger(n) && Math.abs(n) <= 2048)) return { t: e.t, x: e.x, y: e.y };
    if (e.t === "wheel" && Number.isInteger(e.y) && Math.abs(e.y) <= 480) return { t: e.t, y: e.y };
    return null;
  }

  function host(onError) {
    let token = null, active = null, queue = [], timer = null, pending = null, lastKeep = 0;
    let movementTimer = null;
    const motion = (packet) => packet.t === "move" || packet.t === "relative";
    const request = async (secret, events, timeout = 2000) => {
      if (app) { if (!app.input(events)) throw new Error("The app's input stopped."); return; }
      const res = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Stream-Key": secret },
        body: JSON.stringify(events), credentials: "omit", redirect: "error",
        targetAddressSpace: "loopback", signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error("The Windows helper rejected the request.");
    };
    const flush = () => {
      clearTimeout(movementTimer);
      movementTimer = null;
      if (active && Date.now() - lastKeep > 8000) {
        active = null;
        queue = [{ t: "release" }];
      }
      if (pending || !token || !queue.length) return;
      const secret = token;
      pending = request(secret, queue.splice(0, 64)).catch(() => {
        if (token === secret) {
          if (active?.readyState === "open") active.send("unpaired");
          queue = []; active = null; token = null; onError();
        }
      }).finally(() => { pending = null; schedule(); });
    };
    // Briefly coalesce motion to avoid an HTTP request per mouse sample.
    // Input transitions and pair heartbeats always flush immediately.
    const schedule = () => {
      if (pending || !queue.length) return;
      if (queue.some((packet) => !motion(packet))) flush();
      else movementTimer ??= setTimeout(flush, 4);
    };
    function release(channel) {
      if (channel && active !== channel) return;
      active = null;
      queue = token ? [{ t: "release" }] : [];
      flush();
    }
    return {
      async pair(secret, stillSharing) {
        if (!(app && secret === "app") && !/^[a-f0-9]{64}$/.test(secret)) throw new Error("Paste the pairing key printed by the Windows helper.");
        if (token) throw new Error("A Windows helper is already paired. Stop sharing before switching helpers.");
        try { await request(secret, [{ t: "release" }], 45_000); }
        catch { throw new Error("Couldn’t pair. Check the helper’s launcher address and key, and allow local network access in your browser."); }
        if (!stillSharing()) return;
        token = secret;
        timer ||= setInterval(flush, 500);
      },
      disconnect() {
        const secret = token;
        const inFlight = pending;
        token = active = null;
        queue = [];
        clearTimeout(movementTimer);
        movementTimer = null;
        clearInterval(timer);
        timer = null;
        if (secret) Promise.resolve(inFlight).then(() => request(secret, [{ t: "release" }])).catch(() => {});
      },
      release,
      receive(channel, raw) {
        if (typeof raw !== "string" || raw.length > 200) return;
        let e;
        try { e = clean(JSON.parse(raw)); } catch { return; }
        if (!e) return;
        if (!token || (active && active !== channel)) {
          if (e.t === "keep" && channel.readyState === "open") channel.send(token ? "busy" : "unpaired");
          return;
        }
        if (e.t === "release") { release(channel); return; }
        if (e.t === "keep") {
          if (!active) channel.send("active");
          active = channel;
          lastKeep = Date.now();
        }
        if (active !== channel) return;
        if (queue.length >= 96) {
          const disposable = queue.findIndex(motion);
          if (disposable >= 0) queue.splice(disposable, 1);
          else { release(channel); channel.send("busy"); return; }
        }
        if (["move", "pad", "button"].includes(e.t) && queue.at(-1)?.t === "move" && (e.t === "move" || position(e))) queue.pop();
        if (e.t === "pad" && queue.at(-1)?.t === "pad" && e.s.slice(0, 3).every((value, i) => value === queue.at(-1).s[i])) queue[queue.length - 1] = e;
        else if (e.t === "relative" && queue.at(-1)?.t === "relative") {
          const last = queue.at(-1);
          last.x = Math.max(-2048, Math.min(2048, last.x + e.x));
          last.y = Math.max(-2048, Math.min(2048, last.y + e.y));
        }
        else queue.push(e);
        schedule();
      },
    };
  }

  function controller(surface, video, channel, onStatus, toggleLock, cursor, keyboard) {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let lastMove = 0;
    let ready = false, direct = false;
    const buttons = new Set();
    const keys = new Map();
    let keyChannel = keyboard?.readyState === "open" ? keyboard : null;
    let pendingKeys = [];
    let keyboardBusy = false;
    let keepRequested = false;
    let lockShortcutDown = false;
    let lastPrimaryUp = -Infinity;
    let frame, lastPad = null;
    const send = (event) => {
      const target = keyChannel && ["key", "keep", "release"].includes(event.t) ? keyChannel : channel;
      if (target.readyState !== "open") return;
      if (cursor && (event.t === "move" || event.t === "button" || event.t === "release")) {
        event.seq = cursor.sequence();
      }
      if (event.t === "move" && cursor && !buttons.size) {
        const fast = cursor.channel();
        if (fast?.readyState === "open") {
          if (fast.bufferedAmount < 1024) {
            try { fast.send(JSON.stringify(event)); } catch { /* the next sample refreshes the cursor */ }
          }
          return;
        }
      }
      // Absolute cursor samples supersede each other. Keep the reliable
      // channel clear for clicks and keys when the network falls behind.
      if (event.t === "move" && channel.bufferedAmount >= 1024) return;
      if (event.t === "relative" && channel.bufferedAmount >= 4096) return;
      target.send(JSON.stringify(event));
    };
    const locked = () => document.pointerLockElement === surface;
    const release = () => {
      send({ t: "release" });
      buttons.clear();
      keys.clear();
      pendingKeys = [];
      keyboardBusy = false;
      keepRequested = false;
      lockShortcutDown = false;
      ready = false;
      lastPad = null;
    };
    const heartbeat = () => {
      if (!document.hidden && document.hasFocus() && (locked() || document.activeElement === surface)) {
        send({ t: "keep", v: 2 });
        keepRequested = true;
      }
    };
    const chromeOS = /CrOS/i.test(navigator.userAgent) || navigator.userAgentData?.platform === "Chrome OS";
    const timer = setInterval(heartbeat, 700);
    const controlStatus = (e) => {
      if (e.currentTarget !== (keyChannel || channel)) return;
      if (!["active", "active-direct", "busy", "unpaired"].includes(e.data)) return;
      direct = e.data === "active-direct";
      ready = direct || e.data === "active";
      keyboardBusy = !ready;
      if (ready) {
        const events = pendingKeys ?? [...new Set(keys.values())].map(code => ({ t: "key", code, down: true, v: 3 }));
        for (const event of events) send(event);
      }
      pendingKeys = ready ? [] : null;
      onStatus(ready ? "Remote control is active." : e.data === "busy" ? "Another viewer is controlling the PC." : "The host must pair the Windows helper.");
    };
    channel.addEventListener("message", controlStatus, options);
    keyChannel?.addEventListener("message", controlStatus, options);
    keyChannel?.addEventListener("close", () => {
      keyChannel = null;
      release();
      heartbeat();
    }, options);
    const key = (code, down) => {
      const event = { t: "key", code, down, v: 3 };
      if (!ready && !keyboardBusy && !keepRequested) heartbeat();
      // On the dedicated ordered channel, the earlier heartbeat authorizes
      // these keys before they arrive, even if its reply is still in flight.
      if (ready || (keyChannel && !keyboardBusy)) send(event);
      else if (!keyboardBusy && pendingKeys) {
        if (pendingKeys.length < 64) pendingKeys.push(event);
        else pendingKeys = null;
      }
    };
    const on = (target, type, listener) => target.addEventListener(type, listener, options);
    on(surface, "focus", heartbeat);
    on(surface, "blur", () => { if (!locked()) release(); });
    on(window, "focus", heartbeat);
    on(window, "blur", release);
    on(document, "visibilitychange", () => { if (document.hidden) release(); });
    on(document, "pointerlockchange", () => { surface.focus({ preventScroll: true }); heartbeat(); });
    const coordinates = (e) => {
      const rect = video.getBoundingClientRect();
      const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight);
      const w = video.videoWidth * scale, h = video.videoHeight * scale;
      if (!(w > 0 && h > 0)) return;
      const x = (e.clientX - rect.left - (rect.width - w) / 2) / w;
      const y = (e.clientY - rect.top - (rect.height - h) / 2) / h;
      if (position({ x, y })) return { x, y };
    };
    const move = (e, raw) => {
      if (!ready) return;
      if (raw !== (direct && "onpointerrawupdate" in surface)) return;
      if (locked()) {
        const clamp = (n) => Math.max(-2048, Math.min(2048, Math.round(n)));
        const samples = direct && e.getCoalescedEvents?.();
        const x = clamp(samples?.length ? samples.reduce((sum, sample) => sum + sample.movementX, 0) : e.movementX);
        const y = clamp(samples?.length ? samples.reduce((sum, sample) => sum + sample.movementY, 0) : e.movementY);
        if (x || y) send({ t: "relative", x, y });
        return;
      }
      if (!direct && performance.now() - lastMove < 8) return;
      lastMove = performance.now();
      const at = coordinates(e);
      if (at) send({ t: "move", ...at });
    };
    on(surface, "pointermove", (e) => move(e, false));
    on(surface, "pointerrawupdate", (e) => move(e, true));
    on(surface, "pointerdown", (e) => {
      e.preventDefault();
      if (e.button === 0) lastPrimaryUp = -Infinity;
      surface.focus({ preventScroll: true });
      if (!ready) heartbeat();
      if (!ready || ![0, 1, 2].includes(e.button) || buttons.has(e.button)) return;
      const at = locked() ? null : coordinates(e);
      buttons.add(e.button);
      if (e.button === 0 && at) cursor?.onPrimaryDown?.(at, performance.now());
      send({ t: "button", b: e.button, down: true, ...at });
    });
    const buttonUp = (e) => {
      if (!buttons.delete(e.button)) return;
      if (e.button === 0) lastPrimaryUp = performance.now();
      send({ t: "button", b: e.button, down: false });
    };
    on(window, "pointerup", buttonUp);
    on(window, "mouseup", buttonUp);
    on(surface, "click", (e) => {
      if (!ready || e.button !== 0 || e.detail === 0 || buttons.has(0) || performance.now() - lastPrimaryUp < 400) return;
      const at = locked() ? null : coordinates(e);
      if (at) cursor?.onPrimaryDown?.(at, performance.now());
      send({ t: "button", b: 0, down: true, ...at });
      send({ t: "button", b: 0, down: false });
    });
    on(surface, "contextmenu", (e) => e.preventDefault());
    on(surface, "pointercancel", release);
    surface.addEventListener("wheel", (e) => {
      if (!ready) return;
      e.preventDefault();
      send({ t: "wheel", y: -Math.sign(e.deltaY) * 120 });
    }, { ...options, passive: false });
    on(surface, "keydown", (e) => {
      if (e.code === "ArrowUp" && (lockShortcutDown || (e.shiftKey && !e.repeat && !keys.has(e.code))) && toggleLock) {
        e.preventDefault();
        if (!lockShortcutDown) { lockShortcutDown = true; toggleLock(); }
        return;
      }
      const code = chromeOS && e.code === "Backquote" ? "MetaLeft"
        : chromeOS && (e.code === "Backslash" || e.code === "IntlBackslash") ? "Escape" : e.code;
      if (!KEY.test(code) || (e.code === "Escape" && locked())) return;
      e.preventDefault();
      // This keyboard's own repeats are passed on; the PC never repeats by itself, so a
      // key-up that comes late over a slow relay can't run the key on.
      if (keys.has(e.code)) {
        if (e.repeat && ready) send({ t: "key", code: keys.get(e.code), down: true, r: true, v: 3 });
        return;
      }
      keys.set(e.code, code);
      key(code, true);
    });
    on(window, "keyup", (e) => {
      if (e.code === "ArrowUp" && lockShortcutDown) { lockShortcutDown = false; e.preventDefault(); return; }
      const code = keys.get(e.code);
      if (!keys.delete(e.code)) return;
      e.preventDefault();
      if (![...keys.values()].includes(code)) key(code, false);
    });
    video.controls = false;
    surface.classList.add("controlling");
    surface.tabIndex = 0;
    surface.focus();
    heartbeat();
    function pollPad() {
      frame = requestAnimationFrame(pollPad);
      if (!ready || document.hidden) return;
      const pad = Array.from(navigator.getGamepads?.() || []).find((p) => p?.mapping === "standard");
      if (!pad && !lastPad) return;
      const stick = (value) => Math.abs(value) < 0.06 ? 0 : Math.round((value || 0) * 32767);
      const axes = pad?.axes || [];
      const state = [
        padMasks.reduce((mask, bit, i) => mask | (pad?.buttons[i]?.pressed ? bit : 0), 0),
        Math.round((pad?.buttons[6]?.value || 0) * 255),
        Math.round((pad?.buttons[7]?.value || 0) * 255),
        stick(axes[0]), stick(-axes[1]), stick(axes[2]), stick(-axes[3]),
      ];
      const fingerprint = state.join(",");
      if (fingerprint !== lastPad) send({ t: "pad", s: state });
      lastPad = pad ? fingerprint : null;
    }
    if (navigator.getGamepads) frame = requestAnimationFrame(pollPad);
    return () => {
      release();
      listeners.abort();
      clearInterval(timer);
      cancelAnimationFrame(frame);
      if (document.pointerLockElement === surface) document.exitPointerLock();
      video.controls = !document.fullscreenElement?.contains(video);
      surface.classList.remove("controlling");
      surface.removeAttribute("tabindex");
    };
  }
  S.streamInput = { host, controller, app: !!app };
})();
