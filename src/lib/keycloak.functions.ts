import { createServerFn } from "@tanstack/react-start";

/** Only the boolean crosses to the browser — never the URL, realm or client id. */
export const keycloakSignInAvailable = createServerFn({ method: "GET" }).handler(async (): Promise<{ available: boolean }> => {
  const { keycloakConfigured } = await import("./keycloak.server");
  return { available: keycloakConfigured() };
});
