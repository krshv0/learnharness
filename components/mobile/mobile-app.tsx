"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ComposerModelDisplay } from "@/components/model-picker";
import { NewSession } from "@/components/new-session";
import { resolveSettings, slotsConfigured, type UserSettings } from "@/src/core";
import { MobileChat } from "./mobile-chat";
import { MobileGraph } from "./mobile-graph";
import { MOBILE_ROOT, openMobileScreen } from "./mobile-routes";
import { MobileSessions } from "./mobile-sessions";
import { MobileSettings } from "./mobile-settings";
import { PHONE_DATA_CHANGED } from "./offline/phone-runtime";

export type MobileScreenName = { name: "sessions" | "graph" | "settings" | "new" | "missing" } | { name: "chat"; id: string };

export function screenForPath(pathname: string): MobileScreenName {
	const [first, second, ...rest] = pathname.slice(MOBILE_ROOT.length).split("/").filter(Boolean);
	if (rest.length) return { name: "missing" };
	if (!first) return { name: "sessions" };
	if (!second && (first === "graph" || first === "settings")) return { name: first };
	if (first === "chat" && second === "new") return { name: "new" };
	if (first === "chat" && second && /^[A-Za-z0-9_-]+$/.test(second)) return { name: "chat", id: second };
	return { name: "missing" };
}

/** The saved settings, from the phone's copy when there is one. Undefined
 *  while loading; null when nothing is available. */
let lastSettings: UserSettings | null | undefined;
export function useSavedSettings(): UserSettings | null | undefined {
	const [settings, setSettings] = useState<UserSettings | null | undefined>(lastSettings);
	useEffect(() => {
		let alive = true;
		const read = () => fetch("/api/settings").then((response) => response.ok ? response.json() as Promise<{ settings: UserSettings | null }> : Promise.reject(new Error("settings")))
			.then((body) => { lastSettings = body.settings; if (alive) setSettings(body.settings); }, () => { if (alive) setSettings((current) => current ?? null); });
		void read();
		const onChanged = (event: Event) => { if ((event as CustomEvent<string>).detail === "/api/settings") void read(); };
		window.addEventListener(PHONE_DATA_CHANGED, onChanged);
		return () => { alive = false; window.removeEventListener(PHONE_DATA_CHANGED, onChanged); };
	}, []);
	return settings;
}

export function MobileApp() {
	const screen = screenForPath(usePathname());
	const query = useSearchParams();
	switch (screen.name) {
		case "sessions": return <MobileSessions />;
		case "graph": return <GraphScreen />;
		case "settings": return <MobileSettings />;
		case "new": return <NewScreen mode={query.get("mode") === "practice" ? "practice" : "teach"} />;
		case "chat": return <MobileChat key={screen.id} chatId={screen.id} initialPrompt={query.get("prompt") ?? undefined} />;
		case "missing": return (
			<div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
				<p>This page doesn&apos;t exist.</p>
				<button type="button" onClick={() => openMobileScreen(MOBILE_ROOT)} className="lh-press min-h-11 rounded-xl border border-border px-4 font-ui text-sm">Go to Sessions</button>
			</div>
		);
	}
}

function GraphScreen() {
	const settings = useSavedSettings();
	if (settings === undefined) return <div className="lh-tab-screen" />;
	return <MobileGraph rendering={resolveSettings(settings).graph.rendering} />;
}

function NewScreen({ mode }: { mode: "teach" | "practice" }) {
	const settings = useSavedSettings();
	if (settings === undefined) return null;
	const strong = settings?.models?.strong;
	return (
		<ComposerModelDisplay seed={{ model: strong?.model, thinkingLevel: strong?.thinkingLevel, levels: undefined }}>
			<NewSession key={mode} initialConfigured={slotsConfigured(settings?.models)} mode={mode} />
		</ComposerModelDisplay>
	);
}
