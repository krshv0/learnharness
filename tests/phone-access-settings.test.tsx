import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PhoneAccessView, type PhoneAccessState } from "../components/settings/phone-access-section.tsx";

const noop = () => {};
const render = (state: PhoneAccessState | null) => renderToStaticMarkup(<PhoneAccessView state={state} onToggle={noop} onRetry={noop} onApprove={noop} onInstall={noop} onCopy={noop} />);
const state = (over: Partial<PhoneAccessState>): PhoneAccessState => ({ enabled: true, status: "on", problem: null, url: null, ...over });

test("Phone access shows the link and its code only when connected", () => {
	const on = render(state({ url: "https://mac.tail1.ts.net/m" }));
	assert.match(on, /phone-access-qr/);
	assert.match(on, /https:\/\/mac\.tail1\.ts\.net\/m/);
	assert.doesNotMatch(render(state({ status: "off", enabled: false })), /phone-access-qr|Copy link/);
	assert.doesNotMatch(render(null), /phone-access-qr/);
});

test("Phone access says what is missing and offers the next step", () => {
	assert.match(render(state({ status: "problem", problem: "not-installed" })), /isn&#x27;t installed.*Get Tailscale.*Try again/s);
	const signedOut = render(state({ status: "problem", problem: "signed-out" }));
	assert.match(signedOut, /signed out.*Try again/s);
	assert.doesNotMatch(signedOut, /Get Tailscale/);
	assert.match(render(state({ status: "approve" })), /Open Tailscale to approve/);
});
