import type { ChatListItem } from "@/src/core";
import type { PendingChange, PhoneStore } from "./phone-store";

/**
 * What the phone does without the computer. Screens keep calling fetch; on
 * phone routes that fetch comes here first (see phone-runtime.tsx):
 *
 * - lists, the graph and settings answer from the phone's copy at once, and
 *   are checked against the computer behind the screen (`changed` tells the
 *   screen to read again only when something differs);
 * - renames and deletions made out of reach are kept and sent later;
 * - everything else (replies, side questions, uploads, keys) goes to the
 *   computer, and fails plainly when it is out of reach.
 */

/** GETs that can be shown from the phone's copy. */
const LOCAL_FIRST = new Set([
	"/api/chats", "/api/graph", "/api/graph/costs", "/api/graph/sources", "/api/graph/render-settings",
	"/api/settings", "/api/settings/prompts", "/api/models", "/api/keys", "/api/themes",
]);
/** Which code may run is the computer's decision, so ask it first. */
const LOCAL_FALLBACK = new Set(["/api/plugins"]);
/** Downloaded on every sync, so these screens work before their first visit. */
const ALWAYS_KEPT = ["/api/settings", "/api/graph", "/api/graph/costs", "/api/graph/render-settings", "/api/graph/sources", "/api/models", "/api/keys", "/api/themes", "/api/settings/prompts"];

const LIST = "/api/chats";
const CHAT = /^\/api\/chats\/([A-Za-z0-9_-]+)$/;
const SIDE_CHATS = /^\/api\/chats\/([A-Za-z0-9_-]+)\/side-chats$/;
/** A copy confirmed this recently isn't checked again. */
const FRESH_MS = 1500;
const PROBE_MS = 4000;
const FALLBACK_MS = 5000;
/** Heard from the computer this recently: no need to ask before sending. */
const HEARD_MS = 10_000;

export const UNREACHABLE = "Can’t reach your computer, so this wasn’t sent. It’s kept here as a draft.";
export class ComputerUnreachableError extends Error {
	constructor(message = UNREACHABLE) { super(message); this.name = "ComputerUnreachableError"; }
}

/** The gate's answer to a phone it doesn't know (electron/phone-access.cjs). */
const NOT_PAIRED = "This phone isn’t connected to your computer, so this wasn’t sent.";

/** "unpaired": in reach, but the computer wants this phone to connect again. */
export type SyncState = "unknown" | "syncing" | "synced" | "offline" | "unpaired";
export interface PhoneStatus {
	state: SyncState;
	lastSyncedAt: number | null;
	/** Changes not yet on the computer, held deletions included. */
	pending: readonly PendingChange[];
	savedChats: number;
}

export interface PhoneDataOptions {
	store: PhoneStore;
	/** The browser's own fetch. */
	fetch: typeof fetch;
	now?: () => number;
	/** A saved copy was replaced by a different one. */
	changed?: (url: string) => void;
	/** Where the last-synced time survives restarts. */
	readLastSynced?: () => number | null;
	writeLastSynced?: (at: number) => void;
}

const json = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** `tailscale serve` and the app's gate answer these when the app is closed. */
const unreachable = (response: Response) => response.status === 502 || response.status === 504;
const notPaired = async (response: Response) => (await response.clone().json().catch(() => null) as { code?: unknown } | null)?.code === "phone_not_paired";
const aborted = (init?: RequestInit) => init?.signal?.aborted === true;

/** A saved graph differs only if something other than node positions does:
 *  opening the graph moves nodes, and that must not reload it. */
export function sameReply(url: string, a: string, b: string): boolean {
	if (a === b) return true;
	if (url !== "/api/graph") return false;
	const plain = (text: string) => JSON.stringify({ ...JSON.parse(text), positions: undefined });
	try { return plain(a) === plain(b); } catch { return false; }
}

/** The list with the phone's unsent changes applied. */
export function withPending(chats: readonly ChatListItem[], pending: readonly PendingChange[]): ChatListItem[] {
	const gone = new Set(pending.filter((change) => change.kind === "delete" && !change.held).map((change) => change.chatId));
	const titles = new Map(pending.flatMap((change) => change.kind === "rename" ? [[change.chatId, change.title] as const] : []));
	return chats.filter((chat) => !gone.has(chat.id)).map((chat) => titles.has(chat.id) ? { ...chat, title: titles.get(chat.id)! } : chat);
}

