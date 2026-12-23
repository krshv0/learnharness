import assert from "node:assert/strict";
import { test } from "node:test";
import { firstRows } from "../components/mobile/recent-first.ts";
import { statementPreview } from "../components/practice-dock.tsx";

const row = (chars: number) => ({ message: { parts: [{ text: "x".repeat(chars) }, {}] } });

test("a lesson's first view takes enough of the newest rows to fill it", () => {
	assert.equal(firstRows([]), 0);
	assert.equal(firstRows([row(10), row(10)]), 2, "short lessons show whole");
	assert.equal(firstRows([row(9000), row(9000), row(9000), row(9000), row(9000)]), 3);
	assert.equal(firstRows([row(9000), ...Array.from({ length: 50 }, () => row(400))]), 10, "short rows need more of them");
});

test("the collapsed problem bar shows plain words", () => {
	assert.equal(statementPreview("## Connection pool leak\n\nA service borrows `conn`"), "Connection pool leak");
	assert.equal(statementPreview("Fix **both** bugs in `borrow`.\n\n```py\nx = 1\n```\nThen explain."), "Fix both bugs in borrow. Then explain.");
	assert.equal(statementPreview(42 as unknown as string), "42");
	assert.equal(statementPreview("Find $a_1 * b$"), "Find $a_1 * b$");
});
