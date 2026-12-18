// Codespaces preview proxy: :3000 → Next on 127.0.0.1:3001.
// Sets Host to the Codespace's public name and X-Forwarded-Proto to https,
// so LearnHarness sees the same origin the browser sends. Preview only.
import http from "node:http";
import net from "node:net";

const TARGET_PORT = 3001;
const PUBLIC_HOST = process.env.LH_PUBLIC_HOST;

function headersFor(req) {
	const headers = { ...req.headers };
	if (PUBLIC_HOST) {
		headers.host = PUBLIC_HOST;
		headers["x-forwarded-host"] = PUBLIC_HOST;
		headers["x-forwarded-proto"] = "https";
	}
	return headers;
}

const server = http.createServer((req, res) => {
	const upstream = http.request({ host: "127.0.0.1", port: TARGET_PORT, method: req.method, path: req.url, headers: headersFor(req) }, (up) => {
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

server.listen(3000, "0.0.0.0", () => console.log(`preview proxy :3000 → :${TARGET_PORT} as ${PUBLIC_HOST ?? "(local)"}`));