export class PhoneData {
	private readonly store: PhoneStore;
	private readonly raw: typeof fetch;
	private readonly now: () => number;
	private readonly listeners = new Set<() => void>();
	private readonly checking = new Map<string, Promise<boolean>>();
	private readonly refetching = new Map<string, Promise<void>>();
	private readonly confirmedAt = new Map<string, number>();
	private syncing: Promise<void> | undefined;
	private again = false;
	private heardAt = -Infinity;
	private options: PhoneDataOptions;
	private statusValue: PhoneStatus;

	constructor(options: PhoneDataOptions) {
		this.options = options;
		this.store = options.store;
		this.raw = options.fetch;
		this.now = options.now ?? Date.now;
		this.statusValue = { state: "unknown", lastSyncedAt: options.readLastSynced?.() ?? null, pending: [], savedChats: 0 };
	}

	set changed(cb: ((url: string) => void) | undefined) { this.options = { ...this.options, changed: cb }; }
	status = (): PhoneStatus => this.statusValue;
	subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
	private publish(next: Partial<PhoneStatus>) {
		this.statusValue = { ...this.statusValue, ...next };
		for (const cb of [...this.listeners]) cb();
	}
	private heard() { this.heardAt = this.now(); }
	markOffline() { this.heardAt = -Infinity; if (this.statusValue.state !== "offline") this.publish({ state: "offline" }); }

	/** One request to the computer. Out of reach always throws the same error. */
	private async ask(url: string, init?: RequestInit, timeout?: number): Promise<Response> {
		const limit = timeout === undefined ? undefined : AbortSignal.timeout(timeout);
		const signal = limit && init?.signal ? AbortSignal.any([limit, init.signal]) : limit ?? init?.signal;
		let response: Response;
		try { response = await this.raw(url, { ...init, ...(signal ? { signal } : {}) }); }
		catch (cause) {
			if (aborted(init)) throw cause;
			this.markOffline();
			throw new ComputerUnreachableError();
		}
		if (unreachable(response)) { this.markOffline(); throw new ComputerUnreachableError(); }
		this.heard();
		// Treated as out of reach, so saved copies stay readable and changes wait.
		if (response.status === 401 && await notPaired(response)) {
			if (this.statusValue.state !== "unpaired") this.publish({ state: "unpaired" });
			throw new ComputerUnreachableError(NOT_PAIRED);
		}
		return response;
	}
	/** Heard from it lately, or it answers now. Without this a request to a
	 *  sleeping computer could hang for minutes. */
	private async inTouch(): Promise<boolean> { return this.now() - this.heardAt <= HEARD_MS || await this.reachable(); }
	async reachable(): Promise<boolean> {
		try { return (await this.ask("/manifest.webmanifest", { cache: "no-store" }, PROBE_MS)).ok; }
		catch { return false; }
	}

	// ── What screens call ───────────────────────────────────────────────────

	/** Handles app data requests; undefined means "not mine, use fetch". */
	handle(url: string, init?: RequestInit): Promise<Response> | undefined {
		const [path, query = ""] = url.split("?") as [string, string?];
		if (!path.startsWith("/api/")) return undefined;
		const method = (init?.method ?? "GET").toUpperCase();
		if (method === "GET") {
			if (!query && LOCAL_FIRST.has(path)) return this.localFirst(path, init);
			if (!query && LOCAL_FALLBACK.has(path)) return this.localFallback(path, init);
			const side = !query && SIDE_CHATS.exec(path);
			if (side) return this.sideChats(side[1]!, url, init);
			const chat = !query && CHAT.exec(path);
			if (chat) return this.readChat(chat[1]!, init);
			return this.ask(url, init);
		}
		const chat = CHAT.exec(path);
		if (chat && method === "PUT") return this.rename(chat[1]!, url, init!);
		if (chat && method === "DELETE") return this.remove(chat[1]!, new URLSearchParams(query).get("mode"), url, init!);
		return this.send(url, path, init!);
	}

