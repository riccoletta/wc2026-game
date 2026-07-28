// Server-side football-data.org v4 client.
//
// SAFETY CONTRACT:
//   - Server-only: refuses to run if a browser global is detected.
//   - Does NOT import Supabase.
//   - Does NOT read SUPABASE_SERVICE_ROLE_KEY (or any Supabase env var).
//   - Does NOT write to any database.
//   - Does NOT call any app route.
// It performs outbound GET requests to football-data.org and returns raw data.

import {
  FootballDataConfigError,
  FootballDataError,
  FootballDataHttpError,
} from "./errors.ts";
import type {
  FootballDataCompetition,
  FootballDataMatch,
  FootballDataStanding,
  FootballDataTeam,
  RateLimitInfo,
  RawSnapshot,
  SyncWarning,
} from "./types.ts";

const DEFAULT_BASE_URL = "https://api.football-data.org/v4";
const DEFAULT_COMPETITION = "WC";
const DEFAULT_SEASON = "2026";

type Config = {
  key: string;
  competition: string;
  season: string;
  baseUrl: string;
};

function getConfig(): Config {
  const key = process.env.FOOTBALL_DATA_KEY;
  if (!key) {
    throw new FootballDataConfigError(
      "FOOTBALL_DATA_KEY is not set. Add it to .env (gitignored) before running."
    );
  }
  return {
    key,
    competition: process.env.FOOTBALL_DATA_COMPETITION || DEFAULT_COMPETITION,
    season: process.env.FOOTBALL_DATA_SEASON || DEFAULT_SEASON,
    baseUrl: process.env.FOOTBALL_DATA_BASE_URL || DEFAULT_BASE_URL,
  };
}

function assertServer(): void {
  // Guard against accidental client-side import — the API key must never ship
  // to the browser.
  if (typeof window !== "undefined") {
    throw new FootballDataError(
      "football-data client must run server-side only; do not import it into client components."
    );
  }
}

let lastRateLimit: RateLimitInfo = {};

function captureRateLimit(headers: Headers): void {
  lastRateLimit = {
    requestsAvailableMinute: headers.get("x-requests-available-minute"),
    requestCounterReset: headers.get("x-requestcounter-reset"),
    retryAfter: headers.get("retry-after"),
  };
}

export function getLastRateLimit(): RateLimitInfo {
  return { ...lastRateLimit };
}

async function apiGet<T>(path: string): Promise<T> {
  assertServer();
  const { key, baseUrl } = getConfig();
  const url = `${baseUrl}${path}`;

  let res: Response;
  try {
    res = await fetch(url, { headers: { "X-Auth-Token": key } });
  } catch (e) {
    throw new FootballDataHttpError(`Network error calling ${path}`, {
      url,
      status: 0,
      cause: e,
    });
  }

  captureRateLimit(res.headers);

  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!res.ok) {
    const providerMsg =
      body && typeof body === "object" && "message" in body
        ? String((body as { message?: unknown }).message)
        : typeof body === "string"
          ? body
          : "(no message)";
    throw new FootballDataHttpError(
      `football-data returned ${res.status} for ${path}: ${providerMsg}`,
      { url, status: res.status, body }
    );
  }

  return body as T;
}

export async function fetchCompetition(): Promise<FootballDataCompetition> {
  const { competition } = getConfig();
  return apiGet<FootballDataCompetition>(`/competitions/${competition}`);
}

export async function fetchTeams(): Promise<FootballDataTeam[]> {
  const { competition, season } = getConfig();
  const data = await apiGet<{ teams?: FootballDataTeam[] }>(
    `/competitions/${competition}/teams?season=${season}`
  );
  return Array.isArray(data?.teams) ? data.teams : [];
}

export async function fetchMatches(): Promise<FootballDataMatch[]> {
  const { competition, season } = getConfig();
  const data = await apiGet<{ matches?: FootballDataMatch[] }>(
    `/competitions/${competition}/matches?season=${season}`
  );
  return Array.isArray(data?.matches) ? data.matches : [];
}

export async function fetchStandings(): Promise<FootballDataStanding[]> {
  const { competition, season } = getConfig();
  const data = await apiGet<{ standings?: FootballDataStanding[] }>(
    `/competitions/${competition}/standings?season=${season}`
  );
  return Array.isArray(data?.standings) ? data.standings : [];
}

// Fetches competition + teams + matches (fatal on failure) and standings
// (non-fatal — standings are often empty pre-tournament; recorded as a warning).
export async function fetchFootballDataSnapshot(): Promise<RawSnapshot> {
  const { competition, season } = getConfig();
  const warnings: SyncWarning[] = [];

  const comp = await fetchCompetition();
  const teams = await fetchTeams();
  const matches = await fetchMatches();

  let standings: FootballDataStanding[] = [];
  try {
    standings = await fetchStandings();
  } catch (e) {
    warnings.push({
      code: "standings_unavailable",
      message: e instanceof Error ? e.message : String(e),
    });
  }

  return {
    competition: comp,
    competitionCode: competition,
    season,
    teams,
    matches,
    standings,
    rateLimit: getLastRateLimit(),
    warnings,
  };
}
