// Improve the Web Audio queue in installed YARG builds that expose it.
export function optimizeAudioQueue(page, store) {
	Object.defineProperty(page, "yargAudio", {
		configurable: true,
		set(audio) {
			Object.defineProperty(page, "yargAudio", { configurable: true, writable: true, value: audio });
			if (audio?.cacheBuffer || !audio?.queue || !audio.run || !audio.release || !audio.policy || !audio.toMono || !page.OfflineAudioContext) return;
			upgrade(audio, page.OfflineAudioContext, store);
		},
	});
}

function upgrade(audio, Offline, store) {
	const contexts = new Map();
	const cache = new Map();
	const budget = (audio.low ? 48 : 96) * 1024 * 1024;
	let retained = 0;
	const inFlight = new Map();
	// The installed runtime's stored-file callback immediately returns store.read(key).
	// Defer that read until we know whether another channel already decoded it.
	const read = store.read;
	let capture = false;
	store.read = function (key) {
		if (capture) return { file: key, load: () => read.call(this, key) };
		return read.call(this, key);
	};

	function finish(entry) {
		if (!entry.counted) return;
		entry.counted = false;
		audio.pending--;
	}
	const release = audio.release;
	audio.release = function (id) {
		const entry = audio.buffers[id];
		if (entry?.started) finish(entry);
		release.call(audio, id);
	};

	async function decode(source, rate, mono, key, listeners) {
		const bytes = await (key ? source.load() : source);
		const abandoned = () => listeners.every((entry) => entry.cancelled);
		if (abandoned()) {
			if (key) inFlight.delete(key);
			return null;
		}
		if (!contexts.has(rate)) contexts.set(rate, new Offline(2, 1, rate));
		const decoder = contexts.get(rate);
		let buffer = await new Promise((resolve, reject) => decoder.decodeAudioData(bytes, resolve, reject));
		if (mono && buffer.numberOfChannels > 1) buffer = await audio.toMono(buffer);
		const size = buffer.length * buffer.numberOfChannels * 4;
		if (key && size <= budget && !abandoned()) {
			while (retained + size > budget) {
				const oldest = cache.keys().next().value;
				retained -= cache.get(oldest).size;
				cache.delete(oldest);
			}
			cache.set(key, { buffer, size });
			retained += size;
		}
		return buffer;
	}

	function resolveBuffer(entry, getBytes) {
		if (entry.cancelled) return null;
		let source;
		capture = true;
		try { source = getBytes(); }
		finally { capture = false; }
		// A backing track used for preview can go straight into the song mixer.
		const backing = entry.kind === 2 && /(^|[\\/])song\.(ogg|opus|wav|mp3)$/i.test(source?.file);
		const { rate, mono } = audio.policy(backing ? 0 : entry.kind);
		if (source?.file === undefined) return decode(source, rate, mono, null, [entry]);
		const key = JSON.stringify([source.file, rate, mono]);
		const previous = cache.get(key);
		if (previous) {
			cache.delete(key);
			cache.set(key, previous);
			return previous.buffer;
		}
		const job = inFlight.get(key);
		if (job) {
			job.listeners.push(entry);
			return job.promise;
		}
		const listeners = [entry];
		const promise = decode(source, rate, mono, key, listeners).finally(() => {
			if (inFlight.get(key)?.listeners === listeners) inFlight.delete(key);
		});
		inFlight.set(key, { promise, listeners });
		return promise;
	}

	audio.run = function (id, entry) {
		entry.started = true;
		audio.running++;
		const getBytes = entry.getBytes;
		entry.getBytes = null;
		Promise.resolve().then(() => resolveBuffer(entry, getBytes)).then((buffer) => {
			if (!buffer || entry.cancelled) return;
			entry.buffer = buffer;
			for (const mixer of Object.values(audio.mixers)) {
				if (!mixer.playing) continue;
				for (const channelId of mixer.channels) {
					const channel = audio.channels[channelId];
					if (channel?.buffer === id) audio.startChannel(mixer, channel, Math.max(audio.ctx.currentTime, mixer.startAt), audio.position(mixer));
				}
			}
		}).catch((error) => {
			entry.failed = true;
			if (!entry.cancelled) console.error("[yarg audio] decode failed", error);
		}).finally(() => {
			audio.running--;
			finish(entry);
			audio.pump();
		});
	};
}
