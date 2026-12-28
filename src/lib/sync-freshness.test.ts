import { test } from "node:test";
import { strictEqual, ok } from "node:assert";
import { freshness, timeAgo, FRESHNESS_THRESHOLDS } from "./sync-freshness";

const NOW = Date.parse("2026-12-28T08:50:00.000Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();

test("timeAgo counts in the largest unit that fits", () => {
  strictEqual(timeAgo(new Date(NOW - 30_000).toISOString(), NOW), "30s ago");
  strictEqual(timeAgo(new Date(NOW - 5 * 60_000).toISOString(), NOW), "5m ago");
  strictEqual(timeAgo(hoursAgo(12), NOW), "12h ago");
  strictEqual(timeAgo(hoursAgo(83 * 24), NOW), "83d ago");
  // Clock skew between the browser and the database must not print "-1s ago".
  strictEqual(timeAgo(new Date(NOW + 4000).toISOString(), NOW), "just now");
});

test("THE REGRESSION: a healthy pipeline at its normal 12h cadence is not a problem", () => {
  // This is the exact state that read "Sync problem · 83d ago" for 83 days. The
  // pipeline had delivered 1h41m earlier; the chip was comparing against a sheet
  // sync that stopped on 6 Oct 2026.
  const f = freshness({ lastSyncedAt: hoursAgo(1.7), syncSource: "pipeline", lastError: null, now: NOW });
  strictEqual(f.level, "fresh");
  strictEqual(f.label, "Updated 1h ago");
});

test("a pipeline just short of its next delivery is still fresh", () => {
  // Normal maximum age: gaps measured at 11.9-12.0h, so 12.9h must not warn.
  strictEqual(freshness({ lastSyncedAt: hoursAgo(11.9), syncSource: "pipeline", now: NOW }).level, "fresh");
  strictEqual(freshness({ lastSyncedAt: hoursAgo(12.9), syncSource: "pipeline", now: NOW }).level, "fresh");
});

test("one late pipeline load warns, two missed loads are a problem", () => {
  strictEqual(freshness({ lastSyncedAt: hoursAgo(14), syncSource: "pipeline", now: NOW }).level, "stale");
  strictEqual(freshness({ lastSyncedAt: hoursAgo(25), syncSource: "pipeline", now: NOW }).level, "stale");
  strictEqual(freshness({ lastSyncedAt: hoursAgo(27), syncSource: "pipeline", now: NOW }).level, "problem");
  const dead = freshness({ lastSyncedAt: hoursAgo(83 * 24), syncSource: "pipeline", now: NOW });
  strictEqual(dead.level, "problem");
  // A genuinely dead pipeline must still say so loudly — the fix must not mute the alarm.
  strictEqual(dead.label, "No new data · 83d ago");
});

test("the sheet source keeps its original thresholds", () => {
  strictEqual(FRESHNESS_THRESHOLDS.sheet.staleMs, 3600_000);
  strictEqual(FRESHNESS_THRESHOLDS.sheet.problemMs, 48 * 3600_000);
  strictEqual(freshness({ lastSyncedAt: hoursAgo(0.5), syncSource: "sheet", now: NOW }).level, "fresh");
  strictEqual(freshness({ lastSyncedAt: hoursAgo(2), syncSource: "sheet", now: NOW }).level, "stale");
  strictEqual(freshness({ lastSyncedAt: hoursAgo(49), syncSource: "sheet", now: NOW }).level, "problem");
});

test("a recorded sync error beats a fresh clock", () => {
  const f = freshness({
    lastSyncedAt: hoursAgo(0.1),
    syncSource: "sheet",
    lastError: "GOOGLE_SERVICE_ACCOUNT_JSON is not set.",
    now: NOW,
  });
  strictEqual(f.level, "problem");
  ok(f.reason.includes("GOOGLE_SERVICE_ACCOUNT_JSON"));
});

test("an unreadable timestamp says so instead of raising a false alarm", () => {
  for (const bad of [null, undefined, "", "not-a-date"]) {
    const f = freshness({ lastSyncedAt: bad, syncSource: "pipeline", now: NOW });
    strictEqual(f.level, "unknown");
    strictEqual(f.label, "Last update unknown");
    strictEqual(f.ageMs, null);
  }
});

test("every level explains itself in the tooltip", () => {
  const cases = [hoursAgo(1), hoursAgo(14), hoursAgo(40)];
  for (const at of cases) {
    const f = freshness({ lastSyncedAt: at, syncSource: "pipeline", now: NOW });
    ok(f.reason.length > 0, `empty reason for ${at}`);
    ok(f.label.length > 0, `empty label for ${at}`);
  }
});
