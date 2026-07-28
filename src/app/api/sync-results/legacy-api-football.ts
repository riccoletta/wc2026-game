// LEGACY — API-Football (api-sports.io) sync logic.
//
// This is the previous implementation of GET /api/sync-results, preserved
// verbatim for reference and as a manual fallback. It is NOT wired to any
// route or cron anymore — the active provider is football-data.org (see
// ./route.ts). Do not delete without explicit approval.
//
// NOTE: this legacy path selects the first room (rooms.limit(1)) and writes
// unconditionally once authorized. The new route does NOT do this; it targets
// only DEFAULT_ROOM_ID and defaults to a safe dry-run.

import { NextRequest } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { fromApiName, allTeams, ROUND_ORDER, GROUPS } from "@/lib/constants";

const WC_LEAGUE = 1;
const WC_SEASON = 2026;
const API_BASE = "https://v3.football.api-sports.io";

// Maps API-Football round names → our internal round keys
const ROUND_MAP: Record<string, string> = {
  "Round of 32":    "r32",
  "Round of 16":    "r16",
  "Quarter-finals": "qf",
  "Semi-finals":    "sf",
  "Final":          "final",
};

// Group stage round names returned by API-Football (vary by tournament)
const GROUP_ROUND_PREFIXES = ["Group Stage", "Grupe Stage", "group stage"];

type ApiFixture = {
  fixture: { id: number; status: { short: string } };
  league:  { round: string };
  teams: {
    home: { name: string; winner: boolean | null };
    away: { name: string; winner: boolean | null };
  };
  goals: { home: number | null; away: number | null };
  score: { penalty: { home: number | null; away: number | null } };
};

type TeamStat = {
  played: number; won: number; drawn: number; lost: number;
  goals_for: number; goals_against: number; goal_diff: number; points: number;
};

