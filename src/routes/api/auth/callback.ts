import { createFileRoute } from "@tanstack/react-router";
import { landingFor } from "@/auth/permissions";
import type { Role, Session } from "@/auth/context";

function to(location: string) {
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/auth/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const kc = await import("@/lib/keycloak.server");
        if (!kc.keycloakConfigured()) {
          // Names only, never values. Without this the only symptom is a generic page.
          console.error("[auth] Keycloak is not configured", { missing: kc.missingKeycloakKeys() });
          return to("/login?error=unavailable");
        }
        const secret = process.env["CAMPAIGN_SESSION_SECRET"];
        const url = new URL(request.url);
        const { useSession, setCookie } = await import("@tanstack/react-start/server");

        let handshake: Partial<import("@/lib/keycloak.server").Handshake> = {};
        try {
          const session = await useSession<Partial<import("@/lib/keycloak.server").Handshake>>(kc.handshakeSessionConfig(secret, request.url));
          handshake = { ...session.data };
          // A handshake is single-use, whatever the outcome.
          await session.clear();
        } catch {
          return to("/login?error=signin_failed");
        }

        // Cancelling or being denied at Keycloak is not a failure: no banner.
        if (url.searchParams.get("error")) return to("/login");

        const state = url.searchParams.get("state");
        if (!handshake.state || !handshake.verifier || !handshake.nonce || !state || state !== handshake.state)
          return to("/login?error=expired");

        const code = url.searchParams.get("code");
        if (!code) return to("/login?error=signin_failed");
        const idToken = await kc.exchangeCode({ origin: url.origin, code, verifier: handshake.verifier });
        const email = idToken ? kc.emailFromIdToken(idToken, handshake.nonce) : null;
        // The tokens go out of scope here; nothing but the email is kept.
        if (!email) return to("/login?error=signin_failed");

        try {
          const { sbForAuth } = await import("@/lib/db.server");
          const { data: account, error } = await sbForAuth().from("app_users")
            .select("email,role,name,district,program,node_type,node_name,active").eq("email", email).maybeSingle();
          if (error) {
            console.error("[keycloak] account lookup failed", { code: error.code });
            return to("/login?error=signin_failed");
          }
          if (!account?.active || !account.role)
            return to(`/login?error=no_account&email=${encodeURIComponent(email)}`);

          const { establishCampaignSession } = await import("@/lib/campaign-session.server");
          await establishCampaignSession(secret, email);

          // Client hydration only, same shape AuthProvider writes. Never trusted for
          // authorisation: role and scope are re-read from app_users on every request.
          const role = account.role as Role;
          const hydration: Session = {
            email, role, name: account.name ?? null, district: account.district ?? null,
            program: account.program ?? null, nodeType: account.node_type ?? null, nodeName: account.node_name ?? null,
          };
          setCookie("rozgar_auth", JSON.stringify(hydration), {
            path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", secure: url.protocol === "https:", httpOnly: false,
          });
          return to(landingFor(role));
        } catch (e) {
          console.error("[keycloak] could not complete sign-in", { name: e instanceof Error ? e.name : "unknown" });
          return to("/login?error=signin_failed");
        }
      },
    },
  },
});
