import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { keycloakSignInAvailable } from "@/lib/keycloak.functions";
import logoAsset from "@/assets/purple-dots-logo.png.asset.json";
import logoDarkAsset from "@/assets/purple-dots-logo-dark.png.asset.json";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/auth/context";
import { landingFor } from "@/auth/permissions";
import { AuroraFlow } from "@/components/AuroraFlow";
import { useTheme, resolveDark } from "@/lib/theme";


type OtpError = { code: "expired" | "signin_failed" | "no_account" | "unavailable"; email: string };
const OTP_ERRORS = ["expired", "signin_failed", "no_account", "unavailable"] as const;

function otpErrorText(e: OtpError): string {
  if (e.code === "expired") return "That sign-in took too long. Please try again.";
  if (e.code === "signin_failed") return "Sign-in could not be completed. Please try again, or use your email and password.";
  if (e.code === "unavailable") return "Single sign-on is not configured on this deployment: one or more KEYCLOAK_* variables are blank. The server log names which one.";
  return `Signed in as ${e.email || "that address"}, but that address has no access to Purple Dots yet. Ask an administrator to add it.`;
}

export const Route = createFileRoute("/login")({
  component: LoginPage,
});

function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [reason, setReason] = useState<string | null>(null);
  useEffect(() => { setReason(new URLSearchParams(window.location.search).get("reason")); }, []);
  const [otpError, setOtpError] = useState<OtpError | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const code = OTP_ERRORS.find((c) => c === url.searchParams.get("error"));
    if (!url.searchParams.has("error") && !url.searchParams.has("email")) return;
    if (code) setOtpError({ code, email: (url.searchParams.get("email") ?? "").slice(0, 254) });
    // Strip the parameters so a refresh does not re-show a stale message.
    url.searchParams.delete("error");
    url.searchParams.delete("email");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);
  const checkOtp = useServerFn(keycloakSignInAvailable);
  // Unavailable, still loading and failed all render nothing: one way in shows one way in.
  const otpAvailable = useQuery({ queryKey: ["keycloak-sign-in-available"], queryFn: () => checkOtp(), staleTime: 60_000, retry: false }).data?.available === true;
  const [otpStarting, setOtpStarting] = useState(false);
  const { theme } = useTheme();
  const isDark = resolveDark(theme);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<"credentials" | "fault" | false>(false);

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      const role = await login(email, password);
      if (role) navigate({ to: landingFor(role) });
      else setError("credentials");
    } catch {
      setError("fault");
    }
  };

  return (
    <div className="relative overflow-hidden flex min-h-screen w-full items-center justify-center bg-background px-4">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="rozgar-blob rozgar-anim-a" style={{ top: "-10%", left: "-5%", width: "420px", height: "420px", background: "radial-gradient(circle at center, rgba(124,58,237,0.40), transparent 70%)" }} />
        <div className="rozgar-blob rozgar-anim-b" style={{ bottom: "-15%", right: "-10%", width: "480px", height: "480px", background: "radial-gradient(circle at center, rgba(99,102,241,0.40), transparent 70%)" }} />
        <div className="rozgar-blob rozgar-anim-c" style={{ top: "30%", right: "20%", width: "360px", height: "360px", background: "radial-gradient(circle at center, rgba(167,139,250,0.30), transparent 70%)" }} />
        <AuroraFlow />
      </div>

      <div className="relative z-10 w-full max-w-sm rounded-2xl border border-border bg-card/90 backdrop-blur-sm p-8 shadow-sm">

        <div className="flex flex-col items-center text-center">
          <img src={isDark ? logoDarkAsset.url : logoAsset.url} alt="Purple Dots" className="h-12 w-auto" />
          <h1 className="sr-only">Purple Dots</h1>
        </div>

        {reason === "session-refresh" && (
          <p role="status" className="mt-4 text-xs text-muted-foreground">
            Live participant data needs a fresh sign-in after the latest update. Sign in again to continue — your work is unaffected.
          </p>
        )}
        {otpError && (
          <p role="alert" className="mt-4 text-xs text-rose-600">{otpErrorText(otpError)}</p>
        )}
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground" htmlFor="email">Email</label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setError(false); }}
              required
              aria-invalid={!!error || undefined}
              aria-describedby={error ? "login-error" : undefined}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground" htmlFor="password">Password</label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setError(false); }}
              aria-invalid={!!error || undefined}
              aria-describedby={error ? "login-error" : undefined}
            />
          </div>
          {error && (
            <p id="login-error" role="alert" className="text-xs text-rose-600">{error === "fault" ? "Something went wrong signing in. Please try again or contact support." : "Incorrect email or password."}</p>
          )}
          <Button type="submit" className="w-full">Sign in</Button>
        </form>
        {otpAvailable && (
          <>
            <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground" role="separator" aria-label="or">
              <span className="h-px flex-1 bg-border" />
              <span aria-hidden>or</span>
              <span className="h-px flex-1 bg-border" />
            </div>
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              disabled={otpStarting}
              onClick={() => { setOtpStarting(true); window.location.assign("/api/auth/start"); }}
            >
              {otpStarting ? "Taking you to sign-in…" : "Sign in with OTP"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