export async function runLegacyApiFootballSync(request: NextRequest) {
  // Vercel sends Authorization: Bearer {CRON_SECRET} automatically for cron jobs
  const auth = request.headers.get("authorization");
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Service-role client bypasses RLS (needed for admin writes)
  const supabase = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  const { data: rooms } = await supabase.from("rooms").select("id").limit(1);
  if (!rooms?.length) {
    return Response.json({ error: "No room found" }, { status: 404 });
  }
  const roomId = rooms[0].id;

  const apiHeaders = { "x-apisports-key": process.env.API_FOOTBALL_KEY! };
  const log: Record<string, unknown> = { syncedAt: new Date().toISOString() };

  // Single fetch for all fixtures — group stage + knockout
  let allFixtures: ApiFixture[] = [];
  try {
    const res = await fetch(
      `${API_BASE}/fixtures?league=${WC_LEAGUE}&season=${WC_SEASON}`,
      { headers: apiHeaders, next: { revalidate: 0 } }
    );
    const json = await res.json();
    allFixtures = json?.response ?? [];
    log.fixturesTotal = allFixtures.length;
  } catch (e: any) {
    log.fetchError = e?.message ?? String(e);
    return Response.json({ ok: false, ...log });
  }

  // Build a reverse map: app team name → group letter
  const teamToGroup: Record<string, string> = {};
  for (const [letter, teams] of Object.entries(GROUPS)) {
    for (const team of teams) teamToGroup[team] = letter;
  }

  // ─── 1. Group standings derived from fixtures ──────────────────────────────
  try {
    const isGroupRound = (round: string) =>
      GROUP_ROUND_PREFIXES.some(p => round.toLowerCase().startsWith(p.toLowerCase())) ||
      /^group\s/i.test(round);

    const groupFixtures = allFixtures.filter(fx => isGroupRound(fx.league.round));
    log.groupFixturesFound = groupFixtures.length;

    // Accumulate stats per team
    const stats: Record<string, TeamStat> = {};
    const initStat = (): TeamStat => ({
      played: 0, won: 0, drawn: 0, lost: 0,
      goals_for: 0, goals_against: 0, goal_diff: 0, points: 0,
    });

    for (const fx of groupFixtures) {
      if (fx.fixture.status.short !== "FT") continue;
      const home = fromApiName(fx.teams.home.name);
      const away = fromApiName(fx.teams.away.name);
      const gHome = fx.goals.home ?? 0;
      const gAway = fx.goals.away ?? 0;

      if (!stats[home]) stats[home] = initStat();
      if (!stats[away]) stats[away] = initStat();

      stats[home].played++;
      stats[away].played++;
      stats[home].goals_for      += gHome;
      stats[home].goals_against  += gAway;
      stats[away].goals_for      += gAway;
      stats[away].goals_against  += gHome;

      if (gHome > gAway) {
        stats[home].won++;  stats[home].points  += 3;
        stats[away].lost++;
      } else if (gHome < gAway) {
        stats[away].won++;  stats[away].points  += 3;
        stats[home].lost++;
      } else {
        stats[home].drawn++; stats[home].points++;
        stats[away].drawn++; stats[away].points++;
      }

      stats[home].goal_diff = stats[home].goals_for - stats[home].goals_against;
      stats[away].goal_diff = stats[away].goals_for - stats[away].goals_against;
    }

    // Build sorted standings per group
    const standingsRows: Record<string, unknown>[] = [];
    const groupResultRows: { room_id: string; group_letter: string; first_place: string; second_place: string }[] = [];
    const now = new Date().toISOString();

    for (const [letter, teams] of Object.entries(GROUPS)) {
      const sorted = [...teams].sort((a, b) => {
        const sa = stats[a] ?? initStat();
        const sb = stats[b] ?? initStat();
        return sb.points - sa.points ||
               sb.goal_diff - sa.goal_diff ||
               sb.goals_for - sa.goals_for ||
               a.localeCompare(b);
      });

      sorted.forEach((team, idx) => {
        const s = stats[team] ?? initStat();
        standingsRows.push({
          room_id: roomId, group_letter: letter, position: idx + 1, team,
          played: s.played, won: s.won, drawn: s.drawn, lost: s.lost,
          goals_for: s.goals_for, goals_against: s.goals_against,
          goal_diff: s.goal_diff, points: s.points, updated_at: now,
        });
      });

      // Finalise group result only when all 4 teams have played 3 matches
      if (sorted.every(t => (stats[t]?.played ?? 0) >= 3)) {
        groupResultRows.push({
          room_id: roomId, group_letter: letter,
          first_place: sorted[0], second_place: sorted[1],
        });
      }
    }

    const { error: seErr } = await supabase
      .from("group_standings")
      .upsert(standingsRows, { onConflict: "room_id,group_letter,position" });
    if (seErr) throw seErr;
    log.standings = `${standingsRows.length} standing row(s) upserted`;

    if (groupResultRows.length > 0) {
      const { error: grErr } = await supabase
        .from("group_results")
        .upsert(groupResultRows, { onConflict: "room_id,group_letter" });
      if (grErr) throw grErr;
    }
    log.groups = `${groupResultRows.length} group(s) finalised`;
  } catch (e: any) {
    log.groupsError = e?.message ?? String(e);
  }

  // ─── 2. Knockout matches + team progress ───────────────────────────────────
  try {
    const byRound: Record<string, ApiFixture[]> = {};
    for (const fx of allFixtures) {
      const round = ROUND_MAP[fx.league.round];
      if (!round) continue;
      (byRound[round] ??= []).push(fx);
    }
    for (const list of Object.values(byRound)) {
      list.sort((a, b) => a.fixture.id - b.fixture.id);
    }

    let matchCount = 0;
    for (const [round, list] of Object.entries(byRound)) {
      for (let i = 0; i < list.length; i++) {
        const fx    = list[i];
        const team1 = fromApiName(fx.teams.home.name);
        const team2 = fromApiName(fx.teams.away.name);
        const done  = fx.fixture.status.short === "FT";
        const winner = done ? (fx.teams.home.winner ? team1 : team2) : null;

        const row: Record<string, unknown> = {
          room_id: roomId, round, team1, team2,
          match_order: i, api_fixture_id: fx.fixture.id,
        };
        if (winner) row.winner = winner;

        const { error } = await supabase
          .from("knockout_matches")
          .upsert(row, { onConflict: "room_id,api_fixture_id" });
        if (error) throw error;
        matchCount++;
      }
    }
    log.matches = `${matchCount} knockout match(es) upserted`;

    const knockoutTeams = new Set<string>();
    const progress: Record<string, string> = {};

    for (const fx of Object.values(byRound).flat()) {
      if (fx.fixture.status.short !== "FT") continue;
      const round  = ROUND_MAP[fx.league.round];
      const team1  = fromApiName(fx.teams.home.name);
      const team2  = fromApiName(fx.teams.away.name);
      const winner = fx.teams.home.winner ? team1 : team2;
      const loser  = fx.teams.home.winner ? team2 : team1;
      knockoutTeams.add(team1);
      knockoutTeams.add(team2);
      const cur = progress[loser];
      if (!cur || ROUND_ORDER[round] > ROUND_ORDER[cur]) progress[loser] = round;
      if (round === "final") progress[winner] = "winner";
    }

    if (knockoutTeams.size > 0) {
      for (const team of allTeams()) {
        if (!knockoutTeams.has(team) && !progress[team]) progress[team] = "gs_out";
      }
    }

    const progressRows = Object.entries(progress).map(([team, round]) => ({ room_id: roomId, team, round }));
    if (progressRows.length > 0) {
      const { error } = await supabase
        .from("team_progress")
        .upsert(progressRows, { onConflict: "room_id,team" });
      if (error) throw error;
    }
    log.teamProgress = `${progressRows.length} team(s) updated`;
  } catch (e: any) {
    log.knockoutError = e?.message ?? String(e);
  }

  return Response.json({ ok: true, ...log });
}
