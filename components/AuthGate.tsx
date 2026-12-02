"use client";

import React, { useEffect, useState } from "react";
import { ShieldCheck, Lock } from "lucide-react";

interface AuthStatus {
  authenticated: boolean;
  adminEmail: string;
  envPasscodeConfigured: boolean;
  needsSetup: boolean;
}

interface AuthGateProps {
  onAuthenticated: (token: string, email: string) => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadStatus = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/auth", { cache: "no-store" });
      const data = await res.json();
      setStatus(data);
      setEmail(data.adminEmail || "techekora@gmail.com");
    } catch {
      setError("Could not contact authentication service.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (status?.needsSetup) {
      if (password.length < 8) {
        setError("Password must be at least 8 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: status?.needsSetup ? "claim" : "login",
          email,
          password,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        setError(data.error || "Authentication failed.");
        return;
      }
      onAuthenticated(data.token, email);
    } catch {
      setError("Network error while verifying credentials.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8 space-y-4">
          <div className="h-5 w-48 bg-slate-200 rounded animate-pulse" />
          <div className="h-4 w-full bg-slate-100 rounded animate-pulse" />
          <div className="h-10 w-full bg-slate-100 rounded animate-pulse" />
          <div className="h-10 w-full bg-slate-100 rounded animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8">
        <div className="mb-6">
          <p className="text-xs font-medium text-slate-500">
            EkoRaa Bazaar · Private Conversion Intelligence
          </p>
          <h1 className="mt-1.5 text-xl font-semibold text-slate-900 tracking-tight">
            {status?.needsSetup ? "Create Administrator Password" : "Administrator Sign In"}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {status?.needsSetup
              ? "Set your administrator password to access verified store intelligence."
              : "Sign in with your administrator email and password to access verified store intelligence."}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="admin-email" className="block text-xs font-medium text-slate-700 mb-1.5">
              Administrator Email
            </label>
            <input
              id="admin-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#047857]/30 focus:border-[#047857]"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-xs font-medium text-slate-700 mb-1.5">
              {status?.needsSetup ? "Create Password (min 8 characters)" : "Password"}
            </label>
            <input
              id="admin-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={status?.needsSetup ? "At least 8 characters" : "Enter password"}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#047857]/30 focus:border-[#047857]"
            />
          </div>

          {status?.needsSetup && (
            <div>
              <label htmlFor="admin-confirm" className="block text-xs font-medium text-slate-700 mb-1.5">
                Confirm Password
              </label>
              <input
                id="admin-confirm"
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#047857]/30 focus:border-[#047857]"
              />
            </div>
          )}

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 bg-[#047857] hover:bg-[#065F46] disabled:opacity-60 text-white text-sm font-medium rounded-md transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
          >
            {status?.needsSetup ? <ShieldCheck className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            {submitting
              ? "Signing in..."
              : status?.needsSetup
              ? "Set Password & Sign In"
              : "Sign In"}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-slate-100 text-xs text-slate-500 space-y-1">
          <p>Single-admin access · Server-verified Bearer session · All logins audit logged</p>
          <p>Session token is held strictly in memory and never stored in browser storage.</p>
        </div>
      </div>
    </div>
  );
}
