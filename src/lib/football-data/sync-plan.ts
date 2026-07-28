// Builds a DRY-RUN sync plan from a normalized football-data snapshot.
//
// This mirrors the derivation logic in src/app/api/sync-results/route.ts
// (group standings, group results, knockout matches, team progress) but it
// NEVER writes anything. It returns the rows a future sync WOULD upsert so they
// can be inspected before any DB integration exists.
//
// SAFETY: pure function. No I/O, no Supabase, no env reads, no DB writes,
// no app-route calls.

import { GROUPS, ROUND_ORDER, allTeams } from "../constants.ts";
import type {
  NormalizedMatch,
  NormalizedSnapshot,
  SyncPlan,
  SyncWarning,
} from "./types.ts";

export type SyncPlanOptions = {
  // Optional room id stamped onto each row (matches the real sync's shape).
  // When omitted, rows carry room_id: null since this task never targets a DB.
  roomId?: string | null;
  // Override for deterministic output in tests; defaults to now.
  generatedAt?: string;
};

type TeamStat = {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goals_for: number;
  goals_against: number;
  goal_diff: number;
  points: number;
};

export function resolveFieldScore(
  m: NormalizedMatch,
): { home: number | null; away: number | null } {
  const ft = m.score.fullTime;
  const et = m.score.extraTime;
  const rt = m.score.regularTime;
  const pk = m.score.penalties;

  if (m.score.duration === "PENALTY_SHOOTOUT") {
    // extraTime is a partial (goals scored in extra time only), not cumulative.
    // Field score = regularTime + extraTime.
    if (rt && rt.home != null && rt.away != null) {
      return {
        home: rt.home + (et?.home ?? 0),
        away: rt.away + (et?.away ?? 0),
      };
    }
    // Fallback: subtract penalties from aggregate fullTime
    if (
      ft && ft.home != null && ft.away != null &&
      pk && pk.home != null && pk.away != null
    ) {
      return { home: ft.home - pk.home, away: ft.away - pk.away };
    }
    return { home: null, away: null };
  }

  if (m.score.duration === "EXTRA_TIME") {
    // extraTime is a partial — field score = regularTime + extraTime
    if (rt && rt.home != null && rt.away != null) {
      return {
        home: rt.home + (et?.home ?? 0),
        away: rt.away + (et?.away ?? 0),
      };
    }
    if (et && et.home != null && et.away != null) return et;
    return { home: ft?.home ?? null, away: ft?.away ?? null };
  }

  return { home: ft?.home ?? null, away: ft?.away ?? null };
}

// Resolve the winner of a knockout match. When the provider reports "DRAW"
// (regular/extra time ended level), fall back to penalty scores.
export function resolveKnockoutWinner(
  m: NormalizedMatch,
  team1: string,
  team2: string,
): string | null {
  if (!m.finished) return null;
  const w = m.score.winner as string | null;
  if (w === "HOME" || w === "HOME_TEAM") return team1;
  if (w === "AWAY" || w === "AWAY_TEAM") return team2;
  if (w === "DRAW") {
    const ph = m.score.penalties?.home;
    const pa = m.score.penalties?.away;
    if (ph != null && pa != null) {
      if (ph > pa) return team1;
      if (pa > ph) return team2;
    }
  }
  return null;
}

const NEXT_ROUND: Record<string, string> = {
  r32: "r16",
  r16: "qf",
  qf: "sf",
  sf: "final",
  final: "winner",
};

function maxRound(existing: string | undefined, candidate: string): string {
  if (!existing) return candidate;
  return ROUND_ORDER[existing] >= ROUND_ORDER[candidate] ? existing : candidate;
}

const initStat = (): TeamStat => ({
  played: 0,
  won: 0,
  drawn: 0,
  lost: 0,
  goals_for: 0,
  goals_against: 0,
  goal_diff: 0,
  points: 0,
});

