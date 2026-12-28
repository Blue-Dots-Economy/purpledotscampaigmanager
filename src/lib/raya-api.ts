/**
 * Raya host. `https://v1.getraya.app/api` is the base URL Raya documents for the public API;
 * `https://api.getraya.app/api` also answers but is not the documented one. Tested on 2026-12-28
 * with RAYA_API_KEY_ALIMCO: BOTH hosts returned 200 with an empty agent list, so an empty list is
 * NOT a host problem — do not go chasing the URL again.
 *
 * What an empty list does mean (Raya's own API docs): a key missing the "Read agents"
 * (agents:read) access level gets a 403, not an empty list, and an invalid or revoked key gets a
 * 401. A 200 with zero agents therefore means the key is valid and scoped to read agents, but
 * belongs to a TEAM that has none — i.e. the key was made in the wrong team. Note also that MCP
 * keys (prefix `raya_mcp_`) only work against the MCP server, never the public API.
 */
export const RAYA_DEFAULT_BASE_URL = "https://v1.getraya.app/api";
const BASE_URL = (process.env.RAYA_BASE_URL?.trim().replace(/\/+$/, "") || RAYA_DEFAULT_BASE_URL);
export const rayaBaseUrl = () => BASE_URL;

/**
 * The Raya API key, newest name first: RAYA_API_KEY_2 wins when both are set.
 *
 * What the key selects is the TEAM, not the host. Aryan belongs to two Raya teams and the bots
 * live in the ALIMCO one; a key made in the other team returns a clean 200 with an EMPTY agent
 * list, never an error, which is what made this expensive to find on 28 Dec 2026. A missing
 * scope gives 403 and a revoked key gives 401, so an empty list always means the wrong team.
 *
 * The earlier RAYA_API_KEY_ALIMCO / _ALIMCO_2 names are deliberately NOT listed. They were
 * removed from Vercel on 28 Dec and one of them held a wrong-team key; leaving them as
 * fallbacks would let a stale local .env silently reproduce the empty list.
 */
export const RAYA_KEY_NAMES = ["RAYA_API_KEY_2", "RAYA_API_KEY"] as const;

export function rayaApiKey(env: Record<string, string | undefined> = process.env): string | undefined {
  for (const name of RAYA_KEY_NAMES) {
    const value = env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

export class RayaApiError extends Error {
  status: number;
  body: unknown;

  constructor(status: number, body: unknown, message: string) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const AGENT_PAGE_CAP = 50;
export const AGENT_COUNT_CAP = 2_000;
export interface RayaAgentOption { id: string; name: string }

export async function fetchAllRayaAgents(
  request: (path: string) => Promise<unknown>,
  pageSize = 100,
): Promise<RayaAgentOption[]> {
  const limit = Math.min(100, Math.max(1, Math.floor(pageSize) || 100));
  const agents = new Map<string, RayaAgentOption>();
  let offset = 0;
  for (let page = 0; page < AGENT_PAGE_CAP && offset < AGENT_COUNT_CAP; page += 1) {
    const requestedLimit = Math.min(limit, AGENT_COUNT_CAP - offset);
    const raw = await request(`/agent?offset=${offset}&limit=${requestedLimit}`);
    if (!raw || typeof raw !== "object" || !Array.isArray((raw as Record<string, unknown>).agents)) {
      throw new Error("Raya returned an invalid agent list");
    }
    const response = raw as { agents: Record<string, unknown>[]; total?: unknown; offset?: unknown; limit?: unknown };
    for (const agent of response.agents) {
      const id = String(agent.id ?? agent.agent_id ?? agent._id ?? "").trim();
      if (!id) continue;
      const name = String(agent.name ?? agent.agent_name ?? agent.title ?? id).trim() || id;
      if (agents.size < AGENT_COUNT_CAP) agents.set(id, { id, name });
    }
    const total = Number(response.total);
    const responseOffset = Number(response.offset ?? offset);
    const responseLimit = Number(response.limit ?? response.agents.length);
    if (total === 0 && response.agents.length === 0 && responseOffset === offset) return [];
    if (!Number.isFinite(total) || total < 0 || responseOffset !== offset || !Number.isFinite(responseLimit) || responseLimit <= 0) {
      throw new Error("Raya returned invalid agent pagination");
    }
    const nextOffset = offset + Math.min(responseLimit, requestedLimit);
    if (nextOffset >= total) return [...agents.values()];
    if (!response.agents.length) throw new Error("Raya agent pagination ended before its total");
    offset = nextOffset;
  }
  console.warn("[raya] Agent enumeration capped", { pages: AGENT_PAGE_CAP, maxAgents: AGENT_COUNT_CAP, returned: agents.size });
  return [...agents.values()];
}

function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return null;
}

function parseBody(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

function errorMessage(status: number, parsed: unknown): string {
  if (status === 401) return `Raya rejected the API key (401). Check ${RAYA_KEY_NAMES.join(" or ")}.`;
  if (status === 429) return "Raya rate limit hit (429). Retried several times but Raya is still throttling requests.";
  if (parsed && typeof parsed === "object") {
    const p = parsed as Record<string, any>;
    const m =
      (typeof p.message === "string" && p.message) ||
      (typeof p.error === "string" && p.error) ||
      (typeof p.detail === "string" && p.detail) ||
      null;
    if (m) return `Raya API ${status}: ${m}`;
    try {
      return `Raya API ${status}: ${JSON.stringify(parsed).slice(0, 600)}`;
    } catch {
      /* ignore */
    }
  }
  if (typeof parsed === "string" && parsed.trim()) return `Raya API ${status}: ${parsed.slice(0, 600)}`;
  return `Raya API ${status}`;
}

export async function rayaFetch(
  path: string,
  init: RequestInit & { json?: unknown } = {},
  options: { maxAttempts?: number; baseDelayMs?: number } = {},
): Promise<unknown> {
  const apiKey = rayaApiKey();
  if (!apiKey) {
    throw new Error(`Set ${RAYA_KEY_NAMES[0]} in Project Settings → Secrets, then try again.`);
  }

  const headers: Record<string, string> = {
    "X-API-Key": apiKey,
    Accept: "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  let body = init.body;
  if (init.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.json);
  }

  const maxAttempts = options.maxAttempts ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 2_000;
  let res!: Response;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    res = await fetch(`${BASE_URL}${path}`, { ...init, headers, body });
    if (res.status !== 429 || attempt === maxAttempts - 1) break;

    const waitMs = retryAfterMs(res.headers.get("retry-after"))
      ?? Math.min(12_000, baseDelayMs * 2 ** attempt) + Math.floor(Math.random() * 250);
    console.warn(`[raya] 429 on ${path}, retrying in ${waitMs}ms (attempt ${attempt + 1}/${maxAttempts})`);
    await delay(waitMs);
  }

  const parsed = parseBody(await res.text());
  if (!res.ok) {
    console.error("[raya] non-OK response", { path, status: res.status, body: parsed });
    throw new RayaApiError(res.status, parsed, errorMessage(res.status, parsed));
  }

  return parsed;
}