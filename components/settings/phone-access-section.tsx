"use client";

import { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { Button } from "@/components/ui/button";
import { SettingsRow, SettingsSection, Toggle } from "./controls.tsx";

/** Snapshot from electron/phone-access.cjs. */
export interface PhoneAccessState {
	enabled: boolean;
	status: "off" | "starting" | "on" | "approve" | "problem";
	problem: "not-installed" | "signed-out" | "stopped" | "no-name" | "tagged" | "in-use" | "funnel" | "port" | "permission" | "failed" | null;
	/** This computer's address for the phone. */
	url: string | null;
	/** How many phones are connected. */
	phones: number;
	/** One-time code for a new phone, while one is being shown. */
	code: string | null;
}

export interface PhoneAccessBridge {
	status(): Promise<PhoneAccessState>;
	setEnabled(enabled: boolean): Promise<PhoneAccessState>;
	retry(): Promise<PhoneAccessState>;
	/** Shows a one-time code; it goes away once used or after ten minutes. */
	pair(): Promise<PhoneAccessState>;
	cancelPair(): Promise<PhoneAccessState>;
	/** Disconnects every phone. */
	unpair(): Promise<PhoneAccessState>;
	/** Opens Tailscale's one-time approval page; main owns the address. */
	openApproval(): Promise<PhoneAccessState>;
	openInstall(): Promise<PhoneAccessState>;
	onChange(cb: (state: PhoneAccessState) => void): () => void;
}

/** Lets this user share through Tailscale without sudo. Linux only. */
const OPERATOR_COMMAND = "sudo tailscale set --operator=$USER";

const PROBLEMS: Record<NonNullable<PhoneAccessState["problem"]>, string> = {
	"not-installed": "Tailscale isn't installed on this computer.",
	"signed-out": "Tailscale is signed out. Sign in to it on this computer.",
	stopped: "Tailscale isn't connected. Turn it on, then try again.",
	"no-name": "This computer has no Tailscale address. Turn on MagicDNS in the Tailscale admin console.",
	tagged: "This computer is signed in to Tailscale as a tagged device. Sign in with your own account instead.",
	"in-use": "Tailscale Serve is already sharing something else from this computer. Turn that off first.",
	funnel: "Tailscale Funnel is making this address public. Turn Funnel off first.",
	port: "Another program is using the port LearnHarness needs. Restart LearnHarness and try again.",
	permission: "Tailscale doesn't let your user account share from this computer yet. Run this once in a terminal, then try again:",
	failed: "Tailscale couldn't share LearnHarness. Check that HTTPS Certificates are on in the Tailscale admin console.",
};

/** Always dark on white, whatever the theme: phone cameras need the contrast. */
export function QRCode({ value }: { value: string }) {
	const { size, path } = useMemo(() => {
		const code = qrcode(0, "M");
		code.addData(value);
		code.make();
		const size = code.getModuleCount();
		let path = "";
		for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) if (code.isDark(row, column)) path += `M${column} ${row}h1v1h-1z`;
		return { size, path };
	}, [value]);
	return <svg role="img" aria-label="QR code that connects your phone" data-testid="phone-access-qr" viewBox={`-4 -4 ${size + 8} ${size + 8}`}
		shapeRendering="crispEdges" className="size-44 shrink-0 rounded-lg bg-white">
		<path d={path} fill="#000" />
	</svg>;
}

