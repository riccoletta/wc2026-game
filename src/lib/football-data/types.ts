// Raw (provider) and normalized (internal) types for the football-data.org v4
// integration. Types only — no runtime code, no I/O.

// ── Raw provider shapes (subset we rely on; fields kept optional/defensive) ──

export type FootballDataTeam = {
  id: number | null;
  name: string | null; // null/blank for unresolved knockout placeholders
  shortName?: string | null;
  tla?: string | null;
  crest?: string | null;
};

export type FootballDataScoreLine = {
  home: number | null;
  away: number | null;
};

export type FootballDataScore = {
  winner: "HOME_TEAM" | "AWAY_TEAM" | "DRAW" | null;
  duration?: string | null; // REGULAR | EXTRA_TIME | PENALTY_SHOOTOUT
  fullTime?: FootballDataScoreLine | null;
  halfTime?: FootballDataScoreLine | null;
  // v4 may or may not include these depending on the match; kept optional.
  regularTime?: FootballDataScoreLine | null;
  extraTime?: FootballDataScoreLine | null;
  penalties?: FootballDataScoreLine | null;
};

export type FootballDataMatch = {
  id: number;
  utcDate: string;
  status: string; // SCHEDULED | TIMED | IN_PLAY | PAUSED | FINISHED | SUSPENDED | POSTPONED | CANCELLED | AWARDED
  stage: string; // GROUP_STAGE | LAST_32 | LAST_16 | QUARTER_FINALS | SEMI_FINALS | THIRD_PLACE | FINAL
  group?: string | null; // e.g. "GROUP_A"
  matchday?: number | null;
  lastUpdated?: string | null;
  // Future knockout fixtures may have no concrete teams yet — these (or their
  // `name`) can be null until the bracket is decided.
  homeTeam: FootballDataTeam | null;
  awayTeam: FootballDataTeam | null;
  score: FootballDataScore;
};

export type FootballDataStandingRow = {
  position: number;
  team: FootballDataTeam;
  playedGames: number;
  won: number;
  draw: number;
  lost: number;
  points: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  form?: string | null;
};

export type FootballDataStanding = {
  stage: string;
  type: string; // TOTAL | HOME | AWAY
  group?: string | null;
  table: FootballDataStandingRow[];
};

export type FootballDataCompetition = {
  id: number;
  name: string;
  code: string;
  type?: string;
  emblem?: string | null;
  currentSeason?: {
    id?: number;
    startDate?: string;
    endDate?: string;
    currentMatchday?: number | null;
  } | null;
  numberOfAvailableSeasons?: number;
};

export type RateLimitInfo = {
  requestsAvailableMinute?: string | null;
  requestCounterReset?: string | null;
  retryAfter?: string | null;
};

// Bundle of raw responses returned by the client in one snapshot.
export type RawSnapshot = {
  competition: FootballDataCompetition;
  competitionCode: string;
  season: string;
  teams: FootballDataTeam[];
  matches: FootballDataMatch[];
  standings: FootballDataStanding[];
  rateLimit: RateLimitInfo;
  warnings: SyncWarning[];
};

// ── Normalized internal shapes ───────────────────────────────────────────────

// One team_progress row: the furthest round a team has reached.
export type TeamProgressRow = {
  room_id: string | null;
  team: string;
  round: string;
};

export type MatchStatusCategory =
  | "finished"
  | "live"
  | "upcoming"
  | "postponed"
  | "cancelled"
  | "other";

export type NormalizedTeam = {
  providerId: number | null; // football-data id, null for unresolved slots
  providerName: string | null; // original football-data name (null if missing)
  shortName: string | null;
  tla: string | null;
  crest: string | null;
  appName: string | null; // mapped app team name, null if unresolved/unmapped
  // True when the slot holds a concrete, identifiable team (non-null, non-TBD
  // name). False for future knockout placeholders / missing teams. A concrete
  // team that simply doesn't map is still resolved (isResolved=true, appName=null).
  isResolved: boolean;
};

export type NormalizedScore = {
  winner: "HOME" | "AWAY" | "DRAW" | null;
  duration: string | null;
  fullTime: FootballDataScoreLine | null;
  halfTime: FootballDataScoreLine | null;
  regularTime: FootballDataScoreLine | null;
  extraTime: FootballDataScoreLine | null;
  penalties: FootballDataScoreLine | null;
};

export type NormalizedMatch = {
  id: number;
  utcDate: string;
  status: string;
  statusCategory: MatchStatusCategory;
  finished: boolean;
  stage: string;
  round: string | null; // app round key (r32|r16|qf|sf|final) or null
  groupLetter: string | null; // A..L or null
  matchday: number | null;
  lastUpdated: string | null;
  home: NormalizedTeam;
  away: NormalizedTeam;
  score: NormalizedScore;
};

export type NormalizedStandingRow = {
  position: number;
  team: NormalizedTeam;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
};

export type NormalizedStanding = {
  stage: string;
  type: string;
  groupLetter: string | null;
  table: NormalizedStandingRow[];
};

export type SyncWarning = {
  code: string;
  message: string;
  context?: unknown;
};

export type NormalizedSnapshot = {
  provider: "football-data";
  fetchedAt: string;
  competition: {
    id: number | null;
    code: string;
    name: string | null;
    season: string;
  };
  teams: NormalizedTeam[];
  matches: NormalizedMatch[];
  standings: NormalizedStanding[];
  unmappedTeams: string[];
  warnings: SyncWarning[];
};

// ── Dry-run sync plan (no DB writes — describes what a future sync WOULD do) ──

export type SyncPlan = {
  provider: "football-data";
  dryRun: true;
  generatedAt: string;
  summary: {
    teamsSeen: number;
    matchesSeen: number;
    matchesResolved: number; // both teams concrete
    matchesUnresolved: number; // at least one team missing/TBD
    knockoutFixturesSkipped: number; // future knockout fixtures skipped (unresolved)
    standingsSeen: number;
    groupStandingsReady: number;
    groupResultsReady: number;
    knockoutMatchesReady: number;
    teamProgressUpdates: number;
  };
  groupStandingsToUpsert: unknown[];
  groupResultsToUpsert: unknown[];
  knockoutMatchesToUpsert: unknown[];
  teamProgressToUpsert: TeamProgressRow[];
  warnings: SyncWarning[];
  unmappedTeams: string[];
};
