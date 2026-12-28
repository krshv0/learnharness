"use client";

import { useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import type { PhoneStatus } from "./phone-data";
import { usePhoneStatus } from "./phone-runtime";

const time = (at: number, now = Date.now()) => {
	const date = new Date(at);
	const clock = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
	return new Date(now).toDateString() === date.toDateString() ? clock : `${date.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${clock}`;
};

/** Plain words for the phone's copy: how current it is, what is waiting. */
export function syncLabel(status: PhoneStatus, now = Date.now()): string {
	const waiting = status.pending.filter((change) => change.kind === "rename" || !change.held).length;
	const tail = waiting ? ` · ${waiting} change${waiting === 1 ? "" : "s"} waiting` : "";
	switch (status.state) {
		case "synced": return waiting ? `${waiting} change${waiting === 1 ? "" : "s"} waiting` : "Synced";
		case "syncing": return "Syncing…";
		case "offline": return `Computer offline${status.lastSyncedAt ? ` · synced ${time(status.lastSyncedAt, now)}` : ""}${tail}`;
		case "unpaired": return `Not connected to your computer${tail}`;
		case "unknown": return "";
	}
}

/** The same, short enough for a screen header. */
export function shortSyncLabel(status: PhoneStatus): string {
	if (status.state !== "offline") return syncLabel(status);
	const waiting = status.pending.length;
	return waiting ? `Offline · ${waiting} waiting` : "Offline";
}

const never = () => () => {};
export function SyncStatus() {
	const status = usePhoneStatus();
	const ready = useSyncExternalStore(never, () => true, () => false);
	if (status.state === "unpaired") return <a href="/phone-pair" data-testid="phone-pair-link" className="flex min-h-11 min-w-0 items-center truncate font-ui text-xs text-foreground underline underline-offset-4">Connect this phone</a>;
	const label = ready ? shortSyncLabel(status) : "";
	return <span role="status" data-testid="phone-sync-status" data-state={status.state} className="flex min-w-0 items-center gap-1.5 truncate font-ui text-[11px] text-muted-foreground">
		{label && <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", status.state === "offline" ? "bg-warning" : status.state === "syncing" ? "animate-pulse bg-muted-foreground" : "bg-success")} />}
		<span className="truncate">{label}</span>
	</span>;
}