/** The section's content for one state; the caller owns the bridge. */
export function PhoneAccessView({ state, platform, error, onToggle, onRetry, onApprove, onInstall, onPair, onCancelPair, onUnpair }: {
	state: PhoneAccessState | null; platform?: string; error?: boolean;
	onToggle(enabled: boolean): void; onRetry(): void; onApprove(): void; onInstall(): void; onPair(): void; onCancelPair(): void; onUnpair(): void;
}) {
	// Only macOS keeps an app running once its last window closes.
	const running = platform === "darwin" ? "Works while this app is running, even with its window closed." : "Works while this app is open. Closing its window disconnects your phone.";
	return <SettingsSection title="Phone access" testid="settings-section-phone">
		<SettingsRow label="Use LearnHarness on your phone" hint={`${running} Keeps this computer awake while it's plugged in.`} dimmed={!state}>
			<Toggle label="Phone access" checked={state?.enabled ?? false} disabled={!state} onChange={onToggle} />
		</SettingsRow>
		{error && <p role="alert" className="text-xs text-destructive">Couldn&apos;t change phone access. Try again.</p>}
		<div role="status" data-testid="phone-access-status" data-status={state?.status ?? "loading"} className="flex flex-col gap-3 text-sm">
			{state?.status === "starting" && <p className="text-muted-foreground">Connecting to Tailscale…</p>}
			{state?.status === "approve" && <>
				<p>Tailscale needs you to allow sharing from this computer. You only do this once.</p>
				<Button type="button" size="sm" variant="outline" className="self-start" onClick={onApprove}>Open Tailscale to approve</Button>
			</>}
			{state?.status === "problem" && state.problem && <>
				<p>{PROBLEMS[state.problem]}</p>
				{state.problem === "permission" && <code className="select-all break-all font-ui text-xs text-muted-foreground">{OPERATOR_COMMAND}</code>}
				<div className="flex gap-2">
					{state.problem === "not-installed" && <Button type="button" size="sm" variant="outline" onClick={onInstall}>Get Tailscale</Button>}
					<Button type="button" size="sm" variant="outline" onClick={onRetry}>Try again</Button>
				</div>
			</>}
			{state?.status === "on" && state.url && (state.code
				? <div className="flex flex-wrap items-start gap-5">
					<QRCode value={`${state.url}/phone-pair#${state.code}`} />
					<div className="flex min-w-48 flex-1 flex-col gap-3">
						<p>Turn on Tailscale on your phone, signed in to the same account, then scan this code.</p>
						<p className="text-xs text-muted-foreground">Or open <code className="select-all break-all font-ui">{state.url}/phone-pair</code> on your phone and type <code className="select-all font-ui text-foreground">{state.code}</code></p>
						<p className="text-xs text-muted-foreground">It connects one phone and works for 10 minutes. Don&apos;t share it.</p>
						<Button type="button" size="sm" variant="outline" className="self-start" onClick={onCancelPair}>Cancel</Button>
					</div>
				</div>
				: <>
					<p>{state.phones === 0 ? "No phone is connected yet." : state.phones === 1 ? "1 phone is connected." : `${state.phones} phones are connected.`}</p>
					<div className="flex flex-wrap gap-2">
						<Button type="button" size="sm" variant="outline" onClick={onPair}>{state.phones ? "Connect another phone" : "Connect a phone"}</Button>
						{state.phones > 0 && <Button type="button" size="sm" variant="ghost" onClick={onUnpair}>{state.phones === 1 ? "Disconnect it" : "Disconnect all"}</Button>}
					</div>
				</>)}
		</div>
	</SettingsSection>;
}

export function PhoneAccessSection() {
	const [state, setState] = useState<PhoneAccessState | null>(null);
	const [error, setError] = useState(false);
	useEffect(() => {
		const bridge = window.lh?.phoneAccess;
		if (!bridge) return;
		let alive = true, pushed = false;
		const off = bridge.onChange((next) => { pushed = true; setState(next); });
		bridge.status().then((next) => { if (alive && !pushed) setState(next); }, () => { if (alive) setError(true); });
		return () => { alive = false; off(); };
	}, []);
	const act = (run: (bridge: PhoneAccessBridge) => Promise<PhoneAccessState>) => {
		const bridge = window.lh?.phoneAccess;
		if (!bridge) return;
		setError(false);
		// Progress arrives through onChange; this reply covers an unchanged state.
		run(bridge).then(setState, () => setError(true));
	};
	return <PhoneAccessView state={state} platform={window.lh?.platform} error={error}
		onToggle={(enabled) => act((bridge) => bridge.setEnabled(enabled))}
		onRetry={() => act((bridge) => bridge.retry())}
		onApprove={() => act((bridge) => bridge.openApproval())}
		onInstall={() => act((bridge) => bridge.openInstall())}
		onPair={() => act((bridge) => bridge.pair())}
		onCancelPair={() => act((bridge) => bridge.cancelPair())}
		onUnpair={() => act((bridge) => bridge.unpair())} />;
}
