import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PhoneAccessView, type PhoneAccessState } from "../components/settings/phone-access-section.tsx";

const noop = () => {};
const render = (state: PhoneAccessState | null, platform = "darwin") => renderToStaticMarkup(<PhoneAccessView state={state} platform={platform} onToggle={noop} onRetry={noop} onApprove={noop} onInstall={noop} onPair={noop} onCancelPair={noop} onUnpair={noop} />);
const state = (over: Partial<PhoneAccessState>): PhoneAccessState => ({ enabled: true, status: "on", problem: null, url: null, phones: 0, code: null, ...over });

test("Phone access shows a code only while a phone is being connected", () => {
	const url = "https://mac.tail1.ts.net";
	const pairing = render(state({ url, code: "ABCD-2345" }));
	assert.match(pairing, /phone-access-qr/);
	assert.match(pairing, /mac\.tail1\.ts\.net\/phone-pair.*ABCD-2345/s);
	const none = render(state({ url }));
	assert.match(none, /No phone is connected yet.*Connect a phone/s);
	assert.doesNotMatch(none, /phone-access-qr|Disconnect it/);
	assert.match(render(state({ url, phones: 2 })), /2 phones are connected.*Connect another phone.*Disconnect all/s);
	assert.doesNotMatch(render(state({ status: "off", enabled: false, code: "ABCD-2345" })), /phone-access-qr|Connect a phone/);
	assert.doesNotMatch(render(null), /phone-access-qr/);
});

test("Phone access says what is missing and offers the next step", () => {
	assert.match(render(state({ status: "problem", problem: "not-installed" })), /isn&#x27;t installed.*Get Tailscale.*Try again/s);
	const signedOut = render(state({ status: "problem", problem: "signed-out" }));
	assert.match(signedOut, /signed out.*Try again/s);
	assert.doesNotMatch(signedOut, /Get Tailscale/);
	assert.match(render(state({ status: "problem", problem: "permission" }), "linux"), /sudo tailscale set --operator=\$USER.*Try again/s);
	assert.match(render(state({ status: "approve" })), /Open Tailscale to approve/);
});

test("Phone access promises a closed window only where the app keeps running", () => {
	assert.match(render(state({}), "darwin"), /even with its window closed/);
	for (const platform of ["linux", "win32"]) assert.match(render(state({}), platform), /Closing its window disconnects your phone/);
});
