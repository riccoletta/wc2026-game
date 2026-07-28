"use client";
import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { ROUNDS, ROUND_LABEL, FLAGS, ROUND_ORDER } from "@/lib/constants";
import { isMatchEditable, isMatchLocked, scoreKnockoutMatch } from "@/lib/knockout-helpers";
import type { KnockoutMatch } from "@/lib/types";

type PredData = {
  predicted_winner: string;
  predicted_team1_score: number | null;
  predicted_team2_score: number | null;
};

type OtherPred = PredData & { user_id: string };
type MemberInfo = { user_id: string; display_name: string };

type MatchSaveStatus = "idle" | "saving" | "saved" | "error";
type RoundFilter = "all" | (typeof ROUNDS)[number];

function sortMatches(matches: KnockoutMatch[]): KnockoutMatch[] {
  return [...matches].sort((a, b) => {
    if (a.kickoff_at && b.kickoff_at) return a.kickoff_at.localeCompare(b.kickoff_at);
    if (a.kickoff_at && !b.kickoff_at) return -1;
    if (!a.kickoff_at && b.kickoff_at) return 1;
    const ro = (ROUND_ORDER[a.round] ?? 0) - (ROUND_ORDER[b.round] ?? 0);
    if (ro !== 0) return ro;
    return (a.match_order ?? 0) - (b.match_order ?? 0);
  });
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "short" });
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

function fmtDateTime(iso: string): string {
  return `${fmtDate(iso)} · ${fmtTime(iso)}`;
}

