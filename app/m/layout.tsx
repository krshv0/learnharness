import type { Viewport } from "next";
import { connection } from "next/server";
import { readThemeBoot } from "@/src/server";

/** Phone routes: the on-screen keyboard shrinks the layout (not just the
 *  visual viewport), so fixed bottom sheets and the composer stay above it.
 *  The browser/installed-app bar takes the current theme's background. */
export async function generateViewport(): Promise<Viewport> {
	await connection();
	const background = (readThemeBoot().vars as Record<string, string | undefined>)["--background"];
	return {
		width: "device-width",
		initialScale: 1,
		viewportFit: "cover",
		interactiveWidget: "resizes-content",
		...(background ? { themeColor: background } : {}),
	};
}

export default function MobileLayout({ children }: { children: React.ReactNode }) {
	return (
		<>
			{/* React hoists these into <head>. The manifest is fetched with
			    credentials so installs work behind an authenticating proxy. */}
			<link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
			<meta name="mobile-web-app-capable" content="yes" />
			{children}
		</>
	);
}