export function buildFootballDataSyncPlan(
  snapshot: NormalizedSnapshot,
  options: SyncPlanOptions = {}
): SyncPlan {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const roomId = options.roomId ?? null;
  const warnings: SyncWarning[] = [...snapshot.warnings];

  // ─── 1. Group standings derived from finished group matches ────────────────
  const stats: Record<string, TeamStat> = {};
  const groupMatches = snapshot.matches.filter((m) => m.groupLetter !== null);

  for (const m of groupMatches) {
    // A group-stage slot should always be a concrete team (known at the draw);
    // if one is missing/TBD, warn and skip — never feed an unresolved team in.
    if (!m.home.isResolved || !m.away.isResolved) {
      warnings.push({
        code: "group_match_missing_team",
        message: `Group match ${m.id} has an unresolved team slot; excluded from standings.`,
        context: { home: m.home.providerName, away: m.away.providerName },
      });
      continue;
    }
    if (!m.finished) continue;
    const home = m.home.appName;
    const away = m.away.appName;
    if (!home || !away) {
      warnings.push({
        code: "unmapped_in_group_match",
        message: `Skipped group match ${m.id} due to unmapped team(s).`,
        context: { home: m.home.providerName, away: m.away.providerName },
      });
      continue;
    }
    const ft = m.score.fullTime;
    const gHome = ft?.home ?? 0;
    const gAway = ft?.away ?? 0;

    if (!stats[home]) stats[home] = initStat();
    if (!stats[away]) stats[away] = initStat();

    stats[home].played++;
    stats[away].played++;
    stats[home].goals_for += gHome;
    stats[home].goals_against += gAway;
    stats[away].goals_for += gAway;
    stats[away].goals_against += gHome;

    if (gHome > gAway) {
      stats[home].won++;
      stats[home].points += 3;
      stats[away].lost++;
    } else if (gHome < gAway) {
      stats[away].won++;
      stats[away].points += 3;
      stats[home].lost++;
    } else {
      stats[home].drawn++;
      stats[home].points++;
      stats[away].drawn++;
      stats[away].points++;
    }

    stats[home].goal_diff = stats[home].goals_for - stats[home].goals_against;
    stats[away].goal_diff = stats[away].goals_for - stats[away].goals_against;
  }

  const groupStandingsToUpsert: Record<string, unknown>[] = [];
  const groupResultsToUpsert: Record<string, unknown>[] = [];

  for (const [letter, teams] of Object.entries(GROUPS)) {
    const sorted = [...teams].sort((a, b) => {
      const sa = stats[a] ?? initStat();
      const sb = stats[b] ?? initStat();
      return (
        sb.points - sa.points ||
        sb.goal_diff - sa.goal_diff ||
        sb.goals_for - sa.goals_for ||
        a.localeCompare(b)
      );
    });

    sorted.forEach((team, idx) => {
      const s = stats[team] ?? initStat();
      groupStandingsToUpsert.push({
        room_id: roomId,
        group_letter: letter,
        position: idx + 1,
        team,
        played: s.played,
        won: s.won,
        drawn: s.drawn,
        lost: s.lost,
        goals_for: s.goals_for,
        goals_against: s.goals_against,
        goal_diff: s.goal_diff,
        points: s.points,
        updated_at: generatedAt,
      });
    });

    // Finalize a group only when all 4 teams have played their 3 matches.
    if (sorted.every((t) => (stats[t]?.played ?? 0) >= 3)) {
      groupResultsToUpsert.push({
        room_id: roomId,
        group_letter: letter,
        first_place: sorted[0],
        second_place: sorted[1],
      });
    }
  }

  // ─── 2. Knockout matches + team progress ───────────────────────────────────
  const byRound: Record<string, NormalizedMatch[]> = {};
  for (const m of snapshot.matches) {
    if (!m.round) continue; // group stage / third-place playoff
    (byRound[m.round] ??= []).push(m);
  }
  for (const list of Object.values(byRound)) {
    list.sort((a, b) => a.id - b.id);
  }

  const knockoutMatchesToUpsert: Record<string, unknown>[] = [];
  let knockoutFixturesSkipped = 0;
  for (const [round, list] of Object.entries(byRound)) {
    list.forEach((m, i) => {
      // Future knockout fixtures often have no concrete teams yet — skip them
      // without failing; the bracket will fill in on a later sync.
      if (!m.home.isResolved || !m.away.isResolved) {
        knockoutFixturesSkipped++;
        warnings.push({
          code: "unresolved_knockout_fixture",
          message: `Skipped unresolved knockout fixture ${m.id}`,
          context: {
            round,
            home: m.home.providerName,
            away: m.away.providerName,
          },
        });
        return;
      }
      const team1 = m.home.appName;
      const team2 = m.away.appName;
      if (!team1 || !team2) {
        warnings.push({
          code: "unmapped_in_knockout_match",
          message: `Skipped knockout match ${m.id} due to unmapped team(s).`,
          context: { home: m.home.providerName, away: m.away.providerName },
        });
        return;
      }
      const winner = resolveKnockoutWinner(m, team1, team2);
      const field = resolveFieldScore(m);

      const row: Record<string, unknown> = {
        room_id: roomId,
        round,
        team1,
        team2,
        match_order: i,
        api_fixture_id: m.id,
        team1_score: field.home,
        team2_score: field.away,
        kickoff_at: m.utcDate ?? null,
      };
      if (winner) row.winner = winner;
      knockoutMatchesToUpsert.push(row);
    });
  }

  // Team progress: the maximum round each team has reached.
  // Presence in a knockout match (even unplayed) sets a floor; winning advances
  // to the next round. Teams absent from any knockout match → gs_out.
  const progress: Record<string, string> = {};
  let anyKnockoutTeamSeen = false;

  for (const m of Object.values(byRound).flat()) {
    if (!m.home.isResolved || !m.away.isResolved) continue;
    const team1 = m.home.appName;
    const team2 = m.away.appName;
    if (!team1 || !team2) continue;
    const round = m.round!;

    anyKnockoutTeamSeen = true;
    progress[team1] = maxRound(progress[team1], round);
    progress[team2] = maxRound(progress[team2], round);

    const winner = resolveKnockoutWinner(m, team1, team2);
    if (winner) {
      const nextRound = NEXT_ROUND[round];
      if (nextRound) {
        progress[winner] = maxRound(progress[winner], nextRound);
      }
    }
  }

  if (anyKnockoutTeamSeen) {
    for (const team of allTeams()) {
      if (!progress[team]) progress[team] = "gs_out";
    }
  }

  const teamProgressToUpsert = Object.entries(progress).map(([team, round]) => ({
    room_id: roomId,
    team,
    round,
  }));

  const standingsSeen = snapshot.standings.reduce(
    (acc, s) => acc + s.table.length,
    0
  );

  const matchesResolved = snapshot.matches.filter(
    (m) => m.home.isResolved && m.away.isResolved
  ).length;
  const matchesUnresolved = snapshot.matches.length - matchesResolved;

  return {
    provider: "football-data",
    dryRun: true,
    generatedAt,
    summary: {
      teamsSeen: snapshot.teams.length,
      matchesSeen: snapshot.matches.length,
      matchesResolved,
      matchesUnresolved,
      knockoutFixturesSkipped,
      standingsSeen,
      groupStandingsReady: groupStandingsToUpsert.length,
      groupResultsReady: groupResultsToUpsert.length,
      knockoutMatchesReady: knockoutMatchesToUpsert.length,
      teamProgressUpdates: teamProgressToUpsert.length,
    },
    groupStandingsToUpsert,
    groupResultsToUpsert,
    knockoutMatchesToUpsert,
    teamProgressToUpsert,
    warnings,
    unmappedTeams: snapshot.unmappedTeams,
  };
}