	private async localFirst(url: string, init?: RequestInit): Promise<Response> {
		await this.refetching.get(url);
		const saved = await this.store.reply(url).catch(() => undefined);
		if (!saved) {
			const response = await this.ask(url, init);
			if (!response.ok) return response;
			const body = await response.text();
			await this.keep(url, body);
			return json(await this.project(url, body));
		}
		if (this.now() - (this.confirmedAt.get(url) ?? -Infinity) > FRESH_MS) void this.check(url);
		return json(await this.project(url, saved.body));
	}
	private async localFallback(url: string, init?: RequestInit): Promise<Response> {
		try {
			const response = await this.ask(url, init, FALLBACK_MS);
			const body = await response.text();
			if (response.ok) await this.keep(url, body);
			return json(body, response.status);
		} catch (error) {
			const saved = aborted(init) ? undefined : await this.store.reply(url).catch(() => undefined);
			if (!saved) throw error;
			return json(saved.body);
		}
	}
	/** Compare one saved copy with the computer's. True if it differed. */
	private check(url: string): Promise<boolean> {
		const running = this.checking.get(url);
		if (running) return running;
		const task = (async () => {
			try {
				const response = await this.ask(url, { cache: "no-store" });
				if (!response.ok) return false;
				const body = await response.text();
				const saved = await this.store.reply(url).catch(() => undefined);
				await this.keep(url, body);
				if (!saved || sameReply(url, saved.body, body)) return false;
				this.options.changed?.(url);
				return true;
			} catch { return false; }
			finally { this.checking.delete(url); }
		})();
		this.checking.set(url, task);
		return task;
	}
	private async keep(url: string, body: string) {
		this.confirmedAt.set(url, this.now());
		await this.store.saveReply({ url, body, savedAt: this.now() }).catch(() => {});
	}
	private async project(url: string, body: string): Promise<string> {
		if (url !== LIST) return body;
		const pending = await this.store.pending().catch(() => []);
		const parsed = JSON.parse(body) as { chats: ChatListItem[] };
		// "Busy" is live state: an old copy can't vouch for it.
		const chats = this.statusValue.state === "offline" || this.statusValue.state === "unpaired" ? parsed.chats.map((chat) => ({ ...chat, busy: false, compacting: false })) : parsed.chats;
		return JSON.stringify({ ...parsed, chats: withPending(chats, pending) });
	}

	/** Live views read the real record: an old copy here could undo a turn. */
	private async readChat(id: string, init?: RequestInit): Promise<Response> {
		const response = await this.ask(`/api/chats/${id}`, init);
		if (!response.ok) { if (response.status === 404) await this.store.removeChat(id).catch(() => {}); return response; }
		const body = await response.text();
		await this.keepChat(id, body);
		return json(body);
	}
	private async keepChat(id: string, body: string) {
		const { updatedAt, turnInFlight } = JSON.parse(body) as { updatedAt: string; turnInFlight?: boolean };
		// Mid-turn records are incomplete: stamp them so the next sync refetches.
		await this.store.saveChat({ id, updatedAt: turnInFlight ? "" : updatedAt, body, savedAt: this.now() }).catch(() => {});
	}
	private async sideChats(id: string, url: string, init?: RequestInit): Promise<Response> {
		try { return await this.ask(url, init); }
		catch (error) {
			const saved = aborted(init) ? undefined : await this.savedChat(id);
			if (!saved) throw error;
			return json({ threads: saved.sideChats ?? [], answering: {} });
		}
	}
	/** The phone's copy of a session, without live state it can't know. */
	async savedChat(id: string): Promise<Record<string, unknown> | undefined> {
		const saved = await this.store.chat(id).catch(() => undefined);
		if (!saved) return undefined;
		const rename = (await this.store.pending().catch(() => [])).find((change) => change.kind === "rename" && change.chatId === id);
		return { ...JSON.parse(saved.body) as Record<string, unknown>, ...(rename ? { title: rename.title } : {}), turnInFlight: false, compacting: false, turnError: undefined };
	}

