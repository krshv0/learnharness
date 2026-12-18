// Local hop for scripts/serve-tailscale.* in HTTPS mode:
//   tailscale serve (https://<machine>.<tailnet>.ts.net) → this proxy → Next.
// `tailscale serve` terminates TLS and forwards plain HTTP, so Next would see
// http:// while the browser's Origin is https://, and LearnHarness would
// refuse writes as cross-site. Only `tailscale serve` can reach this proxy
// (it listens on loopback), so stating the original protocol and host here
// is accurate.
import http from "node:http";
import net from "node:net";

const LISTEN_PORT = Number(process.env.LH_PROXY_PORT ?? 3000);
const TARGET_PORT = Number(process.env.LH_NEXT_PORT ?? LISTEN_PORT + 1);
const PUBLIC_HOST = process.env.LH_PUBLIC_HOST;
if (!PUBLIC_HOST) {
	console.error("LH_PUBLIC_HOST is required (this machine's Tailscale DNS name).");
	process.exit(1);
}

function headersFor(req) {
	return { ...req.headers, host: PUBLIC_HOST, "x-forwarded-host": PUBLIC_HOST, "x-forwarded-proto": "https" };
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

server.listen(LISTEN_PORT, "127.0.0.1", () => console.log(`https forwarding proxy 127.0.0.1:${LISTEN_PORT} → :${TARGET_PORT} as https://${PUBLIC_HOST}`));
