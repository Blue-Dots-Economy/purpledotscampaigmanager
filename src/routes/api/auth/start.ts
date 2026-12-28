import { createFileRoute } from "@tanstack/react-router";

function to(location: string) {
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/auth/start")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const kc = await import("@/lib/keycloak.server");
        if (!kc.keycloakConfigured()) {
          // Names only, never values. Without this the only symptom is a generic page.
          console.error("[auth] Keycloak is not configured", { missing: kc.missingKeycloakKeys() });
          return to("/login?error=unavailable");
        }
        try {
          const { useSession } = await import("@tanstack/react-start/server");
          const session = await useSession<Partial<import("@/lib/keycloak.server").Handshake>>(
            kc.handshakeSessionConfig(process.env["CAMPAIGN_SESSION_SECRET"], request.url),
          );
          const { verifier, challenge } = await kc.pkcePair();
          const state = kc.randomState();
          const nonce = kc.randomNonce();
          await session.clear();
          await session.update({ verifier, state, nonce });
          // redirect_uri comes from this request's origin, so each host sends its own registered URL.
          return to(kc.authorizeUrl({ origin: new URL(request.url).origin, state, challenge, nonce }));
        } catch (e) {
          console.error("[keycloak] could not start sign-in", { name: e instanceof Error ? e.name : "unknown" });
          return to("/login?error=signin_failed");
        }
      },
    },
  },
});
