// Centralized mapping from football-data.org team identity (id / TLA / name) to
// the app's canonical team names defined in src/lib/constants.ts.
//
// Rules:
//   - Prefer stable identifiers (TLA) where possible.
//   - Fall back to a curated provider-name override table, then normalized name.
//   - Never silently ignore an unknown team — callers receive `null` and are
//     expected to surface it (see findUnmappedFootballDataTeams).
//   - The provider's original name is always preserved by callers for debugging.
//
// SAFETY: pure functions, no I/O, no Supabase, no env reads, no DB writes.

import { allTeams } from "../constants.ts";

// Canonical key for fuzzy name comparison: strip diacritics, lowercase, and
// collapse any non-alphanumeric runs to single spaces. Returns "" for any
// null/undefined/blank input so callers never call .normalize() on a non-string.
export function normalizeFootballDataTeamName(
  name: string | null | undefined
): string {
  if (typeof name !== "string") return "";
  const trimmed = name.trim();
  if (trimmed === "") return "";
  return trimmed
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// football-data.org fills not-yet-decided knockout slots with either a null team
// (or null name) or a textual placeholder ("Winner Group A", "RU16", "1B", …).
// These are NOT real teams and must never be reported as unmapped. A null/blank
// name is always a placeholder; textual placeholders are matched conservatively.
const PLACEHOLDER_NAME_RE =
  /^(tbd|to be (determined|confirmed)|winner|loser|runner|runners?[ -]?up|r\/?u|w\d+|l\d+|wb?\d+|[12][a-l]|group\b)/i;

export function isPlaceholderTeamName(name: string | null | undefined): boolean {
  if (typeof name !== "string") return true;
  const trimmed = name.trim();
  if (trimmed === "") return true;
  return PLACEHOLDER_NAME_RE.test(trimmed);
}

// FIFA three-letter codes for teams whose football-data name differs from the
// app name. Most-stable signal, checked first.
const TLA_TO_APP: Record<string, string> = {
  KOR: "South Korea",
  CIV: "Ivory Coast",
  BIH: "Bosnia-Herz.",
  COD: "DR Congo",
  CUW: "Curaçao",
  USA: "USA",
  TUR: "Turkey",
  CZE: "Czechia",
  CPV: "Cape Verde",
};

// Curated provider-name → app-name overrides (keyed by normalized name). Covers
// the spellings football-data.org is known to use that differ from app names.
const PROVIDER_NAME_TO_APP: Record<string, string> = {
  "korea republic": "South Korea",
  "south korea": "South Korea",
  "cote d ivoire": "Ivory Coast",
  "ivory coast": "Ivory Coast",
  "bosnia and herzegovina": "Bosnia-Herz.",
  "bosnia herzegovina": "Bosnia-Herz.",
  "congo dr": "DR Congo",
  "dr congo": "DR Congo",
  "democratic republic of congo": "DR Congo",
  "united states": "USA",
  usa: "USA",
  turkiye: "Turkey",
  turkey: "Turkey",
  "czech republic": "Czechia",
  czechia: "Czechia",
  "cabo verde": "Cape Verde",
  "cape verde": "Cape Verde",
  curacao: "Curaçao",
};

const APP_TEAMS: string[] = allTeams();
const APP_TEAM_SET = new Set(APP_TEAMS);
const NORMALIZED_APP_NAME: Record<string, string> = {};
for (const t of APP_TEAMS) {
  NORMALIZED_APP_NAME[normalizeFootballDataTeamName(t)] = t;
}

export type ProviderTeamLike = {
  id?: number | null;
  name?: string | null;
  tla?: string | null;
};

// Returns the app team name for a football-data team, or null if the team is
// missing/placeholder/unmapped. Safe for null/undefined teams and null names —
// .normalize() is only reached for a non-empty, non-placeholder string.
export function mapFootballDataTeamToAppTeam(
  team: ProviderTeamLike | null | undefined
): string | null {
  if (!team) return null;
  const name = team.name;
  if (typeof name !== "string" || name.trim() === "") return null;
  if (isPlaceholderTeamName(name)) return null;
  // 1. Stable TLA match (preferred).
  if (team.tla) {
    const byTla = TLA_TO_APP[team.tla.toUpperCase()];
    if (byTla) return byTla;
  }
  const norm = normalizeFootballDataTeamName(name);
  // 2. Curated provider-name override.
  if (PROVIDER_NAME_TO_APP[norm]) return PROVIDER_NAME_TO_APP[norm];
  // 3. Normalized direct match against an app team name.
  if (NORMALIZED_APP_NAME[norm]) return NORMALIZED_APP_NAME[norm];
  // 4. Exact app-name match (handles names already identical).
  if (APP_TEAM_SET.has(name)) return name;
  return null;
}

// Returns the distinct CONCRETE provider names that do not map to any app team.
// Null/blank/placeholder/TBD teams are skipped — they are unresolved fixtures,
// not unknown real teams, and must not appear in unmappedTeams.
export function findUnmappedFootballDataTeams(
  teams: (ProviderTeamLike | null | undefined)[]
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of teams) {
    if (!t || typeof t.name !== "string" || t.name.trim() === "") continue;
    if (isPlaceholderTeamName(t.name)) continue;
    if (seen.has(t.name)) continue;
    if (mapFootballDataTeamToAppTeam(t) === null) {
      seen.add(t.name);
      out.push(t.name);
    }
  }
  return out;
}

// Exposed for callers that need the canonical app roster (e.g. "teams not seen").
export function appTeams(): string[] {
  return APP_TEAMS.slice();
}
