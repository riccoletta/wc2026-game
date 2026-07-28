export const DEFAULT_TIERS: Record<string, string[]> = {
  "Tier 1": [
    "Spain", "France", "England", "Portugal", "Argentina", "Brazil", "Germany", "Netherlands",
  ],
  "Tier 2": [
    "Belgium", "Norway", "Colombia", "Morocco", "Japan", "USA",
    "Mexico", "Senegal", "Switzerland", "Turkey", "Uruguay", "Croatia",
    "Ecuador", "Sweden", "Austria", "Canada",
  ],
  "Tier 3": [
    "Ivory Coast", "Algeria", "Bosnia-Herz.", "Czechia", "Egypt", "South Korea",
    "Paraguay", "Scotland", "Australia", "Ghana", "Iran", "Tunisia",
    "DR Congo", "Cape Verde", "Iraq", "Jordan", "New Zealand", "Panama",
    "Qatar", "Saudi Arabia", "South Africa", "Uzbekistan", "Curaçao", "Haiti",
  ],
};

export const GROUPS: Record<string, string[]> = {
  A: ["Mexico", "South Africa", "South Korea", "Czechia"],
  B: ["Canada", "Bosnia-Herz.", "Qatar", "Switzerland"],
  C: ["Brazil", "Haiti", "Morocco", "Scotland"],
  D: ["USA", "Australia", "Paraguay", "Turkey"],
  E: ["Germany", "Ecuador", "Ivory Coast", "Curaçao"],
  F: ["Japan", "Netherlands", "Sweden", "Tunisia"],
  G: ["Belgium", "Egypt", "Iran", "New Zealand"],
  H: ["Spain", "Uruguay", "Saudi Arabia", "Cape Verde"],
  I: ["France", "Iraq", "Norway", "Senegal"],
  J: ["Argentina", "Austria", "Algeria", "Jordan"],
  K: ["Portugal", "Uzbekistan", "DR Congo", "Colombia"],
  L: ["England", "Croatia", "Ghana", "Panama"],
};

export const ODDS: Record<string, string> = {
  Spain: "+450", France: "+500", England: "+700", Portugal: "+800",
  Argentina: "+900", Brazil: "+900", Germany: "14-1", Netherlands: "20-1",
  Belgium: "33-1", Norway: "33-1", Colombia: "40-1", Morocco: "40-1",
  Japan: "50-1", USA: "50-1", Mexico: "66-1", Senegal: "66-1",
  Switzerland: "66-1", Turkey: "66-1", Uruguay: "66-1", Croatia: "80-1",
  Ecuador: "80-1", Sweden: "100-1", Austria: "150-1", Canada: "150-1",
  "Ivory Coast": "200-1", Algeria: "250-1", "Bosnia-Herz.": "250-1",
  Czechia: "250-1", Egypt: "250-1", "South Korea": "250-1", Paraguay: "250-1",
  Scotland: "250-1", Australia: "500-1", Ghana: "500-1", Iran: "500-1",
  Tunisia: "500-1", "DR Congo": "750-1", "Cape Verde": "1000-1", Iraq: "1000-1",
  Jordan: "1000-1", "New Zealand": "1000-1", Panama: "1000-1", Qatar: "1000-1",
  "Saudi Arabia": "1000-1", "South Africa": "1000-1", Uzbekistan: "1000-1",
  "Curaçao": "2500-1", Haiti: "2500-1",
};

export const FLAGS: Record<string, string> = {
  Argentina: "🇦🇷", France: "🇫🇷", England: "🏴󠁧󠁢󠁥󠁮󠁧󠁿", Spain: "🇪🇸", Brazil: "🇧🇷",
  Germany: "🇩🇪", Portugal: "🇵🇹", Netherlands: "🇳🇱", Belgium: "🇧🇪", Croatia: "🇭🇷",
  Uruguay: "🇺🇾", Colombia: "🇨🇴", Japan: "🇯🇵", Morocco: "🇲🇦", USA: "🇺🇸", Mexico: "🇲🇽",
  Ecuador: "🇪🇨", Senegal: "🇸🇳", Switzerland: "🇨🇭", Turkey: "🇹🇷", "South Korea": "🇰🇷",
  Sweden: "🇸🇪", "Ivory Coast": "🇨🇮", Egypt: "🇪🇬", "Saudi Arabia": "🇸🇦",
  Australia: "🇦🇺", Austria: "🇦🇹", Norway: "🇳🇴", Czechia: "🇨🇿", Tunisia: "🇹🇳",
  Iran: "🇮🇷", Canada: "🇨🇦", Scotland: "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "Bosnia-Herz.": "🇧🇦",
  Qatar: "🇶🇦", Panama: "🇵🇦", Ghana: "🇬🇭", Algeria: "🇩🇿", Iraq: "🇮🇶",
  Jordan: "🇯🇴", "New Zealand": "🇳🇿", "Curaçao": "🇨🇼", Haiti: "🇭🇹",
  "Cape Verde": "🇨🇻", Uzbekistan: "🇺🇿", "DR Congo": "🇨🇩", "South Africa": "🇿🇦",
  Paraguay: "🇵🇾",
};

export const ROUND_ORDER: Record<string, number> = {
  gs_out: 0, r32: 1, r16: 2, qf: 3, sf: 4, final: 5, winner: 6,
};

export const ROUNDS = ["r32", "r16", "qf", "sf", "final"] as const;
export type Round = (typeof ROUNDS)[number];

export const ROUND_LABEL: Record<string, string> = {
  r32: "Round of 32", r16: "Round of 16", qf: "Quarterfinals",
  sf: "Semifinals", final: "Final",
};

export function allTeams(): string[] {
  return Object.values(DEFAULT_TIERS).flat();
}

export const TIER_META: Record<string, { color: string; cls: string; emoji: string }> = {
  "Tier 1": { color: "var(--t1)", cls: "t1", emoji: "🥇" },
  "Tier 2": { color: "var(--t2)", cls: "t2", emoji: "🥈" },
  "Tier 3": { color: "var(--t3)", cls: "t3", emoji: "🥉" },
};

// Maps app display name → API-Football team name, for teams whose names differ.
// Only entries that actually differ need to be listed here.
// Example: app shows "South Korea", API returns "Korea Republic".
export const API_NAMES: Record<string, string> = {
  "South Korea":   "Korea Republic",
  "Ivory Coast":   "Côte d'Ivoire",
  "Bosnia-Herz.":  "Bosnia and Herzegovina",
  "DR Congo":      "Congo DR",
  "Curaçao":       "Curacao",
  "USA":           "United States",
};

// Reverse lookup: given an API name, returns the app display name.
// Build once from API_NAMES.
const _reverseApiNames: Record<string, string> = Object.fromEntries(
  Object.entries(API_NAMES).map(([app, api]) => [api, app])
);
export function fromApiName(apiName: string): string {
  return _reverseApiNames[apiName] ?? apiName;
}
