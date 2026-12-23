"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatFromSeed } from "@/components/chat";
import { useNotifyHub } from "@/components/server-events";
import { serializeSessionSeed } from "@/components/session-seed";
import { slotsConfigured, type ChatSettings, type DispatchJobStatus, type LhMessage } from "@/src/core";
import { useSavedSettings } from "./mobile-app";
import { MobileBackButton } from "./mobile-shell";
import { phoneData } from "./offline/phone-runtime";

interface SessionReply {
	title: string;
	updatedAt: string;
	kind?: "teach" | "practice";
	messages: LhMessage[];
	settings?: ChatSettings;
	turnInFlight?: boolean;
	turnError?: string;
	compacting?: boolean;
}
type Loaded = { reply: SessionReply; jobs: DispatchJobStatus[] };

/** A lesson: the phone's copy at once, brought up to date in place. */
export function MobileChat({ chatId, initialPrompt }: { chatId: string; initialPrompt?: string }) {
	const hub = useNotifyHub();
	const settings = useSavedSettings();
	const [loaded, setLoaded] = useState<Loaded | null>(null);
	const [failure, setFailure] = useState<"offline" | "missing" | null>(null);
	const shown = useRef<SessionReply | null>(null);
	const show = useCallback((next: Loaded) => { shown.current = next.reply; setFailure(null); setLoaded(next); }, []);

	const load = useCallback(async (alive: () => boolean) => {
		setFailure(null);
		const saved = await phoneData()?.savedChat(chatId) as SessionReply | undefined;
		if (!alive()) return;
		if (saved) show({ reply: saved, jobs: [] });
		try {
			const response = await fetch(`/api/chats/${chatId}`, { cache: "no-store" });
			if (!alive()) return;
			if (!response.ok) { setFailure("missing"); setLoaded(null); return; }
			const reply = await response.json() as SessionReply;
			if (!saved) {
				const jobs = await fetch(`/api/jobs?chatId=${chatId}`).then((res) => res.ok ? res.json() as Promise<{ jobs: DispatchJobStatus[] }> : { jobs: [] }).catch(() => ({ jobs: [] }));
				if (alive()) show({ reply, jobs: jobs.jobs });
				return;
			}
			// The lesson is already on screen. The announcements it listens to
			// make it adopt the difference without losing the reader's place.
			const payload = JSON.stringify({ chatId });
			if (reply.updatedAt !== saved.updatedAt || JSON.stringify(reply.messages) !== JSON.stringify(saved.messages)) hub?.dispatch("record-changed", payload);
			if (reply.title !== saved.title) window.dispatchEvent(new CustomEvent("lh:chat-renamed", { detail: { id: chatId, title: reply.title } }));
			if (reply.compacting) hub?.dispatch("compaction-changed", JSON.stringify({ chatId, running: true }));
			if (reply.turnInFlight) hub?.dispatch("turn-started", payload);
		} catch {
			if (alive() && !saved) setFailure("offline");
		}
	}, [chatId, hub, show]);
	useEffect(() => {
		let alive = true;
		void load(() => alive);
		return () => { alive = false; };
	}, [load]);

	const seedJson = useMemo(() => {
		if (!loaded || settings === undefined) return null;
		const { reply, jobs } = loaded, strong = settings?.models?.strong;
		return serializeSessionSeed({
			messages: reply.messages, jobs,
			modelDisplay: { model: reply.settings?.model ?? strong?.model, thinkingLevel: reply.settings?.thinkingLevel ?? strong?.thinkingLevel, levels: undefined },
		});
	}, [loaded, settings]);
	// Settings arriving later must not restart an open lesson.
	const first = useRef<string | null>(null);
	if (!loaded) first.current = null; else first.current ??= seedJson;

	if (failure) return (
		<div className="flex min-h-dvh flex-col">
			<header className="flex h-14 items-center px-3"><MobileBackButton /></header>
			<div role="alert" className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center text-muted-foreground">
				<p>{failure === "missing" ? "This session was deleted." : "This session isn’t on your phone yet. Open it once while your computer is reachable."}</p>
				{failure === "offline" && <button type="button" onClick={() => void load(() => true)} className="lh-press min-h-11 rounded-xl border border-border px-4 font-ui text-sm text-foreground">Try again</button>}
			</div>
		</div>
	);
	if (!loaded || !first.current) return <div role="status" aria-label="Opening session" className="flex min-h-dvh flex-col"><header className="flex h-14 items-center px-3"><MobileBackButton /></header></div>;
	const { reply } = loaded;
	return (
		<ChatFromSeed
			chatId={chatId}
			title={reply.title}
			kind={reply.kind ?? "teach"}
			seedJson={first.current}
			initialError={reply.turnError}
			initialConfigured={slotsConfigured(settings?.models)}
			initialPrompt={initialPrompt}
			initiallyInFlight={reply.turnInFlight ?? false}
			initiallyCompacting={reply.compacting ?? false}
		/>
	);
}
