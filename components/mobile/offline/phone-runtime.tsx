"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { reopenEventsChannel, useNotifyHub, useServerEvent, useServerResync } from "@/components/server-events";
import { isMobilePath } from "../mobile-routes";
import { PhoneData, type PhoneStatus } from "./phone-data";
import { indexedDBStore, memoryStore } from "./phone-store";

/** Set when the learner chose not to keep sessions on this phone. */
const OFF_KEY = "lh.phoneCopyOff";
const SYNCED_KEY = "lh.phoneSyncedAt";
export const DRAFT_PREFIX = "lh.phoneDraft.";
const OFFLINE_RETRY_MS = 5000;
const WORKER = "/phone-sw.js";
/** Settings-like copies changed on the computer: screens read them again. */
export const PHONE_DATA_CHANGED = "lh:phone-data-changed";

const local = {
	get: (key: string) => { try { return window.localStorage.getItem(key); } catch { return null; } },
	set: (key: string, value: string) => { try { window.localStorage.setItem(key, value); } catch { /* storage unavailable */ } },
	remove: (key: string) => { try { window.localStorage.removeItem(key); } catch { /* storage unavailable */ } },
};

let phone: PhoneData | undefined;
export const phoneData = () => phone;
export const phoneCopyEnabled = () => local.get(OFF_KEY) !== "1";

/** Runs once, before any screen's first request (this module is part of the
 *  root bundle). Only documents opened on a phone route are affected; with
 *  the copy turned off the screens work directly from the computer. */
function install() {
	if (typeof window === "undefined" || window.lh || phone || !phoneCopyEnabled() || !isMobilePath(window.location?.pathname)) return;
	const browserFetch = window.fetch.bind(window);
	let store;
	try { store = window.indexedDB ? indexedDBStore() : memoryStore(); } catch { store = memoryStore(); }
	const data = phone = new PhoneData({
		store, fetch: browserFetch,
		readLastSynced: () => Number(local.get(SYNCED_KEY)) || null,
		writeLastSynced: (at) => local.set(SYNCED_KEY, String(at)),
	});
	window.fetch = (input, init) => {
		if (typeof input === "string" && input.startsWith("/api/")) return data.handle(input, init) ?? browserFetch(input, init);
		return browserFetch(input, init);
	};
}
install();

const SERVER_STATUS: PhoneStatus = { state: "unknown", lastSyncedAt: null, pending: [], savedChats: 0 };
export function usePhoneStatus(): PhoneStatus {
	return useSyncExternalStore(
		useCallback((cb: () => void) => phone?.subscribe(cb) ?? (() => {}), []),
		() => phone?.status() ?? SERVER_STATUS,
		() => SERVER_STATUS,
	);
}

/** Keeps the phone's copy current while the app is open, and tells screens
 *  when something they show has changed. Mounted once by the phone shell. */
export function PhoneSync() {
	const hub = useNotifyHub();
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const soon = useCallback((delay = 1200) => {
		clearTimeout(timer.current);
		timer.current = setTimeout(() => void phone?.sync(), delay);
	}, []);
	useEffect(() => {
		if (!phone) return;
		phone.changed = (url) => {
			if (url === "/api/chats") hub?.dispatch("chats-changed", "{}");
			else if (url === "/api/graph" || url === "/api/graph/costs") window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: {} }));
			else if (url === "/api/graph/sources") hub?.dispatch("sources-changed", "{}");
			else window.dispatchEvent(new CustomEvent(PHONE_DATA_CHANGED, { detail: url }));
		};
		void phone.sync();
		const onVisible = () => { if (document.visibilityState === "visible") soon(0); };
		document.addEventListener("visibilitychange", onVisible);
		return () => { document.removeEventListener("visibilitychange", onVisible); clearTimeout(timer.current); };
	}, [hub, soon]);
	// `changed` announces chats-changed too; the sync it triggers finds the
	// same list and stops there.
	useServerEvent("chats-changed", () => soon());
	useServerEvent("turn-settled", () => soon());
	useServerEvent("record-changed", () => soon());
	useServerEvent("activity-changed", () => soon(3000));
	useServerResync(() => soon(0));
	// Notice the computer coming back without waiting for a tap.
	const offline = usePhoneStatus().state === "offline";
	useEffect(() => {
		if (!offline) return;
		const id = setInterval(() => { if (document.visibilityState === "visible") soon(0); }, OFFLINE_RETRY_MS);
		// Runs when it is reachable again: the old connection is gone.
		return () => { clearInterval(id); reopenEventsChannel(); };
	}, [offline, soon]);
	useEffect(() => keepAppOnPhone(), []);
	return null;
}

/** The app's own files. Updates download behind the running app and apply
 *  the next time it is opened, or when it returns from the background. */
function keepAppOnPhone(): (() => void) | undefined {
	// Development builds reuse file names, so a saved copy would go stale.
	if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator) || !phone) return;
	let updated = false, hidden = false, stopped = false;
	const onMessage = (event: MessageEvent) => { if ((event.data as { type?: string } | null)?.type === "lh-app-updated") updated = true; };
	const onVisible = () => {
		if (document.visibilityState === "hidden") { hidden = true; return; }
		// A lesson may hold a running reply or a half-made answer: leave it.
		if (updated && hidden && !window.location.pathname.startsWith("/m/chat/")) window.location.reload();
	};
	navigator.serviceWorker.addEventListener("message", onMessage);
	document.addEventListener("visibilitychange", onVisible);
	void (async () => {
		await navigator.serviceWorker.register(WORKER, { scope: "/m", updateViaCache: "none" });
		const { active } = await navigator.serviceWorker.ready;
		if (stopped) return;
		// The first visit loaded these before the worker existed.
		const urls = performance.getEntriesByType("resource").map((entry) => new URL(entry.name)).filter((url) => url.origin === window.location.origin).map((url) => url.pathname + url.search);
		active?.postMessage({ type: "lh-keep", urls });
		void navigator.storage?.persist?.();
		// Code colors load on first use; fetch them now so they work offline.
		setTimeout(() => { if (!stopped) void import("@/components/code-highlighting-runtime").catch(() => {}); }, 8000);
	})().catch((error) => console.error("[phone] keeping the app failed:", error));
	return () => { stopped = true; navigator.serviceWorker.removeEventListener("message", onMessage); document.removeEventListener("visibilitychange", onVisible); };
}

/** Remove everything LearnHarness saved on this phone, and stop saving. */
export async function removePhoneCopy(): Promise<void> {
	local.set(OFF_KEY, "1");
	await phone?.clear();
	try { for (const key of Object.keys(window.localStorage)) if (key.startsWith(DRAFT_PREFIX) || key === SYNCED_KEY) local.remove(key); } catch { /* storage unavailable */ }
	const registrations = await navigator.serviceWorker?.getRegistrations?.() ?? [];
	await Promise.all(registrations.filter((entry) => new URL(entry.scope).pathname === "/m").map((entry) => entry.unregister()));
	if ("caches" in window) for (const name of await caches.keys()) if (name.startsWith("lh-phone-")) await caches.delete(name);
	window.location.reload();
}
export function restorePhoneCopy(): void {
	local.remove(OFF_KEY);
	window.location.reload();
}

/** A message being written, kept across app restarts. */
export const phoneDraft = {
	read: (key: string) => phone ? local.get(DRAFT_PREFIX + key) ?? "" : "",
	write: (key: string, text: string) => {
		if (!phone) return;
		if (text.trim()) local.set(DRAFT_PREFIX + key, text); else local.remove(DRAFT_PREFIX + key);
	},
};
