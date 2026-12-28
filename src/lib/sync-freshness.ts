/**
 * How fresh is the data on screen, and should we say so in red?
 *
 * Split out of TopBar so the thresholds can be tested. The bug this replaces was
 * invisible precisely because the rule lived inline in JSX: the chip read
 * "Sync problem · 83d ago" for 83 days while the pipeline delivered on time twice
 * a day, because the timestamp it compared against was written by the Google Sheets
 * sync, which stopped running at the pipeline cutover on 6 Oct 2026. No button
 * could clear it. A freshness rule must name the writer it is watching.
 */

export type SyncSource = "pipeline" | "sheet";

export interface FreshnessThresholds {
  /** Older than this and the chip warns (amber). */
  staleMs: number;
  /** Older than this and the chip calls it a problem (red). */
  problemMs: number;
}

const HOUR = 60 * 60_000;

/**
 * One set of numbers cannot serve both writers, because they run at different rates.
 *
 * pipeline: the upstream loader delivers twice a day, ~07:05 and ~19:06 UTC. Every
 * gap in the 30 days to 28 Dec 2026 fell between 11.9h and 12.0h, with no exceptions,
 * so a normal maximum age is just under 12h. Amber at 13h means one load is over an
 * hour late — early warning without false alarms. Red at 26h means two consecutive
 * loads were missed and the dashboard is a full day blind.
 *
 * sheet: the hourly on-demand Sheets sync. Unchanged from the original TopBar values,
 * so nothing moves for a program still on that source.
 */
export const FRESHNESS_THRESHOLDS: Readonly<Record<SyncSource, FreshnessThresholds>> = {
  pipeline: { staleMs: 13 * HOUR, problemMs: 26 * HOUR },
  sheet: { staleMs: 1 * HOUR, problemMs: 48 * HOUR },
};

/** What the chip should say and how loudly. */
export type FreshnessLevel = "fresh" | "stale" | "problem" | "unknown";

export interface FreshnessInput {
  /** ISO timestamp of the last delivery, or null when it could not be read. */
  lastSyncedAt: string | null | undefined;
  syncSource: SyncSource;
  /** program_sync_state.last_error. Only ever set on the sheet source. */
  lastError?: string | null;
  /** Injectable for tests. */
  now?: number;
}

export interface Freshness {
  level: FreshnessLevel;
  ageMs: number | null;
  /** Chip text. */
  label: string;
  /** Tooltip text — always explains the level, never empty. */
  reason: string;
}

/** "3m ago", "12h ago", "83d ago". */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const s = Math.floor((now - new Date(iso).getTime()) / 1000);
  if (s < 0) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const SOURCE_NOUN: Record<SyncSource, string> = {
  pipeline: "The upstream pipeline delivers twice a day.",
  sheet: "The Google Sheets sync runs hourly.",
};

export function freshness({ lastSyncedAt, syncSource, lastError, now = Date.now() }: FreshnessInput): Freshness {
  const err = lastError?.trim() || "";
  const parsed = lastSyncedAt ? new Date(lastSyncedAt).getTime() : NaN;
  const ageMs = Number.isFinite(parsed) ? now - parsed : null;

  // A recorded error is a problem whatever the clock says — but only the sheet
  // source can produce one. On the pipeline source the caller passes null, because
  // that column froze at the cutover and nothing can clear it.
  if (err) {
    return {
      level: "problem",
      ageMs,
      label: ageMs !== null ? `Sync problem · ${timeAgo(lastSyncedAt!, now)}` : "Sync problem",
      reason: `Last sync error: ${err}`,
    };
  }

  // No readable timestamp is not evidence of a problem — it is evidence we could not
  // tell. Say that plainly rather than raising a false alarm or claiming "never".
  if (ageMs === null) {
    return {
      level: "unknown",
      ageMs: null,
      label: "Last update unknown",
      reason: "Could not read when data last arrived. The figures on screen may still be current.",
    };
  }

  const ago = timeAgo(lastSyncedAt!, now);
  const { staleMs, problemMs } = FRESHNESS_THRESHOLDS[syncSource];

  if (ageMs > problemMs) {
    return {
      level: "problem",
      ageMs,
      label: `No new data · ${ago}`,
      reason: `Last delivery was ${ago}. ${SOURCE_NOUN[syncSource]} Nothing has arrived since, so these figures are out of date.`,
    };
  }
  if (ageMs > staleMs) {
    return {
      level: "stale",
      ageMs,
      label: `Updated ${ago}`,
      reason: `Last delivery was ${ago}, later than expected. ${SOURCE_NOUN[syncSource]}`,
    };
  }
  return {
    level: "fresh",
    ageMs,
    label: `Updated ${ago}`,
    reason: `Last delivery was ${ago}. ${SOURCE_NOUN[syncSource]}`,
  };
}
