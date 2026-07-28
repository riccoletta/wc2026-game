"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { DEFAULT_TIERS, FLAGS, ODDS, GROUPS, TIER_META } from "@/lib/constants";
import { getDefaultRoomId } from "@/lib/room";

type Step = "loading" | "name" | "bucket" | "groups";
type Pred = { first_place: string; second_place: string };

export default function JoinPage() {
  const supabase = createClient();
  const router = useRouter();

  const [step, setStep] = useState<Step>("loading");
  const [roomId, setRoomId] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [bucketPicks, setBucketPicks] = useState<Record<string, string>>({});
  const [groupPreds, setGroupPreds] = useState<Record<string, Pred>>({});
  const [activeTier, setActiveTier] = useState("Tier 1");
  const [saving, setSaving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace("/"); return; }
      setUserId(user.id);

      let rid: string;
      try {
        rid = getDefaultRoomId();
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Stanza non configurata. Contatta l'admin.");
        return;
      }
      setRoomId(rid);

      const { data: member } = await supabase
        .from("room_members")
        .select("onboarding_done, is_admin, display_name")
        .eq("room_id", rid)
        .eq("user_id", user.id)
        .maybeSingle();

      if (member?.is_admin || member?.onboarding_done) {
        router.replace(`/room/${rid}/standings`);
        return;
      }

      if (member) {
        // Member exists but onboarding not complete — resume from picks step
        setDisplayName(member.display_name ?? "");
        const { data: picks } = await supabase
          .from("bucket_picks").select("tier,team")
          .eq("room_id", rid).eq("user_id", user.id);
        const pm: Record<string, string> = {};
        for (const p of picks ?? []) pm[p.tier] = p.team;
        setBucketPicks(pm);

        const { data: preds } = await supabase
          .from("group_predictions").select("group_letter,first_place,second_place")
          .eq("room_id", rid).eq("user_id", user.id);
        const gm: Record<string, Pred> = {};
        for (const p of preds ?? []) gm[p.group_letter] = { first_place: p.first_place, second_place: p.second_place };
        setGroupPreds(gm);

        setStep("bucket");
      } else {
        setStep("name");
      }
    })();
  }, []);

  async function submitName(e: React.FormEvent) {
    e.preventDefault();
    if (!userId || !roomId) return;
    setBusy(true); setErr(null);
    const { data: { user } } = await supabase.auth.getUser();
    // Always join as a non-admin. RLS (migration 0008) rejects self-inserting
    // is_admin=true, and admin status is granted server/DB-side, never here.
    const { error } = await supabase.from("room_members").insert({
      room_id: roomId, user_id: userId, display_name: displayName,
      email: user?.email ?? null,
    });
    setBusy(false);
    if (error && !error.message.includes("duplicate")) { setErr(error.message); return; }
    setStep("bucket");
  }

  async function pickBucket(tier: string, team: string) {
    if (!userId || !roomId) return;
    setSaving(tier);
    const prev = bucketPicks[tier];
    setBucketPicks(s => ({ ...s, [tier]: team }));
    const { error } = await supabase.from("bucket_picks").upsert(
      { room_id: roomId, user_id: userId, tier, team },
      { onConflict: "room_id,user_id,tier" }
    );
    if (error) { setBucketPicks(s => ({ ...s, [tier]: prev ?? "" })); setErr(error.message); }
    setSaving(null);
  }

  async function persistGroup(group: string, next: Pred, prev: Pred) {
    if (!userId || !roomId || !next.first_place || !next.second_place) return;
    setSaving(group);
    const { error } = await supabase.from("group_predictions").upsert(
      { room_id: roomId, user_id: userId, group_letter: group, ...next },
      { onConflict: "room_id,user_id,group_letter" }
    );
    if (error) {
      setGroupPreds(s => ({ ...s, [group]: prev }));
      setErr(error.message);
    }
    setSaving(null);
  }

  function tapGroup(group: string, team: string) {
    const cur: Pred = groupPreds[group] ?? { first_place: "", second_place: "" };
    let next: Pred;
    if (cur.first_place === team) {
      next = { ...cur, first_place: "" };
    } else if (cur.second_place === team) {
      next = { ...cur, second_place: "" };
    } else if (!cur.first_place) {
      next = { first_place: team, second_place: cur.second_place };
    } else if (!cur.second_place) {
      next = { first_place: cur.first_place, second_place: team };
    } else {
      next = { first_place: cur.first_place, second_place: team };
    }
    setGroupPreds(s => ({ ...s, [group]: next }));
    persistGroup(group, next, cur);
  }

  async function lockPicks() {
    if (!roomId || !userId) return;
    setBusy(true); setErr(null);

    const [{ count: bCount }, { count: gCount }] = await Promise.all([
      supabase.from("bucket_picks").select("*", { count: "exact", head: true })
        .eq("room_id", roomId).eq("user_id", userId),
      supabase.from("group_predictions").select("*", { count: "exact", head: true })
        .eq("room_id", roomId).eq("user_id", userId),
    ]);
    if ((bCount ?? 0) < tierKeys.length || (gCount ?? 0) < groupKeys.length) {
      setErr("Alcune scelte non sono state salvate. Riprova le selezioni mancanti.");
      setBusy(false);
      return;
    }

    const { error } = await supabase.rpc("mark_onboarding_done", { _room_id: roomId });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    router.replace(`/room/${roomId}/standings`);
  }

  const tierKeys = Object.keys(DEFAULT_TIERS);
  const bucketDone = tierKeys.filter(t => bucketPicks[t]).length;
  const allBucketDone = bucketDone === tierKeys.length;

  const groupKeys = Object.keys(GROUPS);
  const groupsDone = groupKeys.filter(g => groupPreds[g]?.first_place && groupPreds[g]?.second_place).length;
  const allGroupsDone = groupsDone === groupKeys.length;
  const allDone = allBucketDone && allGroupsDone;

  if (step === "loading") {
    return (
      <main className="max-w-md mx-auto px-5 py-8 min-h-screen flex items-center justify-center">
        {err
          ? <p className="text-red-400 text-sm text-center">{err}</p>
          : <p className="text-[var(--muted)]">Caricamento…</p>}
      </main>
    );
  }

  return (
    <main className="max-w-2xl mx-auto px-5 py-8 space-y-6">
      <header className="space-y-1">
        <p className="section-title">
          {step === "name" && "Passo 1 di 3"}
          {step === "bucket" && "Passo 2 di 3"}
          {step === "groups" && "Passo 3 di 3"}
        </p>
        <h1 className="page-title">
          {step === "name" && "Benvenuto nel gioco"}
          {step === "bucket" && "Bucket picks"}
          {step === "groups" && "Vincitori dei gironi"}
        </h1>
        {err && <p className="text-red-400 text-sm">{err}</p>}
      </header>

      {/* ── Step 1: name ── */}
      {step === "name" && (
        <form onSubmit={submitName} className="card p-6 space-y-4">
          <p className="page-sub">
            Scegli il nome con cui apparirai in classifica, poi seleziona le tue previsioni.
            <strong className="text-ink"> Non potrai cambiarle dopo.</strong>
          </p>
          <div className="space-y-1.5">
            <label className="text-xs uppercase tracking-wider text-[var(--muted)]">Il tuo nome</label>
            <input className="input" required value={displayName} autoFocus
              placeholder="Come vuoi apparire in classifica"
              onChange={e => setDisplayName(e.target.value)} />
          </div>
          <button disabled={busy} className="btn w-full">
            {busy ? "Salvataggio…" : "Avanti →"}
          </button>
        </form>
      )}

      {/* ── Step 2: bucket picks ── */}
      {step === "bucket" && (
        <div className="space-y-5">
          <p className="page-sub">
            Scegli una squadra per tier. Punteggio = quanto va lontano la tua squadra rispetto alle scelte degli altri nello stesso tier.
            Max <span className="text-[var(--gold)] font-semibold">60 pt</span>.
          </p>

          <div className="flex items-center gap-3">
            <div className="progress-bar flex-1">
              <div style={{ width: `${(bucketDone / tierKeys.length) * 100}%` }} />
            </div>
            <span className="text-sm font-bold">
              <span className="text-[var(--gold)]">{bucketDone}</span> / {tierKeys.length}
            </span>
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4">
            {tierKeys.map(t => {
              const meta = TIER_META[t] ?? TIER_META["Tier 1"];
              const isActive = activeTier === t;
              const done = !!bucketPicks[t];
              return (
                <button key={t} onClick={() => setActiveTier(t)}
                  className={`tier-pill ${meta.cls} ${isActive ? "active" : ""}`}
                  style={isActive ? {} : { color: meta.color, borderColor: "var(--border)" }}>
                  <span>{meta.emoji}</span>
                  <span>{t}</span>
                  {done && <span className="ml-1">✓</span>}
                </button>
              );
            })}
          </div>

          <section className="card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold" style={{ color: TIER_META[activeTier]?.color }}>{activeTier}</h3>
                {bucketPicks[activeTier] ? (
                  <p className="text-xs text-[var(--muted)]">
                    Scelta: <span className="text-ink font-medium">{FLAGS[bucketPicks[activeTier]]} {bucketPicks[activeTier]}</span>
                  </p>
                ) : (
                  <p className="text-xs text-[var(--muted)]">Tocca una squadra per scegliere</p>
                )}
              </div>
              {saving === activeTier && <span className="text-xs text-[var(--muted)] animate-pulse">salvataggio…</span>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(DEFAULT_TIERS[activeTier] ?? []).map(t => {
                const selected = bucketPicks[activeTier] === t;
                return (
                  <button key={t} onClick={() => pickBucket(activeTier, t)}
                    className={`team-card ${selected ? "first" : ""}`}>
                    <span className="flag">{FLAGS[t] ?? "🏳️"}</span>
                    <div className="flex-1 min-w-0">
                      <div className="name truncate">{t}</div>
                      {ODDS[t] && <div className="text-[0.7rem] text-[var(--muted)]">{ODDS[t]}</div>}
                    </div>
                    {selected && <span className="text-[var(--gold)] text-lg">✓</span>}
                  </button>
                );
              })}
            </div>
          </section>

          <button onClick={() => setStep("groups")} disabled={!allBucketDone} className="btn w-full">
            Avanti: gironi →
          </button>
          {!allBucketDone && (
            <p className="text-xs text-center text-[var(--muted)]">
              Scegli una squadra per ogni tier per continuare
            </p>
          )}
        </div>
      )}

      {/* ── Step 3: group predictions ── */}
      {step === "groups" && (
        <div className="space-y-5">
          <div className="flex items-center gap-2">
            <button onClick={() => setStep("bucket")} className="btn-ghost text-sm px-3 py-1.5">
              ← Torna ai bucket
            </button>
          </div>

          <p className="page-sub">
            Tocca una volta per 🥇 1°, di nuovo per 🥈 2°.
            Max <span className="text-[var(--gold)] font-semibold">48 pt</span>.
          </p>

          <div className="flex items-center gap-3">
            <div className="progress-bar flex-1">
              <div style={{ width: `${(groupsDone / groupKeys.length) * 100}%` }} />
            </div>
            <span className="text-sm font-bold">
              <span className="text-[var(--gold)]">{groupsDone}</span> / {groupKeys.length}
            </span>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            {Object.entries(GROUPS).map(([letter, teams]) => {
              const p = groupPreds[letter] ?? { first_place: "", second_place: "" };
              const complete = p.first_place && p.second_place;
              return (
                <section key={letter} className="card p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold">
                      Girone <span className="text-[var(--gold)]">{letter}</span>
                    </h3>
                    <div className="flex items-center gap-2 text-xs">
                      {saving === letter && <span className="text-[var(--muted)] animate-pulse">salvataggio…</span>}
                      {complete && <span className="text-emerald-300">✓</span>}
                    </div>
                  </div>
                  <div className="space-y-2">
                    {teams.map(t => {
                      const isFirst = p.first_place === t;
                      const isSecond = p.second_place === t;
                      return (
                        <button key={t} onClick={() => tapGroup(letter, t)}
                          className={`team-card ${isFirst ? "first" : ""} ${isSecond ? "second" : ""}`}>
                          <span className="flag">{FLAGS[t] ?? "🏳️"}</span>
                          <span className="name">{t}</span>
                          {isFirst && <span className="slot">1st</span>}
                          {isSecond && <span className="slot">2nd</span>}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>

          <div className="card p-5 space-y-3">
            <h3 className="font-bold text-lg">Pronto a bloccare le scelte?</h3>
            <p className="text-sm text-[var(--muted)]">
              Una volta confermato, le tue scelte di bucket e gironi saranno bloccate per sempre. Assicurati di aver scelto tutto.
            </p>
            <div className="flex gap-3 text-sm text-[var(--muted)]">
              <span>Bucket: <strong className={allBucketDone ? "text-emerald-300" : "text-red-400"}>{bucketDone}/{tierKeys.length}</strong></span>
              <span>Gironi: <strong className={allGroupsDone ? "text-emerald-300" : "text-red-400"}>{groupsDone}/{groupKeys.length}</strong></span>
            </div>
            <button onClick={lockPicks} disabled={!allDone || busy} className="btn w-full">
              {busy ? "Salvataggio…" : "🔒 Blocca le mie scelte →"}
            </button>
            {!allDone && (
              <p className="text-xs text-center text-[var(--muted)]">
                Completa tutte le selezioni per continuare
              </p>
            )}
            {err && <p className="text-red-400 text-sm">{err}</p>}
          </div>
        </div>
      )}
    </main>
  );
}
