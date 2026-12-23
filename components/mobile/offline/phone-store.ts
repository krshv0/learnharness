/**
 * The phone's own database: a copy of what the computer last sent, plus the
 * changes waiting to go back. The computer stays the authority; everything
 * here except `pending` can be thrown away and downloaded again.
 */

/** One saved GET reply, keyed by its URL. */
export interface SavedReply { url: string; body: string; savedAt: number }

/** One whole session. `updatedAt` is the list's stamp it was saved at. */
export interface SavedChat { id: string; updatedAt: string; body: string; savedAt: number }

/** A change made while the computer was out of reach. */
export type PendingChange =
	| { key: string; kind: "rename"; chatId: string; title: string; at: string }
	| {
		key: string; kind: "delete"; chatId: string; title: string; at: string;
		mode: "preserve-graph" | "delete-nodes";
		/** The session's stamp when it was deleted here. */
		unchangedSince?: string;
		/** The session gained messages elsewhere: waiting for the learner. */
		held?: true;
	};

export interface PhoneStore {
	reply(url: string): Promise<SavedReply | undefined>;
	saveReply(reply: SavedReply): Promise<void>;
	chat(id: string): Promise<SavedChat | undefined>;
	/** id → updatedAt for every saved session. */
	chatStamps(): Promise<Map<string, string>>;
	saveChat(chat: SavedChat): Promise<void>;
	removeChat(id: string): Promise<void>;
	pending(): Promise<PendingChange[]>;
	savePending(change: PendingChange): Promise<void>;
	removePending(key: string): Promise<void>;
	clear(): Promise<void>;
}

const NAME = "lh-phone";
const VERSION = 1;
const REPLIES = "replies", CHATS = "chats", PENDING = "pending";

const done = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
	request.onsuccess = () => resolve(request.result);
	request.onerror = () => reject(request.error);
});

export function indexedDBStore(factory: IDBFactory = indexedDB): PhoneStore {
	let opening: Promise<IDBDatabase> | undefined;
	const open = () => opening ??= new Promise<IDBDatabase>((resolve, reject) => {
		const request = factory.open(NAME, VERSION);
		request.onupgradeneeded = () => {
			const db = request.result;
			db.createObjectStore(REPLIES, { keyPath: "url" });
			// The stamps are read on every sync; an index avoids loading
			// whole sessions for them.
			db.createObjectStore(CHATS, { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
			db.createObjectStore(PENDING, { keyPath: "key" });
		};
		request.onsuccess = () => {
			const db = request.result;
			db.onversionchange = () => db.close();
			db.onclose = () => { opening = undefined; };
			resolve(db);
		};
		request.onerror = () => { opening = undefined; reject(request.error); };
	});
	const on = async (name: string, mode: IDBTransactionMode) => (await open()).transaction(name, mode).objectStore(name);
	const write = async (name: string, act: (store: IDBObjectStore) => void) => {
		const store = await on(name, "readwrite");
		await new Promise<void>((resolve, reject) => {
			store.transaction.oncomplete = () => resolve();
			store.transaction.onerror = store.transaction.onabort = () => reject(store.transaction.error);
			act(store);
		});
	};
	return {
		reply: async (url) => done((await on(REPLIES, "readonly")).get(url)),
		saveReply: (reply) => write(REPLIES, (store) => store.put(reply)),
		chat: async (id) => done((await on(CHATS, "readonly")).get(id)),
		chatStamps: async () => {
			const index = (await on(CHATS, "readonly")).index("updatedAt");
			const stamps = new Map<string, string>();
			const cursor = index.openKeyCursor();
			await new Promise<void>((resolve, reject) => {
				cursor.onerror = () => reject(cursor.error);
				cursor.onsuccess = () => {
					const at = cursor.result;
					if (!at) { resolve(); return; }
					stamps.set(String(at.primaryKey), String(at.key));
					at.continue();
				};
			});
			return stamps;
		},
		saveChat: (chat) => write(CHATS, (store) => store.put(chat)),
		removeChat: (id) => write(CHATS, (store) => store.delete(id)),
		pending: async () => done((await on(PENDING, "readonly")).getAll()),
		savePending: (change) => write(PENDING, (store) => store.put(change)),
		removePending: (key) => write(PENDING, (store) => store.delete(key)),
		clear: async () => { for (const name of [REPLIES, CHATS, PENDING]) await write(name, (store) => store.clear()); },
	};
}

/** For tests, and for browsers that refuse a database (private windows). */
export function memoryStore(): PhoneStore {
	const replies = new Map<string, SavedReply>(), chats = new Map<string, SavedChat>(), pending = new Map<string, PendingChange>();
	return {
		reply: async (url) => replies.get(url),
		saveReply: async (reply) => { replies.set(reply.url, reply); },
		chat: async (id) => chats.get(id),
		chatStamps: async () => new Map([...chats.values()].map((chat) => [chat.id, chat.updatedAt])),
		saveChat: async (chat) => { chats.set(chat.id, chat); },
		removeChat: async (id) => { chats.delete(id); },
		pending: async () => [...pending.values()],
		savePending: async (change) => { pending.set(change.key, change); },
		removePending: async (key) => { pending.delete(key); },
		clear: async () => { replies.clear(); chats.clear(); pending.clear(); },
	};
}