export default function KnockoutPage() {
  const supabase = createClient();
  const { roomId } = useParams<{ roomId: string }>();

  const [allMatches, setAllMatches] = useState<KnockoutMatch[]>([]);
  const [preds, setPreds] = useState<Record<string, PredData>>({});
  const [otherPreds, setOtherPreds] = useState<Record<string, OtherPred[]>>({});
  const [members, setMembers] = useState<MemberInfo[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [locks, setLocks] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStartMatchId, setWizardStartMatchId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Record<string, { saved: number; total: number }> | null>(null);
  const [roundFilter, setRoundFilter] = useState<RoundFilter>("all");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    setUserId(user.id);

    const [roomRes, matchRes, membersRes] = await Promise.all([
      supabase.from("rooms").select("knockout_locked").eq("id", roomId).single(),
      supabase.from("knockout_matches").select("*").eq("room_id", roomId).order("match_order"),
      supabase.from("room_members").select("user_id,display_name").eq("room_id", roomId),
    ]);

    setLocks((roomRes.data?.knockout_locked as Record<string, boolean>) ?? {});
    setMembers((membersRes.data ?? []) as MemberInfo[]);
    const ms = (matchRes.data ?? []) as KnockoutMatch[];
    setAllMatches(ms);

    if (ms.length > 0) {
      const ids = ms.map((m) => m.id);
      const [ownRes, allRes] = await Promise.all([
        supabase
          .from("knockout_predictions")
          .select("match_id,predicted_winner,predicted_team1_score,predicted_team2_score")
          .eq("room_id", roomId)
          .eq("user_id", user.id)
          .in("match_id", ids),
        supabase
          .from("knockout_predictions")
          .select("match_id,user_id,predicted_winner,predicted_team1_score,predicted_team2_score")
          .eq("room_id", roomId)
          .neq("user_id", user.id)
          .in("match_id", ids),
      ]);

      const predMap: Record<string, PredData> = {};
      for (const p of ownRes.data ?? []) {
        predMap[p.match_id] = {
          predicted_winner: p.predicted_winner,
          predicted_team1_score: p.predicted_team1_score,
          predicted_team2_score: p.predicted_team2_score,
        };
      }
      setPreds(predMap);

      const othersMap: Record<string, OtherPred[]> = {};
      for (const p of allRes.data ?? []) {
        (othersMap[p.match_id] ??= []).push({
          user_id: p.user_id,
          predicted_winner: p.predicted_winner,
          predicted_team1_score: p.predicted_team1_score,
          predicted_team2_score: p.predicted_team2_score,
        });
      }
      setOtherPreds(othersMap);
    }

    setLoading(false);
  }, [roomId, supabase]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const ch = supabase
      .channel(`ko-page-${roomId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "rooms", filter: `id=eq.${roomId}` },
        (payload) => {
          const next = payload.new as { knockout_locked?: Record<string, boolean> };
          if (next.knockout_locked) setLocks(next.knockout_locked);
        })
      .on("postgres_changes", { event: "*", schema: "public", table: "knockout_matches", filter: `room_id=eq.${roomId}` }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [roomId, supabase, load]);

  const concreteMatches = useMemo(() => allMatches.filter((m) => m.team1 && m.team2), [allMatches]);
  const editableMatches = useMemo(() => concreteMatches.filter((m) => isMatchEditable(m, locks, now)), [concreteMatches, locks, now]);
  const missingEditableCount = editableMatches.filter((m) => !preds[m.id]?.predicted_winner).length;
  const predictedCount = concreteMatches.filter((m) => preds[m.id]?.predicted_winner).length;

  const activeRounds = useMemo(() => {
    const set = new Set(concreteMatches.map((m) => m.round));
    return ROUNDS.filter((r) => set.has(r));
  }, [concreteMatches]);

  const filteredMatches = useMemo(() => {
    const ms = roundFilter === "all" ? concreteMatches : concreteMatches.filter((m) => m.round === roundFilter);
    return sortMatches(ms);
  }, [concreteMatches, roundFilter]);

  const futureRoundsExist = allMatches.some((m) => !m.team1 || !m.team2);

  function handlePredUpdate(matchId: string, pred: PredData) {
    setPreds((prev) => ({ ...prev, [matchId]: pred }));
  }

  function handleWizardClose() {
    setWizardOpen(false);
    setWizardStartMatchId(null);
    const breakdown: Record<string, { saved: number; total: number }> = {};
    for (const r of ROUNDS) {
      const roundMs = concreteMatches.filter((m) => m.round === r);
      if (roundMs.length === 0) continue;
      const saved = roundMs.filter((m) => preds[m.id]?.predicted_winner).length;
      breakdown[r] = { saved, total: roundMs.length };
    }
    if (Object.values(breakdown).some((v) => v.saved > 0)) {
      setConfirmation(breakdown);
    }
  }

  if (loading) return <p className="text-[var(--muted)]">Caricamento...</p>;

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <p className="section-title">Gioco 2B</p>
        <h2 className="page-title">Knockout</h2>
        <p className="page-sub">
          Risultato esatto <span className="text-[var(--gold)] font-semibold">+3 pt</span> ·
          Diff reti giusta <span className="text-[var(--gold)] font-semibold">+2 pt</span> ·
          Solo vincitore <span className="text-[var(--gold)] font-semibold">+1 pt</span>.
          Max <span className="text-[var(--gold)] font-semibold">93 pt</span>.
        </p>
      </header>

      {/* Confirmation after modal close */}
      {confirmation && (
        <ConfirmationCard
          breakdown={confirmation}
          onDismiss={() => setConfirmation(null)}
        />
      )}

      {/* No knockout matches at all */}
      {allMatches.length === 0 && (
        <div className="card p-6 text-center space-y-2">
          <p className="font-semibold text-lg">Knockout non ancora disponibili</p>
          <p className="text-sm text-[var(--muted)]">
            I match compariranno qui quando saranno definiti dalla sync API o dall'admin.
          </p>
        </div>
      )}

      {/* Matches exist but none have concrete teams */}
      {allMatches.length > 0 && concreteMatches.length === 0 && (
        <div className="card p-6 text-center space-y-2">
          <p className="font-semibold text-lg">Knockout non ancora disponibili</p>
          <p className="text-sm text-[var(--muted)]">
            I match successivi si sbloccheranno quando saranno definite le squadre.
          </p>
        </div>
      )}

      {/* CTA Banner */}
      {concreteMatches.length > 0 && missingEditableCount > 0 && !confirmation && (
        <div className="card p-5 space-y-3 border border-[var(--gold)]/30">
          <div>
            <p className="font-bold text-lg leading-tight">Devi ancora mettere dentro i Knock out!</p>
            <p className="text-sm text-[var(--muted)] mt-1">
              Inserisci i risultati previsti delle partite disponibili. Puoi modificarli finché ogni partita non chiude.
            </p>
          </div>
          <div className="flex items-center justify-between">
            <div className="text-sm">
              <span className="text-[var(--gold)] font-bold">{predictedCount}/{concreteMatches.length}</span>
              <span className="text-[var(--muted)]"> prediction inserite</span>
              <br />
              <span className="text-[var(--muted)]">Ti mancano <span className="font-semibold text-[var(--ink)]">{missingEditableCount}</span> match</span>
            </div>
            <button
              className="btn px-5 py-2.5 text-sm font-semibold"
              onClick={() => { setConfirmation(null); setWizardStartMatchId(null); setWizardOpen(true); }}
            >
              Inserisci ora
            </button>
          </div>
        </div>
      )}

      {/* All editable predictions done */}
      {concreteMatches.length > 0 && missingEditableCount === 0 && !confirmation && (
        <div className="card p-4 text-center space-y-1">
          <p className="text-sm text-emerald-400 font-medium">Nessuna prediction mancante.</p>
          <p className="text-xs text-[var(--muted)]">
            <span className="text-[var(--gold)] font-bold">{predictedCount}/{concreteMatches.length}</span> inseriti.
            {editableMatches.length > 0 && (
              <button
                className="ml-2 underline text-[var(--gold)]"
                onClick={() => { setWizardStartMatchId(editableMatches[0]?.id ?? null); setConfirmation(null); setWizardOpen(true); }}
              >
                Modifica
              </button>
            )}
          </p>
        </div>
      )}

      {/* Future teams banner */}
      {futureRoundsExist && concreteMatches.length > 0 && (
        <div className="card p-3 text-xs text-[var(--muted)]">
          I match successivi si sbloccheranno quando saranno definite le squadre.
        </div>
      )}

      {/* Summary View */}
      {concreteMatches.length > 0 && (
        <>
          {/* Round tabs */}
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4">
            <button
              onClick={() => setRoundFilter("all")}
              className={`tier-pill whitespace-nowrap ${roundFilter === "all" ? "active t1" : ""}`}
              style={roundFilter === "all" ? {} : { color: "var(--ink)" }}
            >
              Tutti
            </button>
            {activeRounds.map((r) => (
              <button
                key={r}
                onClick={() => setRoundFilter(r)}
                className={`tier-pill whitespace-nowrap ${roundFilter === r ? "active t1" : ""}`}
                style={roundFilter === r ? {} : { color: "var(--ink)" }}
              >
                {ROUND_LABEL[r]}
              </button>
            ))}
          </div>

          {/* Progress */}
          <div className="text-right">
            <div className="text-xs text-[var(--muted)]">inseriti</div>
            <div className="font-bold">
              <span className="text-[var(--gold)]">{predictedCount}</span> / {concreteMatches.length}
            </div>
          </div>

          {/* Match list */}
          <div className="space-y-3">
            {filteredMatches.map((m) => (
              <SummaryMatchCard
                key={m.id}
                match={m}
                pred={preds[m.id]}
                otherPreds={otherPreds[m.id] ?? []}
                members={members}
                editable={isMatchEditable(m, locks, now)}
                locked={isMatchLocked(m, locks, now)}
                now={now}
                locks={locks}
                onEdit={() => { setWizardStartMatchId(m.id); setConfirmation(null); setWizardOpen(true); }}
              />
            ))}
            {filteredMatches.length === 0 && (
              <div className="card p-6 text-center text-[var(--muted)]">
                Nessuna partita in questo turno.
              </div>
            )}
          </div>
        </>
      )}

      {/* Wizard */}
      {wizardOpen && userId && (
        <KnockoutWizard
          matches={sortMatches(concreteMatches)}
          preds={preds}
          locks={locks}
          now={now}
          userId={userId}
          roomId={roomId}
          supabase={supabase}
          startMatchId={wizardStartMatchId}
          onPredUpdate={handlePredUpdate}
          onClose={handleWizardClose}
        />
      )}
    </div>
  );
}

/* ─── Summary match card ────────────────────────────────────────────── */

function SummaryMatchCard({
  match, pred, otherPreds, members, editable, locked, now, locks, onEdit,
}: {
  match: KnockoutMatch;
  pred: PredData | undefined;
  otherPreds: OtherPred[];
  members: MemberInfo[];
  editable: boolean;
  locked: boolean;
  now: number;
  locks: Record<string, boolean>;
  onEdit: () => void;
}) {
  const [othersOpen, setOthersOpen] = useState(false);
  const finished = match.winner != null;
  const points = pred ? scoreKnockoutMatch(pred, match) : null;

  const memberMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const mem of members) m[mem.user_id] = mem.display_name;
    return m;
  }, [members]);

  return (
    <section className="card p-4 space-y-2">
      <div className="flex justify-between items-center text-xs">
        <div className="flex items-center gap-2">
          <span className="text-[var(--muted)]">{ROUND_LABEL[match.round] ?? match.round}</span>
          {match.kickoff_at && (
            <span className="text-[var(--muted)]">{fmtDateTime(match.kickoff_at)}</span>
          )}
        </div>
        <MatchStatusBadge match={match} editable={editable} now={now} locks={locks} />
      </div>

      {/* Teams + official result */}
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0 text-right">
          <span className="text-sm">{FLAGS[match.team1] ?? "?"} {match.team1}</span>
        </div>
        <div className="text-center shrink-0">
          {finished ? (
            <span className="text-sm font-bold tabular-nums">{match.team1_score} – {match.team2_score}</span>
          ) : (
            <span className="text-xs text-[var(--muted)]">vs</span>
          )}
        </div>
        <div className="flex-1 min-w-0">
          <span className="text-sm">{FLAGS[match.team2] ?? "?"} {match.team2}</span>
        </div>
      </div>

      {/* User prediction */}
      {pred?.predicted_winner && (
        <div className="flex items-center justify-between text-xs border-t border-[var(--border)] pt-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--muted)]">Tuo:</span>
            {pred.predicted_team1_score != null && pred.predicted_team2_score != null ? (
              <span className="tabular-nums">
                {pred.predicted_team1_score} – {pred.predicted_team2_score}
              </span>
            ) : null}
            <span className="text-[var(--gold)]">
              {FLAGS[pred.predicted_winner] ?? "?"} {pred.predicted_winner}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {points !== null && (
              <span className={`font-bold ${points >= 3 ? "text-emerald-400" : points >= 1 ? "text-[var(--gold)]" : "text-[var(--muted)]"}`}>
                {points} pt
              </span>
            )}
            {editable && (
              <button onClick={onEdit} className="text-[var(--gold)] underline">
                modifica
              </button>
            )}
          </div>
        </div>
      )}

      {/* No prediction yet */}
      {!pred?.predicted_winner && (
        <div className="flex items-center justify-between text-xs border-t border-[var(--border)] pt-2">
          <span className="text-[var(--muted)] italic">Nessun pronostico</span>
          {editable && (
            <button onClick={onEdit} className="text-[var(--gold)] underline">
              inserisci
            </button>
          )}
        </div>
      )}

      {/* Official winner badge */}
      {finished && (
        <div className="text-xs text-emerald-300">
          Passa: {FLAGS[match.winner!] ?? "?"} {match.winner}
        </div>
      )}

      {/* Others' predictions — only when locked */}
      {locked ? (
        otherPreds.length > 0 ? (
          <div className="border-t border-[var(--border)] pt-2">
            <button
              onClick={() => setOthersOpen((o) => !o)}
              className="flex items-center justify-between w-full text-xs text-[var(--muted)] hover:text-[var(--ink)] transition-colors"
            >
              <span>Prediction degli altri ({otherPreds.length})</span>
              <span className="text-[10px]">{othersOpen ? "▲" : "▼"}</span>
            </button>
            {othersOpen && (
              <div className="mt-2 space-y-1.5">
                {otherPreds.map((op) => {
                  const opPoints = scoreKnockoutMatch(op, match);
                  const isDraw = op.predicted_team1_score != null && op.predicted_team2_score != null
                    && op.predicted_team1_score === op.predicted_team2_score;
                  return (
                    <div key={op.user_id} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-medium truncate max-w-[100px]">
                          {memberMap[op.user_id] ?? "?"}
                        </span>
                        {op.predicted_team1_score != null && op.predicted_team2_score != null && (
                          <span className="tabular-nums text-[var(--muted)]">
                            {op.predicted_team1_score}–{op.predicted_team2_score}
                          </span>
                        )}
                        <span className="text-[var(--gold)]">
                          {FLAGS[op.predicted_winner] ?? "?"} {op.predicted_winner}
                        </span>
                        {isDraw && (
                          <span className="text-[var(--muted)]">(rigori)</span>
                        )}
                      </div>
                      <div className="shrink-0 ml-2">
                        {opPoints !== null ? (
                          <span className={`font-bold ${opPoints >= 3 ? "text-emerald-400" : opPoints >= 1 ? "text-[var(--gold)]" : "text-[var(--muted)]"}`}>
                            {opPoints} pt
                          </span>
                        ) : (
                          <span className="text-[var(--muted)] italic">in attesa</span>
                        )}
                      </div>
                    </div>
                  );
                })}
                {!finished && (
                  <p className="text-[10px] text-[var(--muted)] italic mt-1">
                    Risultato non ancora disponibile.
                  </p>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="border-t border-[var(--border)] pt-2">
            <p className="text-[10px] text-[var(--muted)] italic">
              Nessun altro ha inserito una prediction per questo match.
            </p>
          </div>
        )
      ) : (
        <div className="border-t border-[var(--border)] pt-2">
          <p className="text-[10px] text-[var(--muted)] italic">
            Le prediction degli altri saranno visibili quando il match chiude.
          </p>
        </div>
      )}
    </section>
  );
}

/* ─── Match status badge ────────────────────────────────────────────── */

function MatchStatusBadge({
  match, editable, now, locks,
}: {
  match: KnockoutMatch;
  editable: boolean;
  now: number;
  locks: Record<string, boolean>;
}) {
  if (match.winner) {
    return <span className="text-emerald-400 text-[10px] font-medium uppercase">Risultato</span>;
  }
  if (locks[match.round]) {
    return <span className="text-[var(--gold)] text-[10px] font-medium uppercase">Chiuso</span>;
  }
  if (match.kickoff_at) {
    const deadline = new Date(match.kickoff_at).getTime() - 60 * 60 * 1000;
    if (now >= deadline) {
      return <span className="text-[var(--gold)] text-[10px] font-medium uppercase">Chiuso</span>;
    }
    return (
      <span className="text-[var(--muted)] text-[10px]">
        Chiude alle {fmtTime(new Date(deadline).toISOString())}
      </span>
    );
  }
  if (!editable) {
    return <span className="text-[var(--gold)] text-[10px] font-medium uppercase">Chiuso</span>;
  }
  return <span className="text-[var(--muted)] text-[10px] font-medium uppercase">Aperto</span>;
}

/* ─── Confirmation card ─────────────────────────────────────────────── */

function ConfirmationCard({
  breakdown,
  onDismiss,
}: {
  breakdown: Record<string, { saved: number; total: number }>;
  onDismiss: () => void;
}) {
  const totalSaved = Object.values(breakdown).reduce((a, v) => a + v.saved, 0);

  return (
    <div className="card p-5 space-y-3 border border-emerald-400/30">
      <div>
        <p className="font-bold text-lg text-emerald-400">Knockout salvati!</p>
        <p className="text-sm text-[var(--muted)] mt-1">
          Hai inserito {totalSaved} risultati. Puoi modificarli finché le partite non vengono
          bloccate 1h prima del calcio d'inizio.
        </p>
      </div>
      <div className="space-y-1">
        {ROUNDS.map((r) => {
          const info = breakdown[r];
          if (!info) return null;
          return (
            <div key={r} className="flex justify-between text-sm">
              <span>{ROUND_LABEL[r]}</span>
              <span className="text-[var(--muted)]">
                <span className={info.saved === info.total ? "text-emerald-400" : "text-[var(--gold)]"}>
                  {info.saved}
                </span>
                /{info.total} inserit{info.total === 1 ? "o" : "i"}
              </span>
            </div>
          );
        })}
      </div>
      <button className="btn-ghost w-full" onClick={onDismiss}>
        Chiudi
      </button>
    </div>
  );
}

/* ─── Knockout wizard (card-by-card) ───────────────────────────────── */

function KnockoutWizard({
  matches, preds, locks, now, userId, roomId, supabase, startMatchId, onPredUpdate, onClose,
}: {
  matches: KnockoutMatch[];
  preds: Record<string, PredData>;
  locks: Record<string, boolean>;
  now: number;
  userId: string;
  roomId: string;
  supabase: ReturnType<typeof createClient>;
  startMatchId: string | null;
  onPredUpdate: (matchId: string, pred: PredData) => void;
  onClose: () => void;
}) {
  const [{ wizardMatches, initialIndex }] = useState(() => {
    const editable = matches.filter((m) => isMatchEditable(m, locks, now));
    const list = startMatchId
      ? editable
      : editable.filter((m) => !preds[m.id]?.predicted_winner);
    const idx = startMatchId ? Math.max(0, list.findIndex((m) => m.id === startMatchId)) : 0;
    return { wizardMatches: list, initialIndex: idx };
  });

  const totalMatches = wizardMatches.length;
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [showSummary, setShowSummary] = useState(false);
  const [showReview, setShowReview] = useState(false);
  const [saveStatuses, setSaveStatuses] = useState<Record<string, MatchSaveStatus>>({});
  const [savedInSession, setSavedInSession] = useState(new Set<string>());
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;

  const [localEdits, setLocalEdits] = useState<Record<string, { s1: string; s2: string; winner: string }>>(() => {
    const init: Record<string, { s1: string; s2: string; winner: string }> = {};
    for (const m of wizardMatches) {
      const p = preds[m.id];
      init[m.id] = {
        s1: p?.predicted_team1_score != null ? String(p.predicted_team1_score) : "",
        s2: p?.predicted_team2_score != null ? String(p.predicted_team2_score) : "",
        winner: p?.predicted_winner ?? "",
      };
    }
    return init;
  });

  const currentMatch = wizardMatches[currentIndex];
  const currentEdit = currentMatch
    ? (localEdits[currentMatch.id] ?? { s1: "", s2: "", winner: "" })
    : { s1: "", s2: "", winner: "" };
  const currentStatus = currentMatch ? (saveStatuses[currentMatch.id] ?? "idle") : "idle";
  const currentEditable = currentMatch ? isMatchEditable(currentMatch, locks, now) : false;

  useEffect(() => {
    if (currentMatch && !isMatchEditable(currentMatch, locks, now) && !showSummary && !showReview) {
      const timer = setTimeout(() => {
        if (currentIndexRef.current < totalMatches - 1) {
          setCurrentIndex((i) => i + 1);
        } else {
          setShowSummary(true);
        }
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [currentIndex, currentMatch, locks, now, showSummary, totalMatches]);

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, []);

  function advanceAfterSave(matchId: string) {
    setTimeout(() => {
      if (wizardMatches[currentIndexRef.current]?.id !== matchId) return;
      if (currentIndexRef.current < totalMatches - 1) {
        setCurrentIndex((i) => i + 1);
      } else {
        setShowSummary(true);
      }
    }, 900);
  }

  async function upsertPred(matchId: string, winner: string, s1: string, s2: string) {
    const s1n = s1 !== "" ? parseInt(s1, 10) : null;
    const s2n = s2 !== "" ? parseInt(s2, 10) : null;
    setSaveStatuses((s) => ({ ...s, [matchId]: "saving" }));

    const { error } = await supabase.from("knockout_predictions").upsert(
      {
        room_id: roomId,
        user_id: userId,
        match_id: matchId,
        predicted_winner: winner,
        predicted_team1_score: isNaN(s1n!) ? null : s1n,
        predicted_team2_score: isNaN(s2n!) ? null : s2n,
      },
      { onConflict: "room_id,user_id,match_id" },
    );

    if (error) {
      setSaveStatuses((s) => ({ ...s, [matchId]: "error" }));
      setTimeout(() => setSaveStatuses((s) => ({ ...s, [matchId]: "idle" })), 3000);
      return;
    }

    onPredUpdate(matchId, {
      predicted_winner: winner,
      predicted_team1_score: isNaN(s1n!) ? null : s1n,
      predicted_team2_score: isNaN(s2n!) ? null : s2n,
    });
    setSaveStatuses((s) => ({ ...s, [matchId]: "saved" }));
    setSavedInSession((prev) => new Set(prev).add(matchId));
    advanceAfterSave(matchId);
  }

  function handleScoreChange(field: "s1" | "s2", value: string) {
    if (!currentMatch) return;
    const matchId = currentMatch.id;
    const edit = { ...currentEdit, [field]: value };

    const s1n = edit.s1 !== "" ? parseInt(edit.s1, 10) : NaN;
    const s2n = edit.s2 !== "" ? parseInt(edit.s2, 10) : NaN;
    const bothFilled = !isNaN(s1n) && !isNaN(s2n);

    if (bothFilled) {
      if (s1n > s2n) {
        edit.winner = currentMatch.team1;
      } else if (s2n > s1n) {
        edit.winner = currentMatch.team2;
      } else {
        edit.winner = "";
      }
    } else {
      edit.winner = "";
    }

    setLocalEdits((s) => ({ ...s, [matchId]: edit }));

    if (bothFilled && edit.winner) {
      upsertPred(matchId, edit.winner, edit.s1, edit.s2);
    }
  }

  function handlePenaltyWinner(team: string) {
    if (!currentMatch) return;
    const matchId = currentMatch.id;
    const edit = { ...currentEdit, winner: team };
    setLocalEdits((s) => ({ ...s, [matchId]: edit }));
    upsertPred(matchId, team, edit.s1, edit.s2);
  }

  function goBack() {
    if (currentIndex > 0) setCurrentIndex((i) => i - 1);
  }

  function skip() {
    if (currentIndex < totalMatches - 1) {
      setCurrentIndex((i) => i + 1);
    } else {
      setShowSummary(true);
    }
  }

  if (totalMatches === 0) {
    return (
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
        <div className="absolute inset-0 bg-black/70" onClick={onClose} />
        <div className="relative w-full sm:max-w-lg bg-[var(--bg)] rounded-t-2xl sm:rounded-2xl p-6 text-center space-y-4">
          <p className="font-bold text-lg">Hai già inserito tutte le prediction disponibili.</p>
          <p className="text-sm text-[var(--muted)]">
            Puoi modificare i pronostici dalla pagina riepilogo.
          </p>
          <button className="btn w-full py-3 text-sm font-semibold" onClick={onClose}>
            Chiudi
          </button>
        </div>
      </div>
    );
  }

  if (showSummary) {
    const completedCount = wizardMatches.filter((m) => preds[m.id]?.predicted_winner).length;
    const missingCount = totalMatches - completedCount;

    return (
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
        <div className="absolute inset-0 bg-black/70" onClick={onClose} />
        <div className="relative w-full sm:max-w-lg bg-[var(--bg)] rounded-t-2xl sm:rounded-2xl p-6 space-y-4">
          <p className="font-bold text-xl text-emerald-400">Knockout salvati!</p>
          <p className="text-sm text-[var(--muted)]">
            Hai inserito <span className="font-semibold text-[var(--ink)]">{completedCount}</span> prediction
            su <span className="font-semibold text-[var(--ink)]">{totalMatches}</span> disponibili.
          </p>
          {missingCount > 0 && (
            <p className="text-sm text-[var(--gold)]">
              Te ne mancano <span className="font-semibold">{missingCount}</span>.
            </p>
          )}
          <div className="space-y-2">
            <button
              className="btn-ghost w-full py-3 text-sm"
              onClick={() => { setShowSummary(false); setShowReview(true); }}
            >
              Rivedi predictions
            </button>
            <button className="btn w-full py-3 text-sm font-semibold" onClick={onClose}>
              Chiudi
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (showReview) {
    const grouped: Record<string, KnockoutMatch[]> = {};
    for (const m of wizardMatches) {
      (grouped[m.round] ??= []).push(m);
    }

    return (
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
        <div className="absolute inset-0 bg-black/70" onClick={onClose} />
        <div className="relative w-full sm:max-w-lg bg-[var(--bg)] rounded-t-2xl sm:rounded-2xl flex flex-col max-h-[85vh]">
          <div className="p-4 pb-3 border-b border-[var(--border)] shrink-0 flex justify-between items-center">
            <p className="font-bold text-lg">Riepilogo predictions</p>
            <button onClick={onClose} className="text-[var(--muted)] text-xl leading-none p-1 -mr-1">
              &times;
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {ROUNDS.map((r) => {
              const ms = grouped[r];
              if (!ms?.length) return null;
              return (
                <div key={r} className="space-y-2">
                  <p className="text-xs text-[var(--muted)] uppercase tracking-wide font-medium">
                    {ROUND_LABEL[r]}
                  </p>
                  {ms.map((m) => {
                    const p = preds[m.id];
                    const hasPred = !!p?.predicted_winner;
                    return (
                      <div
                        key={m.id}
                        className="flex items-center justify-between py-2 border-b border-[var(--border)] last:border-0"
                      >
                        <div className="flex items-center gap-2 text-sm min-w-0">
                          <span>{FLAGS[m.team1] ?? "?"}</span>
                          <span className="truncate">{m.team1}</span>
                          <span className="text-[var(--muted)]">vs</span>
                          <span>{FLAGS[m.team2] ?? "?"}</span>
                          <span className="truncate">{m.team2}</span>
                        </div>
                        <div className="shrink-0 ml-3 text-right">
                          {hasPred ? (
                            <span className="text-xs tabular-nums">
                              {p.predicted_team1_score != null && p.predicted_team2_score != null
                                ? `${p.predicted_team1_score}–${p.predicted_team2_score} `
                                : ""}
                              <span className="text-[var(--gold)]">
                                {FLAGS[p.predicted_winner] ?? "?"} {p.predicted_winner}
                              </span>
                            </span>
                          ) : (
                            <span className="text-xs text-[var(--muted)] italic">—</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>

          <div className="p-4 pt-3 border-t border-[var(--border)] shrink-0 space-y-2">
            <button
              className="btn-ghost w-full py-3 text-sm"
              onClick={() => { setShowReview(false); setCurrentIndex(0); }}
            >
              Modifica
            </button>
            <button className="btn w-full py-3 text-sm font-semibold" onClick={onClose}>
              Chiudi
            </button>
          </div>
        </div>
      </div>
    );
  }

  const s1n = currentEdit.s1 !== "" ? parseInt(currentEdit.s1, 10) : NaN;
  const s2n = currentEdit.s2 !== "" ? parseInt(currentEdit.s2, 10) : NaN;
  const bothFilled = !isNaN(s1n) && !isNaN(s2n);
  const isDraw = bothFilled && s1n === s2n;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/70" onClick={onClose} />
      <div className="relative w-full sm:max-w-lg bg-[var(--bg)] rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden">
        {/* Header with progress */}
        <div className="p-4 pb-3 border-b border-[var(--border)] shrink-0">
          <div className="flex justify-between items-center mb-3">
            <span className="text-sm font-medium">
              Match <span className="text-[var(--gold)]">{currentIndex + 1}</span> di {totalMatches}
            </span>
            <button onClick={onClose} className="text-[var(--muted)] text-xl leading-none p-1 -mr-1">
              &times;
            </button>
          </div>
          <div className="w-full h-1.5 bg-[var(--border)] rounded-full overflow-hidden">
            <div
              className="h-full bg-[var(--gold)] rounded-full transition-all duration-300"
              style={{ width: `${((currentIndex + 1) / totalMatches) * 100}%` }}
            />
          </div>
        </div>

        {/* Card content */}
        <div className="flex-1 p-5 space-y-5">
          <div className="text-center space-y-1">
            <p className="text-xs text-[var(--muted)] uppercase tracking-wide">
              {ROUND_LABEL[currentMatch.round] ?? currentMatch.round}
            </p>
            {currentMatch.kickoff_at && (
              <p className="text-xs text-[var(--muted)]">{fmtDateTime(currentMatch.kickoff_at)}</p>
            )}
          </div>

          {!currentEditable && (
            <div className="card p-3 text-center text-sm text-[var(--gold)] border border-[var(--gold)]/30">
              Questa partita è stata chiusa. Passaggio automatico…
            </div>
          )}

          {currentEditable && (
            <>
              <div className="flex items-center gap-3 justify-center">
                <div className="text-center flex-1 min-w-0">
                  <p className="text-3xl">{FLAGS[currentMatch.team1] ?? "?"}</p>
                  <p className="text-sm font-medium mt-1 truncate">{currentMatch.team1}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min="0"
                    max="99"
                    inputMode="numeric"
                    className="input w-16 h-16 text-center text-2xl font-bold px-1 rounded-xl"
                    value={currentEdit.s1}
                    onChange={(e) => handleScoreChange("s1", e.target.value)}
                    placeholder="–"
                  />
                  <span className="text-[var(--muted)] text-xl font-bold">:</span>
                  <input
                    type="number"
                    min="0"
                    max="99"
                    inputMode="numeric"
                    className="input w-16 h-16 text-center text-2xl font-bold px-1 rounded-xl"
                    value={currentEdit.s2}
                    onChange={(e) => handleScoreChange("s2", e.target.value)}
                    placeholder="–"
                  />
                </div>
                <div className="text-center flex-1 min-w-0">
                  <p className="text-3xl">{FLAGS[currentMatch.team2] ?? "?"}</p>
                  <p className="text-sm font-medium mt-1 truncate">{currentMatch.team2}</p>
                </div>
              </div>

              {isDraw && (
                <div className="space-y-2">
                  <p className="text-xs text-[var(--gold)] text-center font-medium">
                    Chi passa ai rigori?
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => handlePenaltyWinner(currentMatch.team1)}
                      className={`py-3 px-3 rounded-lg text-sm font-medium transition border ${
                        currentEdit.winner === currentMatch.team1
                          ? "border-[var(--gold)] bg-[var(--gold)]/10 text-[var(--gold)]"
                          : "border-[var(--border)] text-[var(--ink)]"
                      }`}
                    >
                      {FLAGS[currentMatch.team1] ?? "?"} {currentMatch.team1}
                    </button>
                    <button
                      onClick={() => handlePenaltyWinner(currentMatch.team2)}
                      className={`py-3 px-3 rounded-lg text-sm font-medium transition border ${
                        currentEdit.winner === currentMatch.team2
                          ? "border-[var(--gold)] bg-[var(--gold)]/10 text-[var(--gold)]"
                          : "border-[var(--border)] text-[var(--ink)]"
                      }`}
                    >
                      {FLAGS[currentMatch.team2] ?? "?"} {currentMatch.team2}
                    </button>
                  </div>
                </div>
              )}

              {currentEdit.winner && !isDraw && (
                <p className="text-xs text-[var(--muted)] text-center">
                  Passa: <span className="text-[var(--gold)]">{FLAGS[currentEdit.winner] ?? "?"} {currentEdit.winner}</span>
                </p>
              )}
            </>
          )}

          <div className="text-center min-h-[24px]">
            {currentStatus === "saving" && (
              <p className="text-sm text-[var(--muted)]">Salvataggio…</p>
            )}
            {currentStatus === "saved" && (
              <p className="text-sm text-emerald-400 font-medium">Salvato</p>
            )}
            {currentStatus === "error" && (
              <p className="text-sm text-red-400 font-medium">Errore, riprova</p>
            )}
          </div>
        </div>

        {/* Footer navigation */}
        <div className="p-4 pt-3 border-t border-[var(--border)] shrink-0">
          <div className="flex gap-3">
            {currentIndex > 0 ? (
              <button className="btn-ghost flex-1 py-3 text-sm" onClick={goBack}>
                Indietro
              </button>
            ) : (
              <button className="btn-ghost flex-1 py-3 text-sm" onClick={onClose}>
                Chiudi
              </button>
            )}
            <button className="btn-ghost flex-1 py-3 text-sm" onClick={skip}>
              Salta per ora
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
