import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.LH_DATA_DIR = mkdtempSync(path.join(tmpdir(), "lh-manifest-"));
const { stores } = await import("../src/server/index.ts");
const { GET } = await import("../app/manifest.webmanifest/route.ts");

test("the installed phone app's system bars take the current theme's background", async () => {
	const colors = async () => { const { theme_color, background_color } = await GET().json(); return [theme_color, background_color]; };
	assert.deepEqual(await colors(), ["#141414", "#141414"]);
	stores.settingsStore.writeSettings({ version: 1, appearance: { theme: "catppuccin-mocha" } } as never);
	assert.deepEqual(await colors(), ["#1e1e2e", "#1e1e2e"]);
});
