"use strict";

/**
 * PHONE PAIRING — which phones may use phone access (phone-access.cjs).
 *
 * The gate listens on this computer, so any program here, including another
 * user account's, can call it and claim to be Tailscale. A paired phone
 * therefore also sends a secret of its own:
 *   - the app shows a one-time code (QR or typed), good for ten minutes, one
 *     phone and a few wrong guesses;
 *   - the phone trades it for a random token in an HttpOnly cookie;
 *   - this computer keeps only the token's hash.
 */
const { createHash, randomBytes, randomInt, timingSafeEqual } = require("node:crypto");

const PAIR_PATH = "/phone-pair";
const COOKIE = "__Host-lh-phone";
/** The longest browsers allow; renewed whenever the phone app opens. */
const COOKIE_SECONDS = 400 * 24 * 60 * 60;
const CODE_MS = 10 * 60_000;
const MAX_GUESSES = 10;
const MAX_PHONES = 20;
/** Without characters that are easily confused when typed. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

const hash = (value) => createHash("sha256").update(value).digest();
const plainCode = (value) => String(value).toUpperCase().replace(/[^0-9A-Z]/g, "");

/** This phone's token in a Cookie header, if any. Pure. */
function tokenIn(cookies) {
	for (const part of String(cookies ?? "").split(";")) {
		const [name, value] = part.trim().split("=");
		if (name === COOKIE && value) return value;
	}
}

/** The Cookie header without the phone's token: the app doesn't need it. Pure. */
function withoutToken(cookies) {
	return String(cookies).split(";").map((part) => part.trim()).filter((part) => part && !part.startsWith(`${COOKIE}=`)).join("; ");
}

const tokenCookie = (token) => `${COOKIE}=${token}; Path=/; Max-Age=${COOKIE_SECONDS}; Secure; HttpOnly; SameSite=Lax`;

/** `load`/`save` keep the list of token hashes (hex). */
function createPairing({ load, save, onChange = () => {}, now = Date.now }) {
	let phones = load().map((value) => Buffer.from(value, "hex")).filter((value) => value.length === 32);
	let current = null;
	const keep = (next) => { save(next.map((value) => value.toString("hex"))); phones = next; };
	const live = () => current !== null && now() < current.expiresAt;
	function cancel() {
		if (!current) return;
		clearTimeout(current.timer);
		current = null;
		onChange();
	}
	return {
		code: () => live() ? current.code : null,
		phones: () => phones.length,
		cancel,
		/** A new code; an earlier one stops working. */
		begin() {
			clearTimeout(current?.timer);
			const letters = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
			const timer = setTimeout(cancel, CODE_MS);
			timer.unref?.();
			current = { code: `${letters.slice(0, 4)}-${letters.slice(4)}`, expiresAt: now() + CODE_MS, guesses: 0, timer };
			onChange();
		},
		/** The new phone's token, or undefined for a wrong or expired code. */
		redeem(value) {
			if (!live()) return;
			if (!timingSafeEqual(hash(plainCode(value)), hash(plainCode(current.code)))) {
				if (++current.guesses >= MAX_GUESSES) cancel();
				return;
			}
			const token = randomBytes(32).toString("base64url");
			keep([...phones, hash(token)].slice(-MAX_PHONES));
			cancel();
			return token;
		},
		accepts(cookies) {
			const token = tokenIn(cookies);
			if (!token) return false;
			const candidate = hash(token);
			return phones.some((known) => timingSafeEqual(known, candidate));
		},
		/** Every phone has to pair again. */
		clear() { keep([]); cancel(); onChange(); },
	};
}

const SCRIPT = `
const form = document.querySelector("form"), input = document.querySelector("input"), button = document.querySelector("button"), message = document.querySelector("[role=status]");
async function connect() {
	button.disabled = true; message.textContent = "Connecting…";
	try {
		const reply = await fetch("${PAIR_PATH}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: input.value }) });
		if (reply.ok) { location.replace("/m"); return; }
		message.textContent = "That code is wrong or has expired. Get a new one on your computer.";
	} catch { message.textContent = "Can’t reach your computer. Check that LearnHarness is open and Tailscale is on."; }
	button.disabled = false;
}
form.addEventListener("submit", (event) => { event.preventDefault(); connect(); });
const scanned = location.hash.slice(1);
if (scanned) { history.replaceState(null, "", location.pathname); input.value = scanned; connect(); }
`;

/** Self-contained, because an unpaired phone may load nothing else. The code
 * travels after "#", which browsers never send in the page request. */
const PAIR_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Connect this phone</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; font: 16px/1.5 system-ui, sans-serif; background: light-dark(#faf9f6, #141414); color: light-dark(#1d1d1b, #ececec); }
main { box-sizing: border-box; width: 100%; max-width: 24rem; padding: 1.5rem; }
h1 { margin: 0 0 .5rem; font-size: 1.5rem; }
label { display: block; margin: 1.25rem 0 .375rem; }
input, button { box-sizing: border-box; width: 100%; min-height: 3rem; border-radius: .75rem; font: inherit; }
input { padding: 0 1rem; border: 1px solid #888; background: transparent; color: inherit; text-transform: uppercase; letter-spacing: .1em; }
button { margin-top: .75rem; border: 0; background: light-dark(#1d1d1b, #ececec); color: light-dark(#fff, #141414); font-weight: 600; }
button:disabled { opacity: .6; }
</style></head><body><main>
<h1>Connect this phone</h1>
<p>On your computer, open LearnHarness, go to <b>Settings → Phone access</b> and choose <b>Connect a phone</b>. Scan the code shown there, or type it here.</p>
<form><label for="code">Code</label><input id="code" autocomplete="off" autocapitalize="characters" spellcheck="false" required maxlength="12"><button>Connect</button></form>
<p role="status"></p>
</main><script>${SCRIPT}</script></body></html>`;

const PAIR_PAGE_HEADERS = {
	"content-type": "text/html; charset=utf-8",
	"cache-control": "no-store",
	"referrer-policy": "no-referrer",
	"content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${createHash("sha256").update(SCRIPT).digest("base64")}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
};

module.exports = { COOKIE, PAIR_PAGE, PAIR_PAGE_HEADERS, PAIR_PATH, createPairing, tokenCookie, tokenIn, withoutToken };
