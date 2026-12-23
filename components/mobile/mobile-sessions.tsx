"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DumbbellIcon, EllipsisVerticalIcon, PlusIcon, SearchIcon } from "lucide-react";
import type { ChatListItem } from "@/src/core";
import { BrailleSpinner } from "@/components/braille-spinner";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { sessionMeta } from "@/components/sidebar";
import { cn } from "@/lib/utils";
import { MOBILE_ROOT, openMobileScreen } from "./mobile-routes";
import { phoneData, usePhoneStatus } from "./offline/phone-runtime";
import { warmSession } from "./session-cache";
import { SyncStatus } from "./offline/sync-status";
import { HeldDeletions, SessionActions } from "./session-actions";
import { MobileScreen, useOpenDesktopSite } from "./mobile-shell";
import { usePullToRefresh } from "./pull-to-refresh";
import { openSessionWithTransition } from "./view-transition";
import { haptic } from "./haptics";

type KindFilter = "all" | "teach" | "practice";

/** Newest first, filtered by kind and a case-insensitive title search. */
export function visibleSessions(chats: readonly ChatListItem[], kind: KindFilter, query: string): ChatListItem[] {
	const needle = query.trim().toLowerCase();
	return chats
		.filter((c) => kind === "all" || (c.kind ?? "teach") === kind)
		.filter((c) => !needle || c.title.toLowerCase().includes(needle))
		.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

/** The list as last shown: coming back to it starts from here, not from a
 *  loading state. */
let lastChats: ChatListItem[] | null = null;
let entered = false;

/** /m — every session on the server, the same list the desktop sidebar shows. */
export function MobileSessions() {
	const [chats, setChats] = useState<ChatListItem[] | null>(lastChats);
	const [failed, setFailed] = useState(false);
	const [kind, setKind] = useState<KindFilter>("all");
	const [query, setQuery] = useState("");
	const inFlight = useRef(false);
	const openDesktop = useOpenDesktopSite();
	const status = usePhoneStatus();
	const [acting, setActing] = useState<ChatListItem | null>(null);
	const closeActions = useCallback(() => setActing(null), []);
	const bodyRef = useRef<HTMLDivElement>(null);

	const refresh = useCallback(async () => {
		if (inFlight.current) return;
		inFlight.current = true;
		try {
			const res = await fetch("/api/chats", { cache: "no-store" });
			if (!res.ok) throw new Error(`status ${res.status}`);
			const body = (await res.json()) as { chats: ChatListItem[] };
			lastChats = body.chats;
			setChats(body.chats);
			setFailed(false);
		} catch {
			setFailed(true);
			setChats((prev) => prev ?? []);
		} finally {
			inFlight.current = false;
		}
	}, []);

	useEffect(() => { void refresh(); }, [refresh]);
	useServerEvent("chats-changed", () => void refresh());
	useServerEvent("turn-started", () => void refresh());
	useServerEvent("turn-settled", () => void refresh());
	useServerEvent("compaction-changed", () => void refresh());
	useServerResync(() => void refresh());
	// Coming back to the app after the phone slept: the event stream may have
	// missed notifications, so re-read the list.
	useEffect(() => {
		const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
		document.addEventListener("visibilitychange", onVisible);
		return () => document.removeEventListener("visibilitychange", onVisible);
	}, [refresh]);

	const shown = useMemo(() => (chats ? visibleSessions(chats, kind, query) : null), [chats, kind, query]);
	const pull = usePullToRefresh(bodyRef, async () => { inFlight.current = false; await phoneData()?.sync(); await refresh(); haptic("success"); });
	// Rows rise in the first time only.
	const [entering] = useState(!entered);
	useEffect(() => { if (shown?.length) entered = true; }, [shown]);
	const kinds = ["teach", "practice", "all"] as const;

	return (
		<MobileScreen
			title="Sessions"
			status={<SyncStatus />}
			bodyRef={bodyRef}
			actions={(
				<button type="button" onClick={() => openDesktop("/")} className="rounded-md px-2 py-1 font-ui text-xs text-muted-foreground active:bg-accent">
					Desktop site
				</button>
			)}
		>
			{/* Pull to refresh: a ring that fills as you pull, then spins. */}
			<div ref={pull.indicatorRef} aria-hidden="true" data-pull-phase={pull.phase} className="lh-pull flex h-0 items-end justify-center overflow-hidden">
				<span className="lh-pull-ring" />
			</div>
			<span className="sr-only" role="status">{pull.phase === "refreshing" ? "Refreshing sessions" : ""}</span>
			<div className="flex flex-col gap-3 px-4 pt-4">
				<div className="grid grid-cols-2 gap-2">
					<a href={`${MOBILE_ROOT}/chat/new`} data-testid="mobile-new-teaching" className="lh-press flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card font-ui text-sm uppercase tracking-wide active:bg-accent">
						<PlusIcon className="size-4" aria-hidden="true" /> Teaching
					</a>
					<a href={`${MOBILE_ROOT}/chat/new?mode=practice`} data-testid="mobile-new-practice" className="lh-press flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card font-ui text-sm uppercase tracking-wide active:bg-accent">
						<DumbbellIcon className="size-4" aria-hidden="true" /> Practice
					</a>
				</div>
				<label className="flex h-11 items-center gap-2 rounded-xl border border-border bg-card px-3">
					<SearchIcon className="size-4 text-muted-foreground" aria-hidden="true" />
					<input
						type="search"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="Search sessions"
						aria-label="Search sessions"
						className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
					/>
				</label>
				<div role="tablist" aria-label="Session kind" className="relative grid grid-cols-3 rounded-xl border border-border p-1">
					<span aria-hidden="true" className="lh-segment-pill" style={{ transform: `translateX(${kinds.indexOf(kind) * 100}%)` }} />
					{kinds.map((k) => (
						<button
							key={k}
							type="button"
							role="tab"
							aria-selected={kind === k}
							onClick={() => { if (k !== kind) haptic("tick"); setKind(k); }}
							className={cn("relative z-[1] min-h-9 rounded-lg font-ui text-xs uppercase tracking-wide transition-colors duration-200", kind === k ? "text-foreground" : "text-muted-foreground")}
						>
							{k === "teach" ? "Teaching" : k === "practice" ? "Practice" : "All"}
						</button>
					))}
				</div>
			</div>
			{failed && <p role="alert" className="mx-4 mt-3 rounded-lg border border-destructive/50 px-3 py-2 text-sm text-destructive">Can&apos;t reach the LearnHarness server. Check that your computer is awake and Tailscale is connected.</p>}
			<HeldDeletions pending={status.pending} onResolve={(chatId, remove) => void phoneData()?.resolveHeld(chatId, remove)} />
			<ul className="mt-2 pb-4" data-testid="mobile-session-list">
				{shown === null && Array.from({ length: 6 }, (_, index) => (
					<li key={index} aria-hidden="true" className="flex min-h-16 flex-col justify-center gap-2 border-b border-border/60 px-4 py-3">
						<span className="lh-shimmer h-4 rounded" style={{ width: `${72 - index * 7}%` }} />
						<span className="lh-shimmer h-3 w-24 rounded" />
					</li>
				))}
				{shown === null && <li className="sr-only">Loading sessions…</li>}
				{shown?.length === 0 && !failed && <li className="px-4 py-3 font-ui text-xs text-muted-foreground">{query || kind !== "all" ? "No matching sessions." : "No sessions yet."}</li>}
				{shown?.map((chat, index) => (
					<li key={chat.id} className={cn("flex border-b border-border/60", entering && "lh-list-enter")} style={entering ? { animationDelay: `${Math.min(index, 12) * 24}ms` } : undefined}>
						<a
							data-phone-link=""
							href={`${MOBILE_ROOT}/chat/${encodeURIComponent(chat.id)}`}
							// The finger is down for ~100 ms before the tap lands:
							// enough to have the session read and parsed.
							onPointerDown={() => warmSession(chat.id, chat.title)}
							onClick={(event) => {
								if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
								event.preventDefault();
								const href = `${MOBILE_ROOT}/chat/${encodeURIComponent(chat.id)}`;
								warmSession(chat.id, chat.title);
								openSessionWithTransition(chat.id, () => openMobileScreen(href));
							}}
							className="lh-press-soft flex min-h-16 min-w-0 flex-1 items-center gap-3 py-3 pl-4 active:bg-accent"
						>
							<div className="min-w-0 flex-1">
								<div
									data-session-row-title={chat.id}
									className="truncate font-sans text-base text-foreground"
								>{chat.title || "Untitled session"}</div>
								<div className={cn("mt-0.5 font-ui text-xs", chat.pendingQuestion || chat.pendingProblem ? "text-primary" : "text-muted-foreground")}>{sessionMeta(chat)}</div>
							</div>
							{chat.busy && <BrailleSpinner className="shrink-0 text-muted-foreground" />}
							{(chat.kind ?? "teach") === "practice" && <DumbbellIcon className="size-4 shrink-0 text-muted-foreground" aria-label="Practice" />}
						</a>
						<button type="button" aria-label={`Actions for ${chat.title || "Untitled session"}`} onClick={() => { haptic("tick"); setActing(chat); }}
							className="flex w-12 shrink-0 items-center justify-center text-muted-foreground active:bg-accent">
							<EllipsisVerticalIcon className="size-4" aria-hidden="true" />
						</button>
					</li>
				))}
			</ul>
			<SessionActions chat={acting} onClose={closeActions} />
		</MobileScreen>
	);
}
