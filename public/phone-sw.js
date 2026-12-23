// Keeps the phone app's own files (/m) on the phone, so it opens without the
// computer. Sessions and settings are not here: see
// components/mobile/offline. Registered with scope "/m", so the desktop site
// is never affected.
const SHELL = "lh-phone-shell";
const MEDIA = "lh-phone-media";
const BUILD = "lh-phone-build-";
const PAGE = "/m";
const KEEP_BUILDS = 2;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const isAppFile = (path) => path.startsWith("/_next/static/") || path.startsWith("/fonts/") || path.startsWith("/worklets/") || path === "/plugin-loader.js";
// Session pictures are addressed by their contents; plugin files by revision.
const isFixedMedia = (url) => /^\/api\/chats\/[^/]+\/images\/[a-f0-9]{64}$/.test(url.pathname) || (/^\/api\/plugins\/[^/]+\/assets\//.test(url.pathname) && url.searchParams.has("revision"));

const builds = async () => (await caches.keys()).filter((name) => name.startsWith(BUILD));
const signatureOf = (files) => files.reduce((hash, char) => { for (let i = 0; i < char.length; i++) hash = (Math.imul(hash, 31) + char.charCodeAt(i)) >>> 0; return hash; }, 7).toString(36);
const filesIn = (html) => [...new Set([...html.matchAll(/\/_next\/static\/[^"'\\\s<>)]+/g)].map((match) => match[0]))].sort();

async function keepFile(cache, path) {
	if (await cache.match(path)) return;
	const known = await caches.match(path);
	const response = known ?? await fetch(path);
	if (!response.ok) throw new Error(`${path}: ${response.status}`);
	await cache.put(path, response.clone());
	if (!path.split("?")[0].endsWith(".css")) return;
	const css = await response.text();
	const base = new URL(path, self.location.origin);
	const fonts = [...css.matchAll(/url\(["']?([^"')]+\.(?:woff2|ttf))["']?\)/g)].map((match) => new URL(match[1], base)).filter((url) => url.origin === self.location.origin);
	// A missing font only changes how text looks.
	await Promise.all([...new Set(fonts.map((url) => url.pathname))].map((font) => keepFile(cache, font).catch(() => {})));
}

let refreshing;
/** Fetch the current app; switch to it only once every file it names is here. */
function refresh() {
	return refreshing ??= (async () => {
		try {
			const response = await fetch(PAGE, { cache: "no-store", credentials: "same-origin" });
			if (!response.ok || response.redirected) return;
			const html = await response.clone().text();
			const files = filesIn(html);
			if (!files.length) return;
			const name = BUILD + signatureOf(files);
			const shell = await caches.open(SHELL);
			const current = await (await shell.match("/current"))?.json();
			const before = current?.name;
			const cache = await caches.open(name);
			for (const file of files) await keepFile(cache, file);
			await shell.put(PAGE, response);
			if (before === name) return;
			const kept = [name, ...(current?.kept ?? [])].filter((entry, index, all) => entry && all.indexOf(entry) === index).slice(0, KEEP_BUILDS);
			await shell.put("/current", new Response(JSON.stringify({ name, kept })));
			for (const old of await builds()) if (!kept.includes(old)) await caches.delete(old);
			if (before) for (const client of await self.clients.matchAll()) client.postMessage({ type: "lh-app-updated" });
		} catch { /* out of reach: the copy here keeps working */ }
		finally { refreshing = undefined; }
	})();
}

async function currentBuild() {
	const current = await (await caches.open(SHELL)).match("/current");
	return current ? caches.open((await current.json()).name) : undefined;
}

self.addEventListener("message", (event) => {
	if (event.data?.type !== "lh-keep") return;
	event.waitUntil((async () => {
		await refresh();
		const cache = await currentBuild();
		for (const value of event.data.urls ?? []) {
			const url = new URL(value, self.location.origin);
			if (url.origin !== self.location.origin) continue;
			if (cache && isAppFile(url.pathname)) await keepFile(cache, value).catch(() => {});
			else if (isFixedMedia(url)) await fromMedia(new Request(url)).catch(() => {});
		}
	})());
});

async function fromMedia(request) {
	const cache = await caches.open(MEDIA);
	const saved = await cache.match(request);
	if (saved) return saved;
	const response = await fetch(request);
	if (response.ok) await cache.put(request, response.clone());
	return response;
}

async function fromApp(request) {
	const saved = await caches.match(request.url);
	if (saved) return saved;
	const response = await fetch(request);
	if (response.ok && response.status === 200) await (await currentBuild())?.put(request.url, response.clone()).catch(() => {});
	return response;
}

self.addEventListener("fetch", (event) => {
	const { request } = event;
	if (request.method !== "GET") return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	if (request.mode === "navigate") {
		if (url.pathname !== PAGE && !url.pathname.startsWith(`${PAGE}/`)) return;
		event.respondWith((async () => {
			const saved = await (await caches.open(SHELL)).match(PAGE);
			event.waitUntil(refresh());
			return saved ?? fetch(request);
		})());
		return;
	}
	if (isFixedMedia(url)) event.respondWith(fromMedia(request));
	else if (isAppFile(url.pathname)) event.respondWith(fromApp(request));
});
