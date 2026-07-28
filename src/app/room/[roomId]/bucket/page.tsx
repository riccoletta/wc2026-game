"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { DEFAULT_TIERS, FLAGS, ODDS, TIER_META } from "@/lib/constants";

export default function BucketPage() {
  const supabase = createClient();
  const { roomId } = useParams<{ roomId: string }>();
  const [tiers, setTiers] = useState<Record<string, string[]>>(DEFAULT_TIERS);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [userId, setUserId] = useState<string | null>(null);
  const [active, setActive] = useState<string>("Tier 1");
  const [saving, setSaving] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);
      const { data: room } = await supabase.from("rooms").select("tiers, tiers_locked").eq("id", roomId).single();
      if (room?.tiers && Object.keys(room.tiers).length > 0) setTiers(room.tiers as Record<string, string[]>);
      const { data: existing } = await supabase
        .from("bucket_picks").select("tier,team")
        .eq("room_id", roomId).eq("user_id", user.id);
      const m: Record<string, string> = {};
      for (const p of existing ?? []) m[p.tier] = p.team;
      setPicks(m);
      const { data: member } = await supabase
        .from("room_members").select("onboarding_done, is_admin")
        .eq("room_id", roomId).eq("user_id", user.id).maybeSingle();
      const onboardingLocked = !!member?.onboarding_done && !member?.is_admin;
      setLocked(!!room?.tiers_locked || onboardingLocked);
    })();
  }, [roomId, supabase]);

  async function pick(tier: string, team: string) {
    if (!userId || locked) return;
    setSaving(tier);
    const prev = picks[tier];
    setPicks((s) => ({ ...s, [tier]: team }));
    const { error } = await supabase.from("bucket_picks").upsert(
      { room_id: roomId, user_id: userId, tier, team },
      { onConflict: "room_id,user_id,tier" }
    );
    if (error) {
      setPicks((s) => ({ ...s, [tier]: prev ?? "" }));
      alert(error.message);
    }
    setSaving(null);
  }

  const tierKeys = Object.keys(tiers);
  const picksDone = tierKeys.filter((t) => picks[t]).length;
  const teams = tiers[active] ?? [];

  return (
    <div className="space-y-5">
      <header className="space-y-3">
        <div className="flex items-end justify-between">
          <div>
            <p className="section-title">Gioco 1</p>
            <h2 className="page-title">Bucket picks</h2>
          </div>
          <div className="text-right">
            <div className="text-xs text-[var(--muted)]">progresso</div>
            <div className="font-bold"><span className="text-[var(--gold)]">{picksDone}</span> / {tierKeys.length}</div>
          </div>
        </div>
        <div className="progress-bar">
          <div style={{ width: `${(picksDone / tierKeys.length) * 100}%` }} />
        </div>
        <p className="page-sub">
          Scegli una squadra per ciascun tier. Il bucket vale fino a <span className="text-[var(--gold)] font-semibold">60 pt</span> totali: Tier 1 fino a 30 pt, Tier 2 fino a 20 pt, Tier 3 fino a 10 pt. In ogni tier, chi ha la squadra arrivata più lontano prende il massimo del tier; chi ha quella uscita prima prende 0; gli outcome intermedi sono distribuiti proporzionalmente.
        </p>
        <p className="text-xs text-[var(--muted)]">
          Le tue scelte Bucket sono salvate. I punti saranno calcolati solo a fine Mondiale.
        </p>
        <p className="text-xs text-[var(--muted)]">
          Le tue scelte Bucket sono salvate. I punti saranno calcolati solo a fine Mondiale.
        </p>
      </header>

      {locked && (
        <div className="card p-3 text-sm text-[var(--gold)] flex items-center gap-2">
          🔒 <span>Le tue scelte bucket sono bloccate.</span>
        </div>
      )}

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4">
        {tierKeys.map((t) => {
          const meta = TIER_META[t] ?? TIER_META["Tier 1"];
          const isActive = active === t;
          const done = !!picks[t];
          return (
            <button key={t} onClick={() => setActive(t)}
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
            <h3 className="font-bold" style={{ color: TIER_META[active]?.color }}>{active}</h3>
            {picks[active] ? (
              <p className="text-xs text-[var(--muted)]">
                Scelta: <span className="text-ink font-medium">{FLAGS[picks[active]]} {picks[active]}</span>
              </p>
            ) : (
              <p className="text-xs text-[var(--muted)]">Tocca per scegliere</p>
            )}
          </div>
          {saving === active && <span className="text-xs text-[var(--muted)] animate-pulse">salvataggio…</span>}
        </div>

        <div className="grid grid-cols-2 gap-2">
          {teams.map((t) => {
            const selected = picks[active] === t;
            return (
              <button key={t} onClick={() => pick(active, t)} disabled={locked}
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
    </div>
  );
}
