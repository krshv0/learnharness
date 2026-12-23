"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsRow, SettingsSection } from "@/components/settings/controls.tsx";
import { phoneCopyEnabled, removePhoneCopy, restorePhoneCopy, usePhoneStatus } from "./phone-runtime";
import { syncLabel } from "./sync-status";

/** Settings on the phone: what is kept here, and how to remove it. */
export function ThisPhoneSection() {
	const status = usePhoneStatus();
	const [enabled, setEnabled] = useState<boolean | null>(null);
	const [confirming, setConfirming] = useState(false);
	const [busy, setBusy] = useState(false);
	useEffect(() => setEnabled(phoneCopyEnabled()), []);
	if (enabled === null) return null;
	const waiting = status.pending.length;
	return <SettingsSection title="This phone" testid="settings-section-this-phone">
		{enabled ? <>
			<SettingsRow label="Saved on this phone" hint="Your sessions, graph and settings open from here, even when your computer is off. They’re protected by your phone’s screen lock.">
				<span className="font-ui text-xs text-muted-foreground">{status.savedChats || "No"} session{status.savedChats === 1 ? "" : "s"}</span>
			</SettingsRow>
			<SettingsRow label="Sync"><span className="font-ui text-xs text-muted-foreground" role="status">{syncLabel(status)}</span></SettingsRow>
			{confirming ? <div role="alertdialog" aria-label="Remove from this phone" className="flex flex-col gap-3 rounded-lg border border-border p-4 text-sm">
				<p>Remove everything LearnHarness saved on this phone, including unsent drafts?{waiting > 0 && ` ${waiting} change${waiting === 1 ? "" : "s"} not yet sent to your computer will be lost.`} Nothing is deleted on your computer.</p>
				<div className="flex gap-2">
					<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
					<Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => { setBusy(true); void removePhoneCopy(); }}>{busy ? "Removing…" : "Remove"}</Button>
				</div>
			</div> : <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setConfirming(true)}>Remove from this phone</Button>}
		</> : <SettingsRow label="Nothing is saved on this phone" hint="LearnHarness works only while your computer is reachable.">
			<Button type="button" size="sm" variant="outline" onClick={restorePhoneCopy}>Save on this phone</Button>
		</SettingsRow>}
	</SettingsSection>;
}
