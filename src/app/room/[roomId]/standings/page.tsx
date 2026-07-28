"use client";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { buildLeaderboard, isTournamentComplete, ScoreBreakdown } from "@/lib/scoring";
import { FLAGS, GROUPS, TIER_META, ROUNDS, ROUND_LABEL } from "@/lib/constants";
import { isMatchEditable } from "@/lib/knockout-helpers";
import type {
  Member, BucketPick, TeamProgress, GroupPrediction,
  GroupResult, KnockoutMatch, KnockoutPrediction, Room,
} from "@/lib/types";

const MEDAL = ["🥇", "🥈", "🥉"];
const MAX_TOTAL_COMPLETE = 201;
const MAX_TOTAL_LIVE = 141;
const TIER_KEYS = ["Tier 1", "Tier 2", "Tier 3"];
const GROUP_LETTERS = Object.keys(GROUPS) as (keyof typeof GROUPS)[];
type PreviewType = "groups" | "knockout";

export default function StandingsPage() {
  const supabase = createClient();
  const { roomId } = useParams<{ roomId: string }>();
  const [rows, setRows] = useState<ScoreBreakdown[]>([]);
  const [picksByUser, setPicksByUser] = useState<Record<string, Record<string, string>>>({});
  const [predsByUser, setPredsByUser] = useState<Record<string, Record<string, GroupPrediction>>>({});
  const [koPredsByUser, setKoPredsByUser] = useState<Record<string, Record<string, KnockoutPrediction>>>({});
  const [koMatchesByRound, setKoMatchesByRound] = useState<Record<string, KnockoutMatch[]>>({});
  const [groupsLocked, setGroupsLocked] = useState(false);
  const [koLocked, setKoLocked] = useState<Record<string, boolean>>({});
  const [isKoPhase, setIsKoPhase] = useState(false);
  const [meIsAdmin, setMeIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [meId, setMeId] = useState<string | null>(null);
  const [expandedPreview, setExpandedPreview] = useState<Record<string, PreviewType | null>>({});
  const [tournamentComplete, setTournamentComplete] = useState(false);

  const load = useCallback(async () => {
    const [u, m, bp, tp, gp, gr, km, kp, rm] = await Promise.all([
      supabase.auth.getUser(),
      supabase.from("room_members").select("*").eq("room_id", roomId),
      supabase.from("bucket_picks").select("*").eq("room_id", roomId),
      supabase.from("team_progress").select("*").eq("room_id", roomId),
      supabase.from("group_predictions").select("*").eq("room_id", roomId),
      supabase.from("group_results").select("*").eq("room_id", roomId),
      supabase.from("knockout_matches").select("*").eq("room_id", roomId),
      supabase.from("knockout_predictions").select("*").eq("room_id", roomId),
      supabase.from("rooms").select("groups_locked,knockout_locked").eq("id", roomId).single(),
    ]);

    const userId = u.data.user?.id ?? null;
    setMeId(userId);

    const members = (m.data ?? []) as Member[];
    const me = members.find((x) => x.user_id === userId);
    setMeIsAdmin(me?.is_admin ?? false);

    const roomData = rm.data as Pick<Room, "groups_locked" | "knockout_locked"> | null;
    setGroupsLocked(roomData?.groups_locked ?? false);
    setKoLocked((roomData?.knockout_locked as Record<string, boolean>) ?? {});

    const allKoMatches = (km.data ?? []) as KnockoutMatch[];
    setIsKoPhase(allKoMatches.some((match) => !!(match.team1 && match.team2)));

    const matchesByRound: Record<string, KnockoutMatch[]> = {};
    for (const match of allKoMatches) {
      if (!matchesByRound[match.round]) matchesByRound[match.round] = [];
      matchesByRound[match.round].push(match);
    }
    setKoMatchesByRound(matchesByRound);
    setTournamentComplete(isTournamentComplete(allKoMatches));

    const buckets: Record<string, Record<string, string>> = {};
    for (const p of (bp.data ?? []) as BucketPick[]) {
      if (!buckets[p.user_id]) buckets[p.user_id] = {};
      buckets[p.user_id][p.tier] = p.team;
    }
    setPicksByUser(buckets);

    const preds: Record<string, Record<string, GroupPrediction>> = {};
    for (const p of (gp.data ?? []) as GroupPrediction[]) {
      if (!preds[p.user_id]) preds[p.user_id] = {};
      preds[p.user_id][p.group_letter] = p;
    }
    setPredsByUser(preds);

    const koPreds: Record<string, Record<string, KnockoutPrediction>> = {};
    for (const p of (kp.data ?? []) as KnockoutPrediction[]) {
      if (!koPreds[p.user_id]) koPreds[p.user_id] = {};
      koPreds[p.user_id][p.match_id] = p;
    }
    setKoPredsByUser(koPreds);

    setRows(buildLeaderboard(
      members,
      (bp.data ?? []) as BucketPick[],
      (tp.data ?? []) as TeamProgress[],
      (gp.data ?? []) as GroupPrediction[],
      (gr.data ?? []) as GroupResult[],
      allKoMatches,
      (kp.data ?? []) as KnockoutPrediction[],
    ));
    setLoading(false);
  }, [roomId, supabase]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`room-${roomId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "bucket_picks", filter: `room_id=eq.${roomId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "team_progress", filter: `room_id=eq.${roomId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "group_results", filter: `room_id=eq.${roomId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "knockout_matches", filter: `room_id=eq.${roomId}` }, load)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "rooms", filter: `id=eq.${roomId}` }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load, roomId, supabase]);

  function togglePreview(userId: string, type: PreviewType) {
    setExpandedPreview((prev) => ({
      ...prev,
      [userId]: prev[userId] === type ? null : type,
    }));
  }

  function canSeeGroupPreds(userId: string): boolean {
    if (groupsLocked) return true;
    if (userId === meId) return true;
    if (meIsAdmin) return true;
    return false;
  }

  if (loading) return <p className="text-[var(--muted)]">Caricamento…</p>;

  const leader = rows[0]?.total ?? 0;

  // Absolute standings position (1-based), computed once so numbering stays
  // correct whether or not the podium is skimming the top 3 off the top.
  const rankedRows = rows.map((row, index) => ({ row, position: index + 1 }));
  const tableRows = tournamentComplete ? rankedRows.slice(3) : rankedRows;

  // Knockout CTA: compute missing editable predictions for current user
  const allKoMatches = Object.values(koMatchesByRound).flat();
  const concreteKoMatches = allKoMatches.filter((m) => m.team1 && m.team2);
  const myKoPreds = meId ? koPredsByUser[meId] ?? {} : {};
  const nowTs = Date.now();
  const editableKoMatches = concreteKoMatches.filter((m) => isMatchEditable(m, koLocked, nowTs));
  const missingKoCount = editableKoMatches.filter((m) => !myKoPreds[m.id]?.predicted_winner).length;

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <p className="section-title">Classifica live</p>
        <h2 className="page-title">Classifica</h2>
        <p className="page-sub">Si aggiorna in tempo reale con i risultati.</p>
      </header>

      {/* Knockout CTA */}
      {missingKoCount > 0 && (
        <Link href={`/room/${roomId}/knockout`} className="block card p-4 space-y-2 border border-[var(--gold)]/30">
          <p className="font-bold text-sm">Devi ancora mettere dentro i Knock out!</p>
          <div className="flex items-center justify-between">
            <p className="text-xs text-[var(--muted)]">
              Ti mancano <span className="font-semibold text-[var(--gold)]">{missingKoCount}</span> match
            </p>
            <span className="text-xs text-[var(--gold)] font-medium">Inserisci ora &rarr;</span>
          </div>
        </Link>
      )}

      {!tournamentComplete && (
        <div className="card-flat p-3 text-xs text-[var(--muted)] text-center">
          I punti Bucket saranno assegnati a fine Mondiale.
        </div>
      )}

      {tournamentComplete && rows.length > 0 && <Podium rows={rows} />}

      <div className="space-y-2">
        {tableRows.map(({ row: r, position }) => {
          const isMe = r.userId === meId;
          const pct = leader > 0 ? (r.total / leader) * 100 : 0;
          const preview = expandedPreview[r.userId] ?? null;
          const canSee = canSeeGroupPreds(r.userId);
          const userPreds = predsByUser[r.userId] ?? {};
          const hasPreds = Object.keys(userPreds).length > 0;
          const userKoPreds = koPredsByUser[r.userId] ?? {};

          const mainCtaLabel = isKoPhase
            ? (preview === "knockout" ? "Nascondi Knockout ▲" : "Vedi Knockout ▼")
            : (preview === "groups" ? "Nascondi gironi ▲" : "Vedi gironi ▼");

          return (
            <div key={r.userId}
              className={`card p-3.5 transition ${isMe ? "ring-1 ring-[var(--gold)]" : ""}`}>
              <div className="flex items-center gap-3">
                <div className="w-9 text-center">
                  <div className="text-lg leading-none">{MEDAL[position - 1] ?? <span className="text-[var(--muted)] text-sm">#{position}</span>}</div>
                </div>
                <div className="flex-1 min-w-0">
                  <button
                    onClick={() => togglePreview(r.userId, isKoPhase ? "knockout" : "groups")}
                    className="w-full text-left focus:outline-none"
                    aria-expanded={preview === (isKoPhase ? "knockout" : "groups")}
                  >
                    <div className="flex items-baseline gap-2">
                      <span className="font-semibold truncate">{r.displayName}</span>
                      {isMe && <span className="text-[10px] uppercase tracking-wider text-[var(--gold)]">tu</span>}
                      <span className="ml-auto text-[10px] text-[var(--muted)] shrink-0">
                        {mainCtaLabel}
                      </span>
                    </div>
                  </button>
                  <div className="text-[11px] text-[var(--muted)] mt-0.5 flex gap-2.5">
                    <span><span style={{ color: "var(--t1)" }}>●</span> {tournamentComplete ? `${r.bucket} bucket` : "bucket in attesa"}</span>
                    {isKoPhase ? (
                      <button
                        onClick={() => togglePreview(r.userId, "groups")}
                        className={`inline-flex items-center gap-0.5 underline decoration-dashed cursor-pointer transition-colors ${
                          preview === "groups" ? "text-[var(--grp)]" : "hover:text-[var(--grp)]"
                        }`}
                      >
                        <span style={{ color: "var(--grp)" }}>●</span>&nbsp;{r.groups} gironi
                      </button>
                    ) : (
                      <span><span style={{ color: "var(--grp)" }}>●</span> {r.groups} gironi</span>
                    )}
                    <span><span style={{ color: "var(--ko)" }}>●</span> {r.knockout} ko</span>
                  </div>
                  <div className="progress-bar mt-2">
                    <div style={{ width: `${pct}%` }} />
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-black text-[var(--gold)] leading-none">{r.total}</div>
                  <div className="text-[10px] text-[var(--muted)]">/ {tournamentComplete ? MAX_TOTAL_COMPLETE : MAX_TOTAL_LIVE}</div>
                </div>
              </div>

              {/* Bucket picks — always visible */}
              <div className="mt-3 pt-3 border-t border-[var(--border)] grid grid-cols-3 gap-2">
                {TIER_KEYS.map((tier) => {
                  const team = picksByUser[r.userId]?.[tier];
                  const meta = TIER_META[tier];
                  return (
                    <div key={tier} className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm" aria-hidden>{meta.emoji}</span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[9px] uppercase tracking-wider" style={{ color: meta.color }}>{tier}</div>
                        {team ? (
                          <div className="text-xs font-medium truncate">
                            <span className="mr-1">{FLAGS[team] ?? "🏳️"}</span>{team}
                          </div>
                        ) : (
                          <div className="text-xs text-[var(--muted)] italic">—</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Group predictions preview */}
              {preview === "groups" && (
                <div className="mt-3 pt-3 border-t border-[var(--border)]">
                  <p className="text-[10px] uppercase tracking-wider text-[var(--gold)] mb-2">Pronostici gironi</p>
                  {!canSee ? (
                    <p className="text-xs text-[var(--muted)] italic">Pronostici gironi nascosti fino al lock.</p>
                  ) : !hasPreds ? (
                    <p className="text-xs text-[var(--muted)] italic">Nessun pronostico gironi.</p>
                  ) : (
                    <div className="grid gap-y-1">
                      {GROUP_LETTERS.map((letter) => {
                        const pred = userPreds[letter];
                        return (
                          <div key={letter} className="grid grid-cols-[1.5rem_1fr_1fr] items-center gap-x-2 text-xs">
                            <span className="font-bold text-[var(--gold)]">{letter}</span>
                            {pred ? (
                              <>
                                <div className="flex items-center gap-1 min-w-0">
                                  <span className="text-[10px] text-[var(--muted)] shrink-0">1°</span>
                                  <span className="truncate">{FLAGS[pred.first_place] ?? "🏳️"} {pred.first_place}</span>
                                </div>
                                <div className="flex items-center gap-1 min-w-0">
                                  <span className="text-[10px] text-[var(--muted)] shrink-0">2°</span>
                                  <span className="truncate">{FLAGS[pred.second_place] ?? "🏳️"} {pred.second_place}</span>
                                </div>
                              </>
                            ) : (
                              <span className="col-span-2 text-[var(--muted)] italic">—</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Knockout predictions preview */}
              {preview === "knockout" && (
                <div className="mt-3 pt-3 border-t border-[var(--border)]">
                  <p className="text-[10px] uppercase tracking-wider text-[var(--gold)] mb-2">Pronostici Knockout</p>
                  <KoPreview
                    userId={r.userId}
                    meId={meId}
                    meIsAdmin={meIsAdmin}
                    koMatchesByRound={koMatchesByRound}
                    userKoPreds={userKoPreds}
                    koLocked={koLocked}
                  />
                </div>
              )}
            </div>
          );
        })}
        {rows.length === 0 && (
          <div className="card p-8 text-center text-[var(--muted)]">Nessun membro ancora.</div>
        )}
      </div>

      {tournamentComplete && rows.length > 3 && (
        <div className="card-flat p-4 flex items-center gap-3">
          <span className="text-2xl shrink-0" aria-hidden>🥄</span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-[var(--muted)]">Cucchiaio di legno</p>
            <p className="text-sm font-semibold truncate">{rows[rows.length - 1].displayName}</p>
            <p className="text-[11px] text-[var(--muted)] italic">Ha lottato fino alla fine. Più o meno.</p>
          </div>
          <div className="ml-auto text-right shrink-0">
            <div className="text-xl font-black text-[var(--muted)] leading-none">{rows[rows.length - 1].total}</div>
            <div className="text-[10px] text-[var(--muted)]">punti</div>
          </div>
        </div>
      )}
    </div>
  );
}

const CONFETTI = [
  { left: "6%", top: "12%", color: "var(--gold)", delay: "0s", dur: "8s" },
  { left: "16%", top: "62%", color: "var(--t2)", delay: "1.2s", dur: "9s" },
  { left: "27%", top: "22%", color: "var(--t3)", delay: "2.4s", dur: "7s" },
  { left: "38%", top: "70%", color: "var(--grp)", delay: "0.6s", dur: "10s" },
  { left: "49%", top: "10%", color: "var(--gold-soft)", delay: "3s", dur: "8.5s" },
  { left: "60%", top: "58%", color: "var(--ko)", delay: "1.8s", dur: "9.5s" },
  { left: "71%", top: "18%", color: "var(--t3)", delay: "2.1s", dur: "7.5s" },
  { left: "82%", top: "66%", color: "var(--gold)", delay: "0.9s", dur: "9s" },
  { left: "90%", top: "28%", color: "var(--grp)", delay: "3.6s", dur: "8s" },
  { left: "12%", top: "40%", color: "var(--t2)", delay: "2.7s", dur: "10s" },
  { left: "55%", top: "36%", color: "var(--gold-soft)", delay: "1.5s", dur: "7s" },
  { left: "78%", top: "44%", color: "var(--t3)", delay: "0.3s", dur: "9s" },
];

const PODIUM_META: Record<number, { cls: string; medal: string }> = {
  0: { cls: "podium-gold", medal: "🥇" },
  1: { cls: "podium-silver", medal: "🥈" },
  2: { cls: "podium-bronze", medal: "🥉" },
};

// Visual left-to-right order on the podium: 2nd, 1st (center, raised), 3rd.
const PODIUM_ORDER = [1, 0, 2];

function Podium({ rows }: { rows: ScoreBreakdown[] }) {
  const top = rows.slice(0, 3);
  if (top.length === 0) return null;

  return (
    <div className="card podium-card p-5">
      {CONFETTI.map((c, i) => (
        <span
          key={i}
          className="confetti-piece"
          aria-hidden
          style={{
            left: c.left,
            top: c.top,
            background: c.color,
            animationDelay: c.delay,
            animationDuration: c.dur,
          }}
        />
      ))}

      <div className="relative text-center space-y-0.5 mb-5">
        <p className="section-title">Classifica finale</p>
        <h3 className="text-lg font-bold">Podio finale</h3>
        <p className="page-sub">La Coppa UV WC26 ha i suoi vincitori</p>
      </div>

      <div className="relative grid grid-cols-3 gap-2 sm:gap-3 items-end">
        {PODIUM_ORDER.map((rank) => {
          const r = top[rank];
          if (!r) return <div key={rank} />;
          const meta = PODIUM_META[rank];
          const isFirst = rank === 0;
          return (
            <div
              key={r.userId}
              className={`podium-slot ${meta.cls} px-2 sm:px-3 text-center flex flex-col items-center ${
                isFirst ? "pt-4 pb-5 sm:pt-5" : "pt-3 pb-4"
              }`}
            >
              <div className={isFirst ? "text-4xl leading-none" : "text-3xl leading-none"}>{meta.medal}</div>
              <div className="mt-2 font-semibold text-sm truncate w-full" title={r.displayName}>
                {r.displayName}
              </div>
              <div className={`font-black leading-none mt-1 ${isFirst ? "text-3xl text-[var(--gold)]" : "text-2xl"}`}>
                {r.total}
              </div>
              <div className="text-[9px] uppercase tracking-wider text-[var(--muted)]">punti</div>
              <div className="mt-2 pt-2 border-t border-[var(--border)] w-full text-[10px] text-[var(--muted)] flex flex-col gap-0.5 items-center">
                <span><span style={{ color: "var(--grp)" }}>●</span> {r.groups} gironi</span>
                <span><span style={{ color: "var(--ko)" }}>●</span> {r.knockout} ko</span>
                <span><span style={{ color: "var(--t1)" }}>●</span> {r.bucket} bucket</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function KoPreview({
  userId, meId, meIsAdmin, koMatchesByRound, userKoPreds, koLocked,
}: {
  userId: string;
  meId: string | null;
  meIsAdmin: boolean;
  koMatchesByRound: Record<string, KnockoutMatch[]>;
  userKoPreds: Record<string, KnockoutPrediction>;
  koLocked: Record<string, boolean>;
}) {
  const hasAnyMatches = ROUNDS.some((r) => (koMatchesByRound[r] ?? []).length > 0);

  if (!hasAnyMatches) {
    return <p className="text-xs text-[var(--muted)] italic">Knockout non ancora disponibile.</p>;
  }

  return (
    <div className="space-y-3">
      {ROUNDS.map((round) => {
        const concreteMatches = (koMatchesByRound[round] ?? []).filter(
          (m) => !!(m.team1 && m.team2)
        );
        if (concreteMatches.length === 0) return null;

        const canSee = userId === meId || meIsAdmin || !!koLocked[round];

        return (
          <div key={round}>
            <p className="text-[10px] uppercase tracking-wider text-[var(--muted)] mb-1.5">{ROUND_LABEL[round]}</p>
            {!canSee ? (
              <p className="text-xs text-[var(--muted)] italic">
                Pronostici {ROUND_LABEL[round]} nascosti fino al lock.
              </p>
            ) : (
              <div className="space-y-1.5">
                {concreteMatches.every((m) => !userKoPreds[m.id]) ? (
                  <p className="text-xs text-[var(--muted)] italic">Nessun pronostico per questo turno.</p>
                ) : (
                  concreteMatches.map((m) => {
                    const pred = userKoPreds[m.id];
                    if (!pred) return null;
                    const s1 = pred.predicted_team1_score;
                    const s2 = pred.predicted_team2_score;
                    const hasScore = s1 !== null && s2 !== null;
                    return (
                      <div key={m.id} className="text-xs flex flex-wrap items-center gap-x-1 gap-y-0.5 min-w-0">
                        <span className="truncate" style={{ maxWidth: "5.5rem" }}>
                          {FLAGS[m.team1] ?? "🏳️"} {m.team1}
                        </span>
                        <span className="text-[var(--muted)] shrink-0 tabular-nums">
                          {hasScore ? `${s1}–${s2}` : "–"}
                        </span>
                        <span className="truncate" style={{ maxWidth: "5.5rem" }}>
                          {FLAGS[m.team2] ?? "🏳️"} {m.team2}
                        </span>
                        <span className="text-[var(--muted)] shrink-0">· Passa</span>
                        <span className="text-[var(--gold)] font-medium truncate" style={{ maxWidth: "6rem" }}>
                          {FLAGS[pred.predicted_winner] ?? "🏳️"} {pred.predicted_winner}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
