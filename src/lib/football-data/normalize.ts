// Converts raw football-data.org v4 responses into normalized internal objects.
//
// SAFETY: pure transforms. No I/O, no Supabase, no env reads, no DB writes.

import {
  isPlaceholderTeamName,
  mapFootballDataTeamToAppTeam,
} from "./mappings.ts";
import type {
  FootballDataMatch,
  FootballDataScore,
  FootballDataScoreLine,
  FootballDataStanding,
  FootballDataTeam,
  MatchStatusCategory,
  NormalizedMatch,
  NormalizedScore,
  NormalizedSnapshot,
  NormalizedStanding,
  NormalizedTeam,
  RawSnapshot,
  SyncWarning,
} from "./types.ts";

// football-data.org knockout stage → app round key. GROUP_STAGE is handled via
// `groupLetter`; THIRD_PLACE has no app round (not part of scoring).
const STAGE_TO_ROUND: Record<string, string> = {
  LAST_32: "r32",
  LAST_16: "r16",
  QUARTER_FINALS: "qf",
  SEMI_FINALS: "sf",
  FINAL: "final",
};

const FINISHED_STATUSES = new Set(["FINISHED", "AWARDED"]);
const LIVE_STATUSES = new Set(["IN_PLAY", "PAUSED"]);
const UPCOMING_STATUSES = new Set(["SCHEDULED", "TIMED"]);
const POSTPONED_STATUSES = new Set(["POSTPONED", "SUSPENDED"]);
const CANCELLED_STATUSES = new Set(["CANCELLED"]);

function categorizeStatus(status: string): MatchStatusCategory {
  if (FINISHED_STATUSES.has(status)) return "finished";
  if (LIVE_STATUSES.has(status)) return "live";
  if (UPCOMING_STATUSES.has(status)) return "upcoming";
  if (POSTPONED_STATUSES.has(status)) return "postponed";
  if (CANCELLED_STATUSES.has(status)) return "cancelled";
  return "other";
}

// "GROUP_A" → "A". Returns null when no group (knockout matches).
export function parseGroupLetter(group: string | null | undefined): string | null {
  if (!group) return null;
  const m = group.match(/^group[_\s-]?(.+)$/i);
  const raw = (m ? m[1] : group).trim();
  return raw ? raw.toUpperCase() : null;
}

function normalizeLine(
  line: FootballDataScoreLine | null | undefined
): FootballDataScoreLine | null {
  if (!line) return null;
  return { home: line.home ?? null, away: line.away ?? null };
}

// Accepts a possibly-null team slot (future knockout fixtures may carry null
// teams or null names) and never throws. A missing or placeholder/TBD name
// yields an unresolved team; a concrete name is mapped (appName null if unknown).
function normalizeTeam(
  t: FootballDataTeam | null | undefined
): NormalizedTeam {
  const rawName = t && typeof t.name === "string" && t.name.trim() !== "" ? t.name : null;
  const isResolved = rawName !== null && !isPlaceholderTeamName(rawName);
  return {
    providerId: t?.id ?? null,
    providerName: rawName,
    shortName: t?.shortName ?? null,
    tla: t?.tla ?? null,
    crest: t?.crest ?? null,
    appName: isResolved
      ? mapFootballDataTeamToAppTeam({ id: t?.id ?? null, name: rawName, tla: t?.tla ?? null })
      : null,
    isResolved,
  };
}

function normalizeScore(s: FootballDataScore): NormalizedScore {
  const winner =
    s.winner === "HOME_TEAM"
      ? "HOME"
      : s.winner === "AWAY_TEAM"
        ? "AWAY"
        : s.winner === "DRAW"
          ? "DRAW"
          : null;
  return {
    winner,
    duration: s.duration ?? null,
    fullTime: normalizeLine(s.fullTime),
    halfTime: normalizeLine(s.halfTime),
    regularTime: normalizeLine(s.regularTime),
    extraTime: normalizeLine(s.extraTime),
    penalties: normalizeLine(s.penalties),
  };
}

export function normalizeMatch(m: FootballDataMatch): NormalizedMatch {
  const category = categorizeStatus(m.status);
  return {
    id: m.id,
    utcDate: m.utcDate,
    status: m.status,
    statusCategory: category,
    finished: category === "finished",
    stage: m.stage,
    round: STAGE_TO_ROUND[m.stage] ?? null,
    groupLetter: parseGroupLetter(m.group),
    matchday: m.matchday ?? null,
    lastUpdated: m.lastUpdated ?? null,
    home: normalizeTeam(m.homeTeam),
    away: normalizeTeam(m.awayTeam),
    score: normalizeScore(m.score),
  };
}

export function normalizeStanding(s: FootballDataStanding): NormalizedStanding {
  return {
    stage: s.stage,
    type: s.type,
    groupLetter: parseGroupLetter(s.group),
    table: (Array.isArray(s.table) ? s.table : []).map((row) => ({
      position: row.position,
      team: normalizeTeam(row.team),
      played: row.playedGames,
      won: row.won,
      drawn: row.draw,
      lost: row.lost,
      goalsFor: row.goalsFor,
      goalsAgainst: row.goalsAgainst,
      goalDiff: row.goalDifference,
      points: row.points,
    })),
  };
}

export function normalizeSnapshot(raw: RawSnapshot): NormalizedSnapshot {
  const teams = raw.teams.map(normalizeTeam);
  const matches = raw.matches.map(normalizeMatch);
  const standings = raw.standings.map(normalizeStanding);

  // Collect every CONCRETE provider team that failed to map — from the team list
  // AND from match line-ups (the draw may add teams not in the team list yet).
  // Unresolved slots (missing/TBD) are skipped: they are not unknown real teams.
  const unmapped = new Set<string>();
  const addIfConcreteUnmapped = (t: NormalizedTeam) => {
    if (t.isResolved && t.appName === null && t.providerName !== null) {
      unmapped.add(t.providerName);
    }
  };
  for (const t of teams) addIfConcreteUnmapped(t);
  for (const m of matches) {
    addIfConcreteUnmapped(m.home);
    addIfConcreteUnmapped(m.away);
  }

  const warnings: SyncWarning[] = [...raw.warnings];

  // Flag matches with missing/unresolved team slots. Group-stage teams are known
  // at the draw, so a missing one is unexpected; knockout fixtures are routinely
  // unresolved until the bracket fills in — both are non-fatal.
  for (const m of matches) {
    if (m.home.isResolved && m.away.isResolved) continue;
    const isGroup = m.groupLetter !== null;
    const isKnockout = m.round !== null;
    if (!isGroup && !isKnockout) continue; // e.g. third-place playoff placeholder
    warnings.push({
      code: isGroup ? "group_match_missing_team" : "knockout_match_unresolved",
      message: isGroup
        ? `Group-stage match ${m.id} has an unresolved team slot.`
        : `Knockout fixture ${m.id} is not yet resolved.`,
      context: {
        home: m.home.providerName,
        away: m.away.providerName,
        stage: m.stage,
      },
    });
  }

  if (unmapped.size > 0) {
    warnings.push({
      code: "unmapped_teams",
      message: `${unmapped.size} football-data team name(s) do not map to an app team.`,
      context: [...unmapped].sort(),
    });
  }

  return {
    provider: "football-data",
    fetchedAt: new Date().toISOString(),
    competition: {
      id: raw.competition?.id ?? null,
      code: raw.competitionCode,
      name: raw.competition?.name ?? null,
      season: raw.season,
    },
    teams,
    matches,
    standings,
    unmappedTeams: [...unmapped].sort(),
    warnings,
  };
}