	/** Sends that need the computer. Checked first when it hasn't been heard
	 *  from lately, so an unsent message comes back in seconds, not minutes. */
	private async send(url: string, path: string, init: RequestInit): Promise<Response> {
		if (!await this.inTouch()) throw new ComputerUnreachableError();
		if (path.startsWith("/api/settings/")) {
			// A settings save replaces a whole section. If this screen is still
			// showing an older copy, saving would undo the computer's change.
			if (await this.checking.get("/api/settings")) return json({ error: "These settings just changed on your computer. Check them, then try again." }, 409);
		}
		const response = await this.ask(url, init);
		// Node positions are saved after every layout; they change no other view.
		if (response.ok && path !== "/api/graph/positions" && /^\/api\/(settings|keys|models|themes|custom-provider|claude-code|antigravity|graph)(\/|$)/.test(path)) {
			const graph = path.startsWith("/api/graph");
			for (const kept of ALWAYS_KEPT) if (graph === kept.startsWith("/api/graph")) this.refetch(kept);
		}
		return response;
	}
	/** Read-after-write: a saved copy isn't shown again until this settles. */
	private refetch(url: string) {
		const task: Promise<void> = (async () => {
			try {
				await this.checking.get(url);
				if (!await this.store.reply(url)) return;
				const response = await this.ask(url, { cache: "no-store" }, FALLBACK_MS);
				if (response.ok) await this.keep(url, await response.text());
			} catch { /* the next sync */ }
		})().finally(() => { if (this.refetching.get(url) === task) this.refetching.delete(url); });
		this.refetching.set(url, task);
	}

	// ── Changes that can wait ───────────────────────────────────────────────

	private async rename(chatId: string, url: string, init: RequestInit): Promise<Response> {
		const title = String((JSON.parse(String(init.body)) as { title?: unknown }).title ?? "").trim();
		if (!title) return json({ error: "title must be a non-empty string" }, 400);
		const at = new Date(this.now()).toISOString();
		try {
			const response = await this.ask(url, { ...init, body: JSON.stringify({ title, at }) }, FALLBACK_MS);
			if (response.ok) { await this.store.removePending(`rename:${chatId}`); await this.patchList((chat) => chat.id === chatId ? { ...chat, title } : chat); }
			return response;
		} catch (error) {
			if (!(error instanceof ComputerUnreachableError)) throw error;
			await this.queue({ key: `rename:${chatId}`, kind: "rename", chatId, title, at });
			return json({ title });
		}
	}
	private async remove(chatId: string, mode: string | null, url: string, init: RequestInit): Promise<Response> {
		if (mode !== "preserve-graph" && mode !== "delete-nodes") return this.ask(url, init);
		const listed = (await this.listed()).find((chat) => chat.id === chatId);
		const stamp = listed?.updatedAt;
		try {
			if (!await this.inTouch()) throw new ComputerUnreachableError();
			const response = await this.ask(`/api/chats/${chatId}?mode=${mode}${stamp ? `&unchangedSince=${encodeURIComponent(stamp)}` : ""}`, init);
			if (response.ok || response.status === 404) await this.forget(chatId);
			// The list on screen was older than the session: show the new one.
			if (response.status === 409) void this.check(LIST);
			return response;
		} catch (error) {
			if (!(error instanceof ComputerUnreachableError)) throw error;
			await this.store.removePending(`rename:${chatId}`);
			await this.queue({ key: `delete:${chatId}`, kind: "delete", chatId, title: listed?.title ?? "Untitled session", mode, at: new Date(this.now()).toISOString(), ...(stamp ? { unchangedSince: stamp } : {}) });
			return json({ ok: true, mode, graphRevision: 0 });
		}
	}
	private async queue(change: PendingChange) {
		await this.store.savePending(change);
		await this.refreshPending();
		this.options.changed?.(LIST);
	}
	private async refreshPending() { this.publish({ pending: await this.store.pending().catch(() => []) }); }
	private async listed(): Promise<ChatListItem[]> {
		const saved = await this.store.reply(LIST).catch(() => undefined);
		return saved ? (JSON.parse(saved.body) as { chats: ChatListItem[] }).chats : [];
	}
	private async patchList(map: (chat: ChatListItem) => ChatListItem | null) {
		const saved = await this.store.reply(LIST).catch(() => undefined);
		if (!saved) return;
		const chats = (JSON.parse(saved.body) as { chats: ChatListItem[] }).chats.flatMap((chat) => map(chat) ?? []);
		await this.store.saveReply({ ...saved, body: JSON.stringify({ chats }) });
	}
	private async forget(chatId: string) {
		await this.store.removeChat(chatId);
		await this.store.removePending(`rename:${chatId}`);
		await this.store.removePending(`delete:${chatId}`);
		await this.patchList((chat) => chat.id === chatId ? null : chat);
		await this.refreshPending();
	}

