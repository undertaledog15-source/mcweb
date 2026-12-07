// The game frame: starts the Unity web build of YARG from the player's game
// file (../sw.js serves it from Cache Storage). The player's songs are their
// own files, picked here and kept in this browser (songs.js).
import { openSongStore, mountSongs, writeFile } from "./songs.js";
import { midiKey, startMidi } from "./midi.js";
import { adapt, isLowEnd, startScale } from "./perf.js";
import { optimizeAudioQueue } from "./audio-queue.js";

const host = parent !== self ? parent.GuitarHeroHost : null;
// The page's social hotkey, ahead of the game's own key listeners.
host?.hookKeys?.(self);
// The game's own Exit button.
self.yargQuit = () => host?.quit?.();

// Fullscreen is the launcher's job. Left to itself the game asks on a click, and
// a refusal stops it with an error.
for (const name of ["requestFullscreen", "webkitRequestFullscreen"]) if (name in Element.prototype) Element.prototype[name] = () => Promise.resolve();

const BUILD = "/games/guitarhero/play/Build/";
const $ = (id) => document.getElementById(id);
const status = $("status");
const bar = $("bar");
const say = (text) => { status.textContent = text; if (text) console.log("[guitarhero]", text); };
const fail = (error) => {
	const message = String(error?.message || error);
	say("Error: " + message);
	console.error("[guitarhero]", message);
	host?.failed?.(message);
};

function loadScript(src) {
	return new Promise((resolve, reject) => {
		const script = document.createElement("script");
		script.src = src;
		script.onload = resolve;
		script.onerror = () => reject(new Error("The game files aren't in this browser any more. Load your game file again on the game page."));
		document.head.append(script);
	});
}

// Files the game reads with normal file calls (YARG's StreamingAssets, except
// Unity's own Addressables, which it fetches by address).
async function mountStreamingAssets(module) {
	const list = await (await fetch(BUILD + "yarg-files.json")).json();
	await Promise.all(list.map(async (name) => {
		const res = await fetch(BUILD + "StreamingAssets/" + name);
		if (!res.ok) throw new Error("Missing game file: " + name);
		writeFile(module, "/streamingAssets/" + name, new Uint8Array(await res.arrayBuffer()));
	}));
}

try {
	say("Loading YARG…");
	const account = String(host?.account || "local").replace(/[^\w-]/g, "");
	const store = await openSongStore("mcweb-guitarhero-songs-" + account);
	self.yargSongs = store;
	optimizeAudioQueue(self, store);

	// A MIDI keyboard, if the player turned it on (the game starts without waiting for it).
	if (localStorage.getItem(midiKey(account)) === "1" && navigator.requestMIDIAccess) {
		navigator.requestMIDIAccess()
			.then((access) => { self.yargMidi = startMidi(access); })
			.catch((error) => console.warn("[guitarhero] MIDI keyboard unavailable:", error.message));
	}

	// How hard to try on this machine (the audio code reads this too)
	const low = isLowEnd();
	self.yargLowEnd = low;

	await loadScript(BUILD + "loader.js");
	const canvas = $("canvas");
	let module = null;
	const instance = await createUnityInstance(canvas, {
		dataUrl: BUILD + "game.data",
		frameworkUrl: BUILD + "framework.js",
		codeUrl: BUILD + "game.wasm",
		streamingAssetsUrl: BUILD + "StreamingAssets",
		companyName: "YARC",
		productName: "YARG",
		productVersion: host?.version || "1",
		autoSyncPersistentDataPath: true,
		// Capped so a high-density screen doesn't make a slow device draw 4x the pixels.
		devicePixelRatio: startScale(low),
		preRun: [(m) => {
			module = m;
			m.addRunDependency("yarg-files");
			Promise.all([mountStreamingAssets(m), mountSongs(m, store)])
				.then(() => m.removeRunDependency("yarg-files"))
				.catch(fail);
		}],
		showBanner: (message, type) => { if (type === "error") fail(message); else console.warn("[guitarhero]", message); },
	}, (progress) => {
		bar.firstElementChild.style.width = `${Math.round(progress * 100)}%`;
		say(progress < 0.9 ? `Loading YARG… ${Math.floor(progress * 100)}%` : "Starting the game…");
	});
	self.yargInstance = instance;
	adapt(instance, low);

	bar.remove();
	say("");
	host?.started?.(instance);
	canvas.focus();
} catch (error) {
	fail(error);
}
