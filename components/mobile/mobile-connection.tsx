"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { WifiOffIcon, CheckIcon } from "lucide-react";
import { reopenEventsChannel, useNotifyHub } from "@/components/server-events";
import { cn } from "@/lib/utils";
import { phoneData } from "./offline/phone-runtime";

/** A cheap, uncached request the server always answers (no API gate). */
const PROBE_URL = "/manifest.webmanifest";
const PROBE_TIMEOUT_MS = 6000;
const VISIBLE_POLL_MS = 20_000;
const OFFLINE_POLL_MS = 4000;
/** After this long in the background, returning refetches everything. */
const STALE_AFTER_MS = 15_000;

export type ConnectionState = "online" | "offline" | "restored";

export async function serverReachable(fetchImpl: typeof fetch = fetch): Promise<boolean> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
	try {
		const res = await fetchImpl(PROBE_URL, { cache: "no-store", signal: controller.signal });
		return res.ok;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

/** Phone routes: says so briefly when the computer goes out of reach (most
 *  screens keep working from the phone's copy, so it doesn't stay in the way), retries on its own, and on reconnection or after the phone
 *  wakes asks every view to refetch its canonical state (the same resync
 *  the event stream fires when it reopens). */
export function MobileConnectionBanner() {
	const hub = useNotifyHub();
	const [state, setState] = useState<ConnectionState>("online");
	const stateRef = useRef<ConnectionState>("online");
	const hiddenAt = useRef<number | null>(null);
	const checking = useRef(false);

	const set = useCallback((next: ConnectionState) => { stateRef.current = next; setState(next); }, []);

	const check = useCallback(async (resyncIfOk = false) => {
		if (checking.current) return;
		checking.current = true;
		try {
			const ok = await serverReachable();
			if (!ok) { phoneData()?.markOffline(); if (stateRef.current !== "offline") set("offline"); return; }
			if (stateRef.current === "offline") { set("restored"); reopenEventsChannel(); hub?.fireOpen(); return; }
			if (resyncIfOk) { reopenEventsChannel(); hub?.fireOpen(); }
		} finally {
			checking.current = false;
		}
	}, [hub, set]);

	useEffect(() => {
		const onVisibility = () => {
			if (document.visibilityState === "hidden") { hiddenAt.current = Date.now(); return; }
			const away = hiddenAt.current === null ? 0 : Date.now() - hiddenAt.current;
			hiddenAt.current = null;
			void check(away > STALE_AFTER_MS);
		};
		const onOffline = () => set("offline");
		const onOnline = () => void check();
		document.addEventListener("visibilitychange", onVisibility);
		window.addEventListener("offline", onOffline);
		window.addEventListener("online", onOnline);
		return () => {
			document.removeEventListener("visibilitychange", onVisibility);
			window.removeEventListener("offline", onOffline);
			window.removeEventListener("online", onOnline);
		};
	}, [check, set]);

	useEffect(() => {
		const every = state === "offline" ? OFFLINE_POLL_MS : VISIBLE_POLL_MS;
		const id = setInterval(() => { if (document.visibilityState === "visible") void check(); }, every);
		return () => clearInterval(id);
	}, [state, check]);

	// Without a copy on the phone nothing works offline: keep saying so.
	const [quiet, setQuiet] = useState(false);
	useEffect(() => {
		setQuiet(false);
		if (state !== "offline" || !phoneData()) return;
		const id = setTimeout(() => setQuiet(true), 3500);
		return () => clearTimeout(id);
	}, [state]);

	useEffect(() => {
		if (state !== "restored") return;
		const id = setTimeout(() => set("online"), 1800);
		return () => clearTimeout(id);
	}, [state, set]);

	return (
		<div
			role="status"
			aria-live="polite"
			data-testid="mobile-connection"
			data-state={state}
			className={cn(
				"lh-connection-banner pointer-events-none fixed inset-x-0 top-0 z-[70] flex justify-center px-3 pt-[calc(env(safe-area-inset-top)+0.5rem)]",
				(state === "online" || quiet) && "lh-connection-hidden",
			)}
		>
			{state !== "online" && !quiet && (
				<span className={cn(
					"flex items-center gap-2 rounded-full border border-border bg-card/95 px-3 py-1.5 font-ui text-xs text-foreground shadow-lg backdrop-blur",
				)}>
					{state === "offline"
						? <WifiOffIcon className="size-3.5 text-warning" aria-hidden="true" />
						: <CheckIcon className="size-3.5 text-emerald-500" aria-hidden="true" />}
					{state === "offline" ? "Can't reach your computer" : "Reconnected"}
				</span>
			)}
		</div>
	);
}