	/** The learner's answer about a deletion held back by new messages. */
	async resolveHeld(chatId: string, remove: boolean): Promise<void> {
		const change = (await this.store.pending()).find((entry) => entry.kind === "delete" && entry.chatId === chatId && entry.held);
		if (change?.kind !== "delete") return;
		if (!remove) await this.store.removePending(change.key);
		else {
			// Approved for what is on the computer NOW, not for later messages.
			const stamp = (await this.listed()).find((chat) => chat.id === chatId)?.updatedAt;
			const { held: _held, unchangedSince: _old, ...rest } = change;
			await this.store.savePending({ ...rest, ...(stamp ? { unchangedSince: stamp } : {}) });
		}
		await this.refreshPending();
		this.options.changed?.(LIST);
		if (remove) await this.sync();
	}

	// ── Sync ────────────────────────────────────────────────────────────────

	/** Send what waited, then download what changed. Calls while one runs
	 *  collapse into a single further pass. */
	sync(): Promise<void> {
		if (this.syncing) { this.again = true; return this.syncing; }
		return this.syncing = (async () => {
			try { do { this.again = false; await this.pass(); } while (this.again); }
			finally { this.syncing = undefined; }
		})();
	}
	private async pass() {
		await this.refreshPending();
		if (!this.statusValue.savedChats) this.publish({ savedChats: (await this.store.chatStamps().catch(() => new Map())).size });
		if (!await this.reachable()) { this.markOffline(); return; }
		if (this.statusValue.state !== "synced" && this.statusValue.state !== "unpaired") this.publish({ state: "syncing" });
		try {
			await this.sendPending();
			const response = await this.ask(LIST, { cache: "no-store" });
			if (!response.ok) throw new Error(`status ${response.status}`);
			const body = await response.text();
			const before = await this.store.reply(LIST).catch(() => undefined);
			await this.keep(LIST, body);
			if (!before || before.body !== body) this.options.changed?.(LIST);
			const { chats } = JSON.parse(body) as { chats: ChatListItem[] };
			const stamps = await this.store.chatStamps();
			const live = new Set(chats.map((chat) => chat.id));
			for (const id of stamps.keys()) if (!live.has(id)) await this.store.removeChat(id);
			for (const chat of chats) {
				if (chat.busy || stamps.get(chat.id) === chat.updatedAt) continue;
				if (this.statusValue.state !== "syncing") this.publish({ state: "syncing" });
				await this.readChat(chat.id, { cache: "no-store" });
			}
			for (const url of ALWAYS_KEPT) {
				if (await this.store.reply(url).catch(() => undefined)) { await this.check(url); continue; }
				const first = await this.ask(url, { cache: "no-store" });
				if (first.ok) { await this.keep(url, await first.text()); this.options.changed?.(url); }
			}
			const at = this.now();
			this.options.writeLastSynced?.(at);
			this.publish({ state: "synced", lastSyncedAt: at, savedChats: (await this.store.chatStamps()).size });
		} catch (error) {
			if (error instanceof ComputerUnreachableError) return;
			console.error("[phone] sync failed:", error);
			this.publish({ state: "unknown" });
		}
	}
	private async sendPending() {
		const waiting = (await this.store.pending()).sort((a, b) => a.at < b.at ? -1 : 1);
		for (const change of waiting) {
			if (change.kind === "rename") {
				const response = await this.ask(`/api/chats/${change.chatId}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: change.title, at: change.at }) });
				// 404: deleted on the computer meanwhile. Nothing left to rename.
				if (response.ok || response.status === 404) await this.store.removePending(change.key);
				continue;
			}
			if (change.held) continue;
			const response = await this.ask(`/api/chats/${change.chatId}?mode=${change.mode}${change.unchangedSince ? `&unchangedSince=${encodeURIComponent(change.unchangedSince)}` : ""}`, { method: "DELETE" });
			if (response.ok || response.status === 404) { await this.forget(change.chatId); continue; }
			const { code } = await response.json().catch(() => ({})) as { code?: string };
			// Anything else (a turn running, extraction winding down) clears by itself.
			if (code === "session_changed") await this.store.savePending({ ...change, held: true });
		}
		await this.refreshPending();
	}

	/** Remove every copy and waiting change from this phone. */
	async clear(): Promise<void> {
		await this.syncing;
		await this.store.clear();
		this.confirmedAt.clear();
		this.publish({ state: "unknown", lastSyncedAt: null, pending: [], savedChats: 0 });
	}
}
