import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { authorizeUrl, emailFromIdToken, handshakeSessionConfig, keycloakConfigured, pkceChallenge, pkcePair, randomNonce, randomState } from "./keycloak.server";

const env = { KEYCLOAK_URL: "https://kc.example.org/", KEYCLOAK_REALM: "aggregator", KEYCLOAK_CLIENT_ID: "purple-dots", KEYCLOAK_CLIENT_SECRET: "s3cret" };
const token = (claims: unknown) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

describe("keycloakConfigured", () => {
  it("is true only when all four variables are present", () => {
    expect(keycloakConfigured(env)).toBe(true);
    expect(keycloakConfigured({})).toBe(false);
  });
  it("is false when any one variable is missing or blank", () => {
    for (const key of Object.keys(env) as (keyof typeof env)[]) {
      const { [key]: _omit, ...missing } = env;
      expect(keycloakConfigured(missing)).toBe(false);
      expect(keycloakConfigured({ ...env, [key]: "" })).toBe(false);
      expect(keycloakConfigured({ ...env, [key]: "   " })).toBe(false);
    }
  });
});

describe("PKCE", () => {
  it("derives the S256 challenge as base64url(SHA-256(verifier))", async () => {
    // RFC 7636 appendix B vector.
    expect(await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    const { verifier, challenge } = await pkcePair();
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
  });
  it("generates fresh random values each time", async () => {
    expect((await pkcePair()).verifier).not.toBe((await pkcePair()).verifier);
    expect(randomState()).not.toBe(randomState());
    expect(randomNonce()).not.toBe(randomNonce());
  });
});

describe("authorizeUrl", () => {
  it("includes every required parameter and builds redirect_uri from the given origin", () => {
    const url = new URL(authorizeUrl({ origin: "https://preview.example.app", state: "st", challenge: "ch", nonce: "no" }, env));
    expect(url.origin + url.pathname).toBe("https://kc.example.org/realms/aggregator/protocol/openid-connect/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code", client_id: "purple-dots", redirect_uri: "https://preview.example.app/api/auth/callback",
      scope: "openid email", state: "st", nonce: "no", code_challenge: "ch", code_challenge_method: "S256",
    });
    expect(url.toString()).not.toContain("s3cret");
    const local = new URL(authorizeUrl({ origin: "http://localhost:8080", state: "st", challenge: "ch", nonce: "no" }, env));
    expect(local.searchParams.get("redirect_uri")).toBe("http://localhost:8080/api/auth/callback");
  });
});

describe("emailFromIdToken", () => {
  it("returns the email for a well-formed payload with the matching nonce", () => {
    expect(emailFromIdToken(token({ email: " Asha@Example.org ", nonce: "n1" }), "n1")).toBe("asha@example.org");
    expect(emailFromIdToken(token({ email: "a@b.org", nonce: "n1", email_verified: true }), "n1")).toBe("a@b.org");
  });
  it("returns null for a malformed token, a wrong nonce, a missing or unverified email", () => {
    expect(emailFromIdToken("not-a-jwt", "n1")).toBeNull();
    expect(emailFromIdToken("a.%%%.c", "n1")).toBeNull();
    expect(emailFromIdToken(`h.${Buffer.from("not json").toString("base64url")}.s`, "n1")).toBeNull();
    expect(emailFromIdToken(token({ email: "a@b.org", nonce: "other" }), "n1")).toBeNull();
    expect(emailFromIdToken(token({ email: "a@b.org" }), "n1")).toBeNull();
    expect(emailFromIdToken(token({ email: "a@b.org", nonce: "" }), "")).toBeNull();
    expect(emailFromIdToken(token({ nonce: "n1" }), "n1")).toBeNull();
    expect(emailFromIdToken(token({ email: 42, nonce: "n1" }), "n1")).toBeNull();
    expect(emailFromIdToken(token({ email: "a@b.org", nonce: "n1", email_verified: false }), "n1")).toBeNull();
  });
});

describe("handshakeSessionConfig", () => {
  it("is short-lived and mirrors the campaign session cookie options", () => {
    const https = handshakeSessionConfig("x".repeat(32), "https://app.example/api/auth/start");
    expect(https).toMatchObject({ name: "purple_oidc_handshake", maxAge: 600, cookie: { httpOnly: true, sameSite: "none", secure: true, partitioned: true, path: "/" } });
    expect(handshakeSessionConfig("x".repeat(32), "http://localhost:8080/x").cookie).toEqual({ httpOnly: true, sameSite: "lax", secure: false, path: "/" });
    expect(() => handshakeSessionConfig("short", "https://app.example/")).toThrow();
  });
});
import { describe, expect, it } from "bun:test";
import { keycloakConfigured, missingKeycloakKeys } from "./keycloak.server";

const full = {
  KEYCLOAK_URL: "https://auth-purpledots.depwd.gov.in/auth",
  KEYCLOAK_REALM: "bluedots",
  KEYCLOAK_CLIENT_ID: "campaign-manager",
  KEYCLOAK_CLIENT_SECRET: "x",
};

describe("missingKeycloakKeys", () => {
  it("is empty when every variable is set", () => {
    expect(missingKeycloakKeys(full)).toEqual([]);
    expect(keycloakConfigured(full)).toBe(true);
  });

  // The regression that took sign-in down: one blank secret, generic error page.
  it("names a variable that is present but blank", () => {
    const env = { ...full, KEYCLOAK_CLIENT_SECRET: "   " };
    expect(missingKeycloakKeys(env)).toEqual(["KEYCLOAK_CLIENT_SECRET"]);
    expect(keycloakConfigured(env)).toBe(false);
  });

  it("names every missing variable", () => {
    expect(missingKeycloakKeys({})).toEqual([
      "KEYCLOAK_URL", "KEYCLOAK_REALM", "KEYCLOAK_CLIENT_ID", "KEYCLOAK_CLIENT_SECRET",
    ]);
  });
});
