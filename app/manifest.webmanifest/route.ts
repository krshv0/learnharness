import { readThemeBoot } from "@/src/server";

/**
 * The installable phone app ("Install app" / "Add to Home screen"): opens
 * /m full screen, without the browser's address bar.
 *
 * A route handler rather than app/manifest.ts so that the phone layout can
 * link it with crossOrigin="use-credentials" (app/m/layout.tsx): behind an
 * authenticating proxy (a private GitHub Codespaces port) the manifest must
 * be fetched with the session cookie, or Chrome can only make a plain
 * shortcut that opens in a browser tab.
 *
 * Its colors are the current theme's: Android paints the strip behind its
 * gesture bar with them, which should continue the app's own background.
 */
export const dynamic = "force-dynamic";

const DEFAULT_BACKGROUND = "#141414";

export function GET(): Response {
	const background = (readThemeBoot().vars as Record<string, string | undefined>)["--background"] ?? DEFAULT_BACKGROUND;
	return new Response(JSON.stringify({
		name: "LearnHarness",
		short_name: "LearnHarness",
		description: "Continue your LearnHarness sessions from your phone.",
		id: "/m",
		start_url: "/m",
		scope: "/",
		display: "standalone",
		display_override: ["standalone", "minimal-ui"],
		orientation: "portrait",
		background_color: background,
		theme_color: background,
		icons: [
			{ src: "/pwa/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
			{ src: "/pwa/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
		],
	}), { headers: { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "no-cache" } });
}
