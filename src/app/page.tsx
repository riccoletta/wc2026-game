"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function Home() {
  const supabase = createClient();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) router.replace("/join");
    });
  }, [supabase, router]);

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${location.origin}/auth/callback?next=/join` },
    });
    setBusy(false);
    if (error) setErr(error.message);
    else setSent(true);
  }

  return (
    <main className="max-w-md mx-auto px-5 py-12 min-h-screen flex flex-col">
      <div className="flex-1 flex flex-col justify-center space-y-10">
        <header className="space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-[var(--border)] text-xs text-[var(--muted)]">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--gold)] animate-pulse" />
            Summer 2026 · USA / Canada / Mexico
          </div>
          <h1 className="text-5xl font-black tracking-tight leading-none">
            <span className="text-[var(--gold)]">WC</span>
            <span className="text-ink">26</span>
            <span className="block text-2xl font-bold text-ink mt-2">Prediction Game</span>
          </h1>
          <p className="text-[var(--muted)] text-base leading-relaxed">
            Bucket picks, gironi, fase a eliminazione. <br />
            Batti i colleghi su <span className="text-ink font-semibold">201 punti</span>.
          </p>
        </header>

        {sent ? (
          <div className="card p-6 space-y-2">
            <div className="text-2xl">📬</div>
            <h2 className="font-bold text-lg">Controlla la casella</h2>
            <p className="text-sm text-[var(--muted)]">
              Abbiamo inviato un magic link a <span className="text-ink">{email}</span>. Aprilo su questo dispositivo.
            </p>
          </div>
        ) : (
          <form onSubmit={sendLink} className="card p-6 space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs uppercase tracking-wider text-[var(--muted)]">Accedi con email</label>
              <input
                type="email" required value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input" placeholder="tu@azienda.com" autoFocus
              />
            </div>
            <button disabled={busy} className="btn w-full">
              {busy ? "Invio in corso…" : "Invia magic link →"}
            </button>
            {err && <p className="text-red-400 text-sm">{err}</p>}
            <p className="text-xs text-[var(--muted)] text-center">
              Nessuna password. Accesso con un click via email.
            </p>
          </form>
        )}

        <div className="grid grid-cols-3 gap-3 text-center">
          <Feature emoji="🎯" label="Bucket" pts="60" color="t1" />
          <Feature emoji="📋" label="Groups" pts="48" color="grp" />
          <Feature emoji="🏆" label="Knockout" pts="93" color="ko" />
        </div>
      </div>
    </main>
  );
}

function Feature({ emoji, label, pts, color }: { emoji: string; label: string; pts: string; color: string }) {
  const colorVar = color === "t1" ? "var(--t1)" : color === "grp" ? "var(--grp)" : "var(--ko)";
  return (
    <div className="card-flat p-3">
      <div className="text-xl mb-1">{emoji}</div>
      <div className="text-xs text-[var(--muted)] uppercase tracking-wide">{label}</div>
      <div className="text-lg font-bold" style={{ color: colorVar }}>{pts} pts</div>
    </div>
  );
}
