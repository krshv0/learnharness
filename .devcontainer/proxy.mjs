// Codespaces preview proxy: :3000 → Next on 127.0.0.1:3001. Preview only.
//
// The forwarded Codespaces address is https://<codespace>-3000.<domain>, but
// requests reach this container as plain HTTP for "localhost". LearnHarness
// refuses writes whose browser Origin differs from the address it was served
// on. For requests whose Origin is this Codespace's own forwarded address, the
// proxy restates the Origin as the local address Next sees, so the
// same-origin check passes. Any other Origin is passed through unchanged and
// still refused.
import http from "node:http";
import net from "node:net";

const LISTEN_PORT = 3000;
const TARGET_PORT = 3001;
const LOCAL = `localhost:${LISTEN_PORT}`;
const FORWARDING_DOMAIN = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || "app.github.dev";
const CODESPACE = process.env.CODESPACE_NAME;

function isOwnForwardedOrigin(value) {
	if (typeof value !== "string") return false;
	try {
		const origin = new URL(value);
		return origin.protocol === "https:"
			&& origin.hostname.endsWith(`.${FORWARDING_DOMAIN}`)
			&& (!CODESPACE || origin.hostname.startsWith(`${CODESPACE}-`));
	} catch {
		return false;
	}
}

function headersFor(req) {
	const headers = { ...req.headers, host: LOCAL };
	delete headers["x-forwarded-host"];
	delete headers["x-forwarded-proto"];
	if (isOwnForwardedOrigin(req.headers.origin)) headers.origin = `http://${LOCAL}`;
	return headers;
}

const server = http.createServer((req, res) => {
	const upstream = http.request({ host: "127.0.0.1", port: TARGET_PORT, method: req.method, path: req.url, headers: headersFor(req) }, (up) => {
		if (req.method !== "GET" && req.method !== "HEAD" && up.statusCode === 403) {
			console.log(`403 ${req.method} ${req.url} origin=${req.headers.origin} host=${req.headers.host} sec-fetch-site=${req.headers["sec-fetch-site"]}`);
		}
		res.writeHead(up.statusCode ?? 502, up.headers);
		up.pipe(res);
	});
	upstream.on("error", () => {
		if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
		res.end("LearnHarness is still starting. Reload in a few seconds.");
	});
	req.pipe(upstream);
	res.on("close", () => upstream.destroy());
});

server.on("upgrade", (req, socket, head) => {
	const upstream = net.connect(TARGET_PORT, "127.0.0.1", () => {
		const lines = [`${req.method} ${req.url} HTTP/1.1`, ...Object.entries(headersFor(req)).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => `${k}: ${x}`)), "", ""];
		upstream.write(lines.join("\r\n"));
		if (head.length) upstream.write(head);
		upstream.pipe(socket).pipe(upstream);
	});
	upstream.on("error", () => socket.destroy());
	socket.on("error", () => upstream.destroy());
});

server.listen(LISTEN_PORT, "0.0.0.0", () => console.log(`preview proxy :${LISTEN_PORT} → :${TARGET_PORT} (${CODESPACE ?? "no CODESPACE_NAME"})`));
