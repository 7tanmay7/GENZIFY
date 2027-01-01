"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { apiFetch } from "@/lib/api-client";
import { Button, Card } from "@/components/ui/primitives";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{
        requires2fa: boolean;
        pendingToken?: string;
        user?: { role: string };
      }>("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password })
      });
      if (res.data.requires2fa && res.data.pendingToken) {
        setPendingToken(res.data.pendingToken);
        return;
      }
      if (res.data.user?.role === "seller") router.push("/seller");
      else router.push("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setLoading(false);
    }
  }

  async function handleTotp(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingToken) return;
    setError(null);
    setLoading(true);
    try {
      await apiFetch("/api/v1/auth/admin/totp/verify", {
        method: "POST",
        body: JSON.stringify({ pendingToken, code: totpCode })
      });
      router.push("/admin");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid authenticator code");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-12">
      <Link href="/" className="mb-6 text-center text-xl font-bold text-primary">
        Genzify
      </Link>
      <Card className="p-6">
        <h1 className="text-xl font-semibold text-ink">
          {pendingToken ? "Admin 2FA verification" : "Sign in"}
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          {pendingToken
            ? "Enter the 6-digit code from your authenticator app."
            : "Access your buyer, seller, or admin account."}
        </p>

        {error ? (
          <div role="alert" className="mt-4 rounded-[8px] border border-danger/30 bg-[#FBECEC] px-3 py-2 text-xs text-danger">
            {error}
          </div>
        ) : null}

        {!pendingToken ? (
          <form onSubmit={handleLogin} className="mt-5 space-y-4">
            <label className="block text-xs font-medium text-ink-muted">
              Email
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 h-10 w-full rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
              />
            </label>
            <label className="block text-xs font-medium text-ink-muted">
              Password
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 h-10 w-full rounded-[8px] border border-border bg-surface px-3 text-sm text-ink"
              />
            </label>
            <Button type="submit" disabled={loading} className="w-full">
              {loading ? "Signing in..." : "Sign in"}
            </Button>
          </form>
        ) : (
          <form onSubmit={handleTotp} className="mt-5 space-y-4">
            <label className="block text-xs font-medium text-ink-muted">
              6-digit code
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                className="tabular-nums mt-1 h-10 w-full rounded-[8px] border border-border bg-surface px-3 text-center text-base tracking-widest text-ink"
              />
            </label>
            <Button type="submit" disabled={loading} className="w-full">
              {loading ? "Verifying..." : "Verify & continue"}
            </Button>
          </form>
        )}
      </Card>
    </main>
  );
}
