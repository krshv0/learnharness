"use client";

import { useEffect, useRef, useState } from "react";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { DeleteSessionDialog } from "@/components/delete-session-dialog";
import type { ChatListItem } from "@/src/core";
import type { PendingChange } from "./offline/phone-store";

type Session = Pick<ChatListItem, "id" | "title">;

/** Rename and delete for one row, as a small sheet from the bottom. Both
 *  work without the computer and are sent when it is back. */
export function SessionActions({ chat, onClose }: { chat: Session | null; onClose: () => void }) {
	const [mode, setMode] = useState<"menu" | "rename">("menu");
	const [title, setTitle] = useState("");
	const [deleting, setDeleting] = useState<Session | null>(null);
	const [failed, setFailed] = useState(false);
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => { setMode("menu"); setFailed(false); setTitle(chat?.title ?? ""); }, [chat]);
	useEffect(() => { if (mode === "rename") input.current?.select(); }, [mode]);
	useEffect(() => {
		if (!chat) return;
		const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [chat, onClose]);

	const rename = async () => {
		const next = title.trim();
		if (!chat || !next) return;
		if (next === chat.title) { onClose(); return; }
		try {
			const response = await fetch(`/api/chats/${chat.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: next }) });
			if (!response.ok) throw new Error(`rename failed: ${response.status}`);
			window.dispatchEvent(new CustomEvent("lh:chat-renamed", { detail: { id: chat.id, title: next } }));
			onClose();
		} catch { setFailed(true); }
	};
	const row = "lh-press-soft flex min-h-13 w-full items-center gap-3 rounded-xl px-3 text-left text-base active:bg-accent";
	return <>
		{chat && <div className="fixed inset-0 z-50 flex items-end">
			<div aria-hidden="true" className="absolute inset-0 bg-black/50" onClick={onClose} />
			<div role="dialog" aria-modal="true" aria-label={chat.title || "Untitled session"} data-testid="session-actions"
				className="lh-action-sheet relative w-full rounded-t-2xl border border-b-0 border-border bg-card px-3 pt-3 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
				<div className="truncate px-3 pb-2 font-ui text-xs text-muted-foreground">{chat.title || "Untitled session"}</div>
				{mode === "menu" ? <>
					<button type="button" className={row} onClick={() => setMode("rename")}><PencilIcon className="size-4" aria-hidden="true" />Rename</button>
					<button type="button" className={`${row} text-destructive`} onClick={() => { setDeleting(chat); onClose(); }}><Trash2Icon className="size-4" aria-hidden="true" />Delete</button>
				</> : <form className="flex flex-col gap-3 px-3 pb-1" onSubmit={(event) => { event.preventDefault(); void rename(); }}>
					<input ref={input} autoFocus value={title} onChange={(event) => setTitle(event.target.value)} aria-label="Session name" enterKeyHint="done"
						className="h-12 rounded-xl border border-border bg-background px-3 text-base outline-none focus-visible:border-ring" />
					{failed && <p role="alert" className="text-sm text-destructive">Couldn&apos;t rename the session. Try again.</p>}
					<div className="flex justify-end gap-2">
						<button type="button" onClick={onClose} className="lh-press min-h-11 rounded-xl px-4 font-ui text-sm text-muted-foreground">Cancel</button>
						<button type="submit" disabled={!title.trim()} className="lh-press min-h-11 rounded-xl border border-border px-4 font-ui text-sm disabled:opacity-40">Save</button>
					</div>
				</form>}
			</div>
		</div>}
		<DeleteSessionDialog chat={deleting} onClose={() => setDeleting(null)} onDeleted={() => setDeleting(null)} />
	</>;
}

/** A session deleted here that has new messages on the computer. */
export function HeldDeletions({ pending, onResolve }: { pending: readonly PendingChange[]; onResolve: (chatId: string, remove: boolean) => void }) {
	const held = pending.filter((change) => change.kind === "delete" && change.held);
	return <>{held.map((change) => <div key={change.key} role="alert" data-testid="held-deletion" className="mx-4 mt-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
		<p>“{change.title}” has new messages on your computer since you deleted it here. Delete it anyway?</p>
		<div className="mt-3 flex justify-end gap-2">
			<button type="button" onClick={() => onResolve(change.chatId, false)} className="lh-press min-h-11 rounded-xl border border-border px-4 font-ui text-sm">Keep it</button>
			<button type="button" onClick={() => onResolve(change.chatId, true)} className="lh-press min-h-11 rounded-xl border border-destructive/50 px-4 font-ui text-sm text-destructive">Delete</button>
		</div>
	</div>)}</>;
}
