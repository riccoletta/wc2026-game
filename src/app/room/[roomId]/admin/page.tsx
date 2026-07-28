"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { GROUPS, ROUNDS, ROUND_LABEL, ROUND_ORDER, allTeams } from "@/lib/constants";
import type { KnockoutMatch, Member } from "@/lib/types";

type SyncWarning = { code: string; message: string; context?: unknown };

type SyncLog = {
  id: string;
  created_at: string;
  provider: string;
  mode: "dry_run" | "write";
  status: "success" | "warning" | "error";
  summary: Record<string, unknown> | null;
  warnings: SyncWarning[] | null;
  unmapped_teams: string[] | null;
  writes: Record<string, number> | null;
  error_message: string | null;
};

type SyncRunResult = {
  ok: boolean;
  mode?: string;
  status?: string;
  error?: string;
  summary?: Record<string, unknown>;
  warnings?: SyncWarning[];
  unmappedTeams?: string[];
  writes?: Record<string, number>;
  details?: unknown;
};

export default function AdminPage() {
  const supabase = createClient();
  const { roomId } = useParams<{ roomId: string }>();
  const [isAdmin, setIsAdmin] = useState(false);
  const [groupsLocked, setGroupsLocked] = useState(false);
  const [tiersLocked, setTiersLocked] = useState(false);
  const [koLocks, setKoLocks] = useState<Record<string, boolean>>({});
  const [results, setResults] = useState<Record<string, { first: string; second: string }>>({});
  const [progress, setProgress] = useState<Record<string, string>>({}); // team -> round
  const [matches, setMatches] = useState<KnockoutMatch[]>([]);
  const [newMatchRound, setNewMatchRound] = useState("r32");
  const [newTeam1, setNewTeam1] = useState("");
  const [newTeam2, setNewTeam2] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [syncLog, setSyncLog] = useState<SyncLog | null>(null);
  const [syncBusy, setSyncBusy] = useState<null | "dry" | "write">(null);
  const [syncResult, setSyncResult] = useState<{ kind: "dry" | "write"; data: SyncRunResult } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  // "Chiudi torneo" (finale) — form dedicato per chiudere il torneo manualmente.
  const [finalT1, setFinalT1] = useState("");
  const [finalT2, setFinalT2] = useState("");
  const [finalPenWinner, setFinalPenWinner] = useState("");
  const [overrideClosed, setOverrideClosed] = useState(false);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closeSuccess, setCloseSuccess] = useState<string | null>(null);

  async function loadLatestLog() {
    const { data } = await supabase
      .from("api_sync_logs")
      .select("*")
      .eq("room_id", roomId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setSyncLog((data as SyncLog) ?? null);
  }

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data: m } = await supabase.from("room_members")
        .select("is_admin").eq("room_id", roomId).eq("user_id", user.id).single();
      setIsAdmin(!!m?.is_admin);
      const { data: room } = await supabase.from("rooms")
        .select("groups_locked, knockout_locked, tiers_locked").eq("id", roomId).single();
      setGroupsLocked(!!room?.groups_locked);
      setTiersLocked(!!room?.tiers_locked);
      setKoLocks((room?.knockout_locked as Record<string, boolean>) ?? {});
      const { data: gr } = await supabase.from("group_results")
        .select("*").eq("room_id", roomId);
      const map: Record<string, { first: string; second: string }> = {};
      for (const r of gr ?? []) map[r.group_letter] = { first: r.first_place ?? "", second: r.second_place ?? "" };
      setResults(map);
      const { data: tp } = await supabase.from("team_progress").select("*").eq("room_id", roomId);
      const pm: Record<string, string> = {};
      for (const r of tp ?? []) pm[r.team] = r.round;
      setProgress(pm);
      const { data: km } = await supabase.from("knockout_matches")
        .select("*").eq("room_id", roomId).order("round").order("match_order");
      setMatches((km ?? []) as KnockoutMatch[]);
      const { data: ms } = await supabase.from("room_members")
        .select("*").eq("room_id", roomId).order("display_name");
      setMembers((ms ?? []) as Member[]);
      await loadLatestLog();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, supabase]);

  // Prefill del form "Chiudi torneo" quando la finale viene caricata/cambia.
  const finalMatchId = matches.find((m) => m.round === "final")?.id ?? null;
  useEffect(() => {
    const fm = matches.find((m) => m.round === "final");
    if (!fm) return;
    setFinalT1(fm.team1_score?.toString() ?? "");
    setFinalT2(fm.team2_score?.toString() ?? "");
    setFinalPenWinner(fm.winner ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finalMatchId]);

  if (!isAdmin) return <p className="text-ink/70">Non sei admin di questa stanza.</p>;

  async function toggleGroupsLock() {
    const v = !groupsLocked;
    setGroupsLocked(v);
    await supabase.from("rooms").update({ groups_locked: v }).eq("id", roomId);
  }

  async function toggleTiersLock() {
    const v = !tiersLocked;
    setTiersLocked(v);
    await supabase.from("rooms").update({ tiers_locked: v }).eq("id", roomId);
  }

  async function toggleKoLock(r: string) {
    const next = { ...koLocks, [r]: !koLocks[r] };
    setKoLocks(next);
    await supabase.from("rooms").update({ knockout_locked: next }).eq("id", roomId);
  }

  async function saveGroupResult(letter: string) {
    const r = results[letter];
    if (!r?.first || !r?.second) return;
    await supabase.from("group_results").upsert(
      { room_id: roomId, group_letter: letter, first_place: r.first, second_place: r.second },
      { onConflict: "room_id,group_letter" }
    );
  }

  async function setTeamProgress(team: string, round: string) {
    setProgress((s) => ({ ...s, [team]: round }));
    await supabase.from("team_progress").upsert(
      { room_id: roomId, team, round },
      { onConflict: "room_id,team" }
    );
  }

  async function addMatch() {
    if (!newTeam1 || !newTeam2 || newTeam1 === newTeam2) return;
    const order = matches.filter((m) => m.round === newMatchRound).length + 1;
    const { data } = await supabase.from("knockout_matches").insert({
      room_id: roomId, round: newMatchRound,
      team1: newTeam1, team2: newTeam2, match_order: order,
    }).select().single();
    if (data) setMatches((s) => [...s, data as KnockoutMatch]);
    setNewTeam1(""); setNewTeam2("");
  }

  async function setWinner(matchId: string, winner: string) {
    await supabase.from("knockout_matches").update({ winner }).eq("id", matchId);
    setMatches((s) => s.map((m) => m.id === matchId ? { ...m, winner } : m));
  }

  async function setScore(matchId: string, field: "team1_score" | "team2_score", value: string) {
    const num = value === "" ? null : parseInt(value, 10);
    if (value !== "" && isNaN(num!)) return;
    await supabase.from("knockout_matches").update({ [field]: num }).eq("id", matchId);
    setMatches((s) => s.map((m) => m.id === matchId ? { ...m, [field]: num } : m));
  }

  async function deleteMatch(id: string) {
    if (!confirm("Eliminare la partita?")) return;
    await supabase.from("knockout_matches").delete().eq("id", id);
    setMatches((s) => s.filter((m) => m.id !== id));
  }

  async function setMemberAdmin(memberId: string, makeAdmin: boolean) {
    const { error } = await supabase.from("room_members")
      .update({ is_admin: makeAdmin }).eq("id", memberId);
    if (error) { alert(error.message); return; }
    setMembers((s) => s.map((m) => m.id === memberId ? { ...m, is_admin: makeAdmin } : m));
  }

  async function runSync(kind: "dry" | "write") {
    setSyncBusy(kind);
    setSyncError(null);
    setSyncResult(null);
    try {
      const res = kind === "dry"
        ? await fetch("/api/sync-results?dryRun=true", { method: "GET" })
        : await fetch("/api/admin/sync-results", { method: "POST" });
      const data = (await res.json()) as SyncRunResult;
      if (!res.ok || data.ok === false) {
        const fallback = res.status === 401 ? "Non autorizzato"
          : res.status === 403 ? "Solo admin"
          : `Sync fallito (HTTP ${res.status}).`;
        setSyncError(data.error ?? fallback);
      } else {
        setSyncResult({ kind, data });
      }
      if (kind === "write") await loadLatestLog();
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : String(e));
    } finally {
      setSyncBusy(null);
    }
  }

  // --- "Chiudi torneo": stato derivato dalla finale + validazione ---
  const finalMatch = matches.find((m) => m.round === "final") ?? null;
  const s1 = finalT1.trim() === "" ? null : Number(finalT1);
  const s2 = finalT2.trim() === "" ? null : Number(finalT2);
  const scoresValid =
    s1 !== null && s2 !== null &&
    Number.isInteger(s1) && Number.isInteger(s2) &&
    s1 >= 0 && s2 >= 0;
  const isTie = scoresValid && s1 === s2;
  // Regola: il punteggio determina il vincitore; in caso di pareggio serve il vincitore ai rigori.
  const computedWinner: string | null =
    !finalMatch || !scoresValid ? null
    : s1! > s2! ? finalMatch.team1
    : s2! > s1! ? finalMatch.team2
    : (finalPenWinner || null);
  const alreadyClosed = !!finalMatch?.winner;
  const editingLocked = alreadyClosed && !overrideClosed;
  const canCloseTournament = !!finalMatch && scoresValid && !!computedWinner && !editingLocked;

  async function closeTournament() {
    if (!finalMatch || !computedWinner || !scoresValid || editingLocked) return;
    if (!confirm(
      "Stai per chiudere il torneo. I Bucket verranno sbloccati e il podio finale sarà visibile. Continuare?"
    )) return;
    setCloseBusy(true);
    setCloseError(null);
    setCloseSuccess(null);
    try {
      const winner = computedWinner;
      const loser = winner === finalMatch.team1 ? finalMatch.team2 : finalMatch.team1;

      const { error: mErr } = await supabase
        .from("knockout_matches")
        .update({ team1_score: s1, team2_score: s2, winner })
        .eq("id", finalMatch.id);
      if (mErr) throw mErr;

      // Vincitore -> round "winner", perdente -> round "final".
      // Le altre squadre (sf/qf/r16/... ) non vengono toccate.
      const { error: wErr } = await supabase.from("team_progress").upsert(
        { room_id: roomId, team: winner, round: "winner" },
        { onConflict: "room_id,team" }
      );
      if (wErr) throw wErr;
      const { error: lErr } = await supabase.from("team_progress").upsert(
        { room_id: roomId, team: loser, round: "final" },
        { onConflict: "room_id,team" }
      );
      if (lErr) throw lErr;

      setMatches((prev) => prev.map((m) =>
        m.id === finalMatch.id ? { ...m, team1_score: s1, team2_score: s2, winner } : m
      ));
      setProgress((prev) => ({ ...prev, [winner]: "winner", [loser]: "final" }));
      setOverrideClosed(false);
      setCloseSuccess("Torneo chiuso. Bucket e podio finale ora visibili.");
    } catch (e) {
      console.error("[closeTournament] errore chiusura torneo:", e);
      setCloseError(e instanceof Error ? e.message : String(e));
    } finally {
      setCloseBusy(false);
    }
  }

  const teams = allTeams();

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <p className="section-title">Controllo stanza</p>
        <h2 className="page-title">Pannello admin</h2>
        <p className="page-sub">Gestisci blocchi, risultati, partite e membri.</p>
      </header>

      <Section title="Sync risultati" emoji="🔄" defaultOpen>
        <p className="text-xs text-[var(--muted)]">
          Provider: <span className="text-[var(--gold)]">football-data</span>. Il cron giornaliero gira in
          modalità dry-run (nessuna scrittura) finché non viene abilitato esplicitamente.
        </p>

        <div className="rounded-lg bg-[var(--card-2)] p-3 space-y-1 text-sm">
          <h4 className="section-title">Ultimo log di sync</h4>
          {syncLog ? (
            <div className="space-y-1">
              <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                <span>📅 {new Date(syncLog.created_at).toLocaleString("it-IT")}</span>
                <span>🏷️ {syncLog.mode}</span>
                <span>{statusEmoji(syncLog.status)} {syncLog.status}</span>
              </div>
              {syncLog.summary && (
                <pre className="text-xs whitespace-pre-wrap break-words text-[var(--muted)]">
                  {JSON.stringify(syncLog.summary, null, 2)}
                </pre>
              )}
              {syncLog.writes && Object.keys(syncLog.writes).length > 0 && (
                <p className="text-xs">✍️ scritture: {JSON.stringify(syncLog.writes)}</p>
              )}
              {syncLog.warnings && syncLog.warnings.length > 0 && (
                <p className="text-xs text-[var(--gold)]">
                  ⚠️ {syncLog.warnings.length} warning
                </p>
              )}
              {syncLog.unmapped_teams && syncLog.unmapped_teams.length > 0 && (
                <p className="text-xs text-[var(--gold)]">
                  🚩 squadre non mappate: {syncLog.unmapped_teams.join(", ")}
                </p>
              )}
              {syncLog.error_message && (
                <p className="text-xs text-red-400">❌ {syncLog.error_message}</p>
              )}
            </div>
          ) : (
            <p className="text-xs text-[var(--muted)]">Nessun log di sync ancora. Vengono salvati solo i sync in scrittura.</p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button className="btn-ghost" disabled={syncBusy !== null} onClick={() => runSync("dry")}>
            {syncBusy === "dry" ? "Verifica…" : "Test API / Dry run"}
          </button>
          <button className="btn-ghost" disabled={syncBusy !== null} onClick={() => runSync("write")}>
            {syncBusy === "write" ? "Sync…" : "Sync now"}
          </button>
        </div>

        {syncError && (
          <p className="text-xs text-red-400 break-words">❌ {syncError}</p>
        )}

        {syncResult && (
          <div className="rounded-lg bg-[var(--card-2)] p-3 space-y-1 text-sm">
            <h4 className="section-title">
              Risultato {syncResult.kind === "dry" ? "dry-run" : "scrittura"}
              {syncResult.data.status ? ` · ${syncResult.data.status}` : ""}
            </h4>
            {syncResult.data.summary && (
              <pre className="text-xs whitespace-pre-wrap break-words text-[var(--muted)]">
                {JSON.stringify(syncResult.data.summary, null, 2)}
              </pre>
            )}
            {syncResult.data.writes && (
              <p className="text-xs">✍️ scritture: {JSON.stringify(syncResult.data.writes)}</p>
            )}
            {syncResult.data.warnings && syncResult.data.warnings.length > 0 && (
              <p className="text-xs text-[var(--gold)]">⚠️ {syncResult.data.warnings.length} warning</p>
            )}
            {syncResult.data.unmappedTeams && syncResult.data.unmappedTeams.length > 0 && (
              <p className="text-xs text-[var(--gold)]">
                🚩 squadre non mappate: {syncResult.data.unmappedTeams.join(", ")}
              </p>
            )}
          </div>
        )}
      </Section>

      <Section title="Chiudi torneo" emoji="🏁" defaultOpen>
        {!finalMatch ? (
          <p className="text-sm text-[var(--muted)]">
            Nessuna partita di finale trovata. Aggiungi prima la finale nella sezione
            “Partite knockout” (round: Final).
          </p>
        ) : (
          <div className="space-y-3">
            {alreadyClosed && (
              <div className="rounded-lg bg-[var(--card-2)] p-3 text-sm space-y-2">
                <p className="font-bold text-[var(--gold)]">✅ Torneo già chiuso</p>
                <p className="text-xs text-[var(--muted)]">
                  Vincitore: <span className="text-ink font-bold">{finalMatch.winner}</span>
                  {finalMatch.team1_score != null && finalMatch.team2_score != null &&
                    ` · ${finalMatch.team1} ${finalMatch.team1_score}–${finalMatch.team2_score} ${finalMatch.team2}`}
                </p>
                {!overrideClosed && (
                  <button className="btn-ghost btn-sm" onClick={() => {
                    if (confirm("Il torneo è già chiuso. Vuoi davvero modificare il risultato della finale?"))
                      setOverrideClosed(true);
                  }}>
                    Modifica comunque
                  </button>
                )}
              </div>
            )}

            <div className={editingLocked ? "space-y-3 opacity-50 pointer-events-none" : "space-y-3"}>
              <p className="text-sm">
                Finale: <span className="font-bold">{finalMatch.team1}</span>
                <span className="text-[var(--muted)]"> vs </span>
                <span className="font-bold">{finalMatch.team2}</span>
              </p>

              <div className="flex items-center gap-2">
                <span className="flex-1 text-sm text-right truncate">{finalMatch.team1}</span>
                <input type="number" min="0" max="99" placeholder="G1"
                  className="input w-16 text-center"
                  value={finalT1} onChange={(e) => setFinalT1(e.target.value)} />
                <span className="text-[var(--muted)]">—</span>
                <input type="number" min="0" max="99" placeholder="G2"
                  className="input w-16 text-center"
                  value={finalT2} onChange={(e) => setFinalT2(e.target.value)} />
                <span className="flex-1 text-sm truncate">{finalMatch.team2}</span>
              </div>

              {isTie && (
                <div className="space-y-1">
                  <label className="section-title block">Chi ha vinto ai rigori?</label>
                  <select className="input w-full" value={finalPenWinner}
                    onChange={(e) => setFinalPenWinner(e.target.value)}>
                    <option value="">Seleziona vincitore…</option>
                    <option value={finalMatch.team1}>{finalMatch.team1}</option>
                    <option value={finalMatch.team2}>{finalMatch.team2}</option>
                  </select>
                </div>
              )}

              {computedWinner && (
                <p className="text-xs text-[var(--muted)]">
                  Vincitore: <span className="text-[var(--gold)] font-bold">{computedWinner}</span>
                  {" · round “winner” · perdente "}
                  <span className="text-ink">
                    {computedWinner === finalMatch.team1 ? finalMatch.team2 : finalMatch.team1}
                  </span>
                  {" → round “final”"}
                </p>
              )}

              <button
                className="w-full rounded-lg py-2.5 font-extrabold text-black transition disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ background: "linear-gradient(90deg, var(--gold), #d33)" }}
                disabled={!canCloseTournament || closeBusy}
                onClick={closeTournament}>
                {closeBusy ? "Chiusura…" : "🏁 Chiudi torneo"}
              </button>

              {!scoresValid && (
                <p className="text-xs text-[var(--muted)]">Inserisci entrambi i punteggi.</p>
              )}
              {scoresValid && isTie && !computedWinner && (
                <p className="text-xs text-[var(--muted)]">Seleziona il vincitore ai rigori per continuare.</p>
              )}
            </div>

            {closeError && <p className="text-xs text-red-400 break-words">❌ {closeError}</p>}
            {closeSuccess && <p className="text-xs text-green-400">✅ {closeSuccess}</p>}
          </div>
        )}
      </Section>

      <Section title="Blocchi" emoji="🔒" defaultOpen>
        <button className={`btn-ghost w-full ${tiersLocked ? "!border-[var(--gold)] !text-[var(--gold)]" : ""}`}
          onClick={toggleTiersLock}>
          Tier (bucket): {tiersLocked ? "🔒 bloccato" : "🔓 aperto"}
        </button>
        <button className={`btn-ghost w-full ${groupsLocked ? "!border-[var(--gold)] !text-[var(--gold)]" : ""}`}
          onClick={toggleGroupsLock}>
          Gironi: {groupsLocked ? "🔒 bloccato" : "🔓 aperto"}
        </button>
        <div className="grid grid-cols-2 gap-2">
          {ROUNDS.map((r) => (
            <button key={r}
              className={`btn-ghost ${koLocks[r] ? "!border-[var(--gold)] !text-[var(--gold)]" : ""}`}
              onClick={() => toggleKoLock(r)}>
              {ROUND_LABEL[r]}: {koLocks[r] ? "🔒 bloccato" : "🔓 aperto"}
            </button>
          ))}
        </div>
      </Section>

      <Section title="Membri" emoji="👥">
        <p className="text-xs text-[var(--muted)]">Promuovi un membro ad admin per permettergli di gestire la stanza.</p>
        <div className="space-y-1.5">
          {members.map((m) => (
            <div key={m.id} className="flex items-center gap-2 py-1.5 px-2 rounded-lg bg-[var(--card-2)]">
              <span className="flex-1 text-sm">{m.display_name}</span>
              {m.is_admin ? (
                <>
                  <span className="text-[10px] uppercase tracking-wider text-[var(--gold)]">admin</span>
                  <button className="btn-ghost btn-sm"
                    onClick={() => setMemberAdmin(m.id, false)}>Rimuovi</button>
                </>
              ) : (
                <button className="btn-ghost btn-sm"
                  onClick={() => setMemberAdmin(m.id, true)}>Rendi admin</button>
              )}
            </div>
          ))}
          {members.length === 0 && <div className="text-sm text-[var(--muted)]">Nessun membro ancora.</div>}
        </div>
      </Section>

      <Section title="Risultati gironi" emoji="📋">
        {Object.entries(GROUPS).map(([letter, gTeams]) => {
          const r = results[letter] ?? { first: "", second: "" };
          return (
            <div key={letter} className="grid grid-cols-[auto_1fr_1fr_auto] gap-2 items-center">
              <span className="font-bold text-[var(--gold)] w-6">{letter}</span>
              <select className="input" value={r.first}
                onChange={(e) => setResults((s) => ({ ...s, [letter]: { ...r, first: e.target.value } }))}>
                <option value="">1°…</option>
                {gTeams.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select className="input" value={r.second}
                onChange={(e) => setResults((s) => ({ ...s, [letter]: { ...r, second: e.target.value } }))}>
                <option value="">2°…</option>
                {gTeams.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <button className="btn btn-sm" onClick={() => saveGroupResult(letter)}>Salva</button>
            </div>
          );
        })}
      </Section>

      <Section title="Progressi squadre (bucket)" emoji="🚀">
        <p className="text-xs text-[var(--muted)]">Turno più avanzato raggiunto da ogni squadra.</p>
        <div className="space-y-1 max-h-96 overflow-y-auto pr-1">
          {teams.map((t) => (
            <div key={t} className="flex items-center gap-2 py-1">
              <span className="flex-1 text-sm">{t}</span>
              <select className="input max-w-[160px]" value={progress[t] ?? ""}
                onChange={(e) => setTeamProgress(t, e.target.value)}>
                <option value="">—</option>
                {Object.keys(ROUND_ORDER).map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Partite knockout" emoji="🏆">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <select className="input" value={newMatchRound} onChange={(e) => setNewMatchRound(e.target.value)}>
            {ROUNDS.map((r) => <option key={r} value={r}>{ROUND_LABEL[r]}</option>)}
          </select>
          <select className="input" value={newTeam1} onChange={(e) => setNewTeam1(e.target.value)}>
            <option value="">squadra 1…</option>
            {teams.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className="input" value={newTeam2} onChange={(e) => setNewTeam2(e.target.value)}>
            <option value="">squadra 2…</option>
            {teams.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <button className="btn" onClick={addMatch}>Aggiungi</button>
        </div>
        <div className="space-y-2">
          {ROUNDS.map((r) => {
            const rms = matches.filter((m) => m.round === r);
            if (rms.length === 0) return null;
            return (
              <div key={r}>
                <h3 className="section-title mt-3 mb-1">{ROUND_LABEL[r]}</h3>
                {rms.map((m) => (
                  <div key={m.id} className="flex flex-wrap items-center gap-2 py-1">
                    <span className="text-xs text-[var(--muted)] w-5">{m.match_order}</span>
                    <span className="flex-1 text-sm min-w-[120px]">{m.team1} <span className="text-[var(--muted)]">vs</span> {m.team2}</span>
                    <select className="input max-w-[130px]" value={m.winner ?? ""}
                      onChange={(e) => setWinner(m.id, e.target.value)}>
                      <option value="">vincitore…</option>
                      <option value={m.team1}>{m.team1}</option>
                      <option value={m.team2}>{m.team2}</option>
                    </select>
                    <input type="number" min="0" max="99" placeholder="G1"
                      className="input w-14 text-center"
                      value={m.team1_score ?? ""}
                      onChange={(e) => setScore(m.id, "team1_score", e.target.value)} />
                    <span className="text-[var(--muted)] text-xs">—</span>
                    <input type="number" min="0" max="99" placeholder="G2"
                      className="input w-14 text-center"
                      value={m.team2_score ?? ""}
                      onChange={(e) => setScore(m.id, "team2_score", e.target.value)} />
                    <button className="btn-ghost btn-sm" onClick={() => deleteMatch(m.id)}>×</button>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </Section>
    </div>
  );
}

function statusEmoji(status: string) {
  return status === "success" ? "✅" : status === "warning" ? "⚠️" : "❌";
}

function Section({
  title, emoji, children, defaultOpen = false,
}: { title: string; emoji: string; children: React.ReactNode; defaultOpen?: boolean }) {
  return (
    <details open={defaultOpen} className="card group">
      <summary className="cursor-pointer list-none p-4 flex items-center justify-between">
        <h3 className="font-bold flex items-center gap-2">
          <span>{emoji}</span>
          <span>{title}</span>
        </h3>
        <span className="text-[var(--muted)] group-open:rotate-180 transition">▾</span>
      </summary>
      <div className="px-4 pb-4 space-y-3">{children}</div>
    </details>
  );
}
