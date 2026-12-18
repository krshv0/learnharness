import type { MetadataRoute } from "next";

/** Installable phone app ("Add to Home screen"): opens the /m routes. */
export default function manifest(): MetadataRoute.Manifest {
	return {
		name: "LearnHarness",
		short_name: "LearnHarness",
		description: "Continue your LearnHarness sessions from your phone.",
		id: "/m",
		start_url: "/m",
		scope: "/",
		display: "standalone",
		background_color: "#141414",
		theme_color: "#141414",
		icons: [
			{ src: "/pwa/icon-192.png", sizes: "192x192", type: "image/png" },
			{ src: "/pwa/icon-512.png", sizes: "512x512", type: "image/png" },
		],
	};
}
