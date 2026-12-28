// Server-only. Keycloak (OIDC authorization-code + PKCE) front door.
// Keycloak supplies a verified email and nothing else: role and scope are always
// re-read from app_users. Never log the client secret, a code, a verifier or a token.
//
// ---------------------------------------------------------------------------
// Known-good values, recorded because they are NOT guessable and a wrong one
// fails as a bare 400 "Invalid parameter: redirect_uri" with nothing in any log.
// Sanketika (Abhishek Gaddi) runs both Keycloak instances. The realm and the
// client id are IDENTICAL on both — only the host differs, which is exactly how
// a wrong KEYCLOAK_URL survives review.
//
//   Purple Dots / ALIMCO, DEPwD production:
//     KEYCLOAK_URL       https://auth-purpledots.depwd.gov.in/auth
//     KEYCLOAK_REALM     bluedots
//     KEYCLOAK_CLIENT_ID campaign-manager
//     aggregator API     https://aggregators-purpledots.depwd.gov.in/
//
//   Blue Dots, UAT:
//     KEYCLOAK_URL       https://auth-bluedots.bluedotseconomy.org
//     KEYCLOAK_REALM     bluedots
//     KEYCLOAK_CLIENT_ID campaign-manager
//
// Every callback is matched as an exact pre-registered string, so each host the
// app is served from needs its own `<origin>/api/auth/callback` registered by
// Sanketika first. Verified good on 2026-12-24 for:
//     https://purpledashboard.bluedotseconomy.org/api/auth/callback
//     https://purple-dots-dashboard.vercel.app/api/auth/callback
// Check a host with the discovery document before blaming the app:
//     curl -s <KEYCLOAK_URL>/realms/<realm>/.well-known/openid-configuration
// ---------------------------------------------------------------------------

type Env = Record<string, string | undefined>;
const KEYS = ["KEYCLOAK_URL", "KEYCLOAK_REALM", "KEYCLOAK_CLIENT_ID", "KEYCLOAK_CLIENT_SECRET"] as const;

export const HANDSHAKE_SESSION_NAME = "purple_oidc_handshake";
export const HANDSHAKE_MAX_AGE = 600;
export const CALLBACK_PATH = "/api/auth/callback";
export type Handshake = { verifier: string; state: string; nonce: string };

function read(env: Env, key: (typeof KEYS)[number]): string {
  return (env[key] ?? "").trim();
}

/** Configured only when all four variables are present and non-blank. */
export function keycloakConfigured(env: Env = process.env): boolean {
  return KEYS.every((k) => read(env, k) !== "");
}

/**
 * The names of the KEYCLOAK_* variables that are missing or blank. Names only —
 * never a value. A blank KEYCLOAK_CLIENT_SECRET once took sign-in down and the
 * only symptom was the generic "not configured yet" page, so the server log has
 * to say which one is empty.
 */
export function missingKeycloakKeys(env: Env = process.env): string[] {
  return KEYS.filter((k) => read(env, k) === "");
}

function realmBase(env: Env): string {
  return `${read(env, "KEYCLOAK_URL").replace(/\/+$/, "")}/realms/${encodeURIComponent(read(env, "KEYCLOAK_REALM"))}/protocol/openid-connect`;
}

function base64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(bytes = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomToken(32);
  return { verifier, challenge: await pkceChallenge(verifier) };
}

export const randomState = () => randomToken(24);
export const randomNonce = () => randomToken(24);

export function redirectUri(origin: string): string {
  return `${origin.replace(/\/+$/, "")}${CALLBACK_PATH}`;
}

export function authorizeUrl(a: { origin: string; state: string; challenge: string; nonce: string }, env: Env = process.env): string {
  const url = new URL(`${realmBase(env)}/auth`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: read(env, "KEYCLOAK_CLIENT_ID"),
    redirect_uri: redirectUri(a.origin),
    scope: "openid email",
    state: a.state,
    nonce: a.nonce,
    code_challenge: a.challenge,
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

/** Exchanges the code and returns only the id_token; access and refresh tokens are discarded here. */
export async function exchangeCode(a: { origin: string; code: string; verifier: string }, env: Env = process.env): Promise<string | null> {
  try {
    const res = await fetch(`${realmBase(env)}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      // Client authentication goes in the body, matching the aggregator's Postman collection.
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: read(env, "KEYCLOAK_CLIENT_ID"),
        client_secret: read(env, "KEYCLOAK_CLIENT_SECRET"),
        code: a.code,
        redirect_uri: redirectUri(a.origin),
        code_verifier: a.verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error("[keycloak] token exchange refused", { status: res.status });
      return null;
    }
    const json = (await res.json()) as Record<string, unknown>;
    const idToken = json["id_token"];
    return typeof idToken === "string" && idToken ? idToken : null;
  } catch (e) {
    console.error("[keycloak] token exchange failed", { name: e instanceof Error ? e.name : "unknown" });
    return null;
  }
}

/**
 * Reads the email claim from an id_token received directly from the token endpoint.
 * Returns null when the token is malformed, the nonce does not match, the email is
 * missing, or Keycloak says the address is explicitly unverified.
 */
export function emailFromIdToken(idToken: string, expectedNonce: string): string | null {
  try {
    const part = idToken.split(".")[1];
    if (!part || idToken.split(".").length !== 3) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) as Record<string, unknown>;
    if (!expectedNonce || claims["nonce"] !== expectedNonce) return null;
    if (claims["email_verified"] === false) return null;
    const email = claims["email"];
    if (typeof email !== "string") return null;
    const clean = email.trim().toLowerCase();
    return clean.includes("@") ? clean : null;
  } catch {
    return null;
  }
}

/** Sealed handshake session config; cookie options mirror campaignSession. */
export function handshakeSessionConfig(password: string | undefined, requestUrl: string) {
  if (!password || password.length < 32) throw new Error("Session configuration is unavailable.");
  return {
    name: HANDSHAKE_SESSION_NAME,
    password,
    maxAge: HANDSHAKE_MAX_AGE,
    cookie: new URL(requestUrl).protocol === "https:"
      ? { httpOnly: true, sameSite: "none" as const, secure: true, partitioned: true, path: "/" }
      : { httpOnly: true, sameSite: "lax" as const, secure: false, path: "/" },
  };
}
