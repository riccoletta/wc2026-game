// Local, READ-ONLY probe for football-data.org API v4.
//
// Safety contract (see task brief):
//   - Does NOT import Supabase.
//   - Does NOT read Supabase env vars (SUPABASE_SERVICE_ROLE_KEY, etc).
//   - Does NOT write anything anywhere (no DB, no files).
//   - Does NOT execute any app route.
// It only performs outbound GET requests to football-data.org and prints a report.
//
// Run with:  node --env-file=.env scripts/probe-football-data.mjs   (or: npm run football-data:probe)
//
// Exit code 1 if unmapped teams are found, unless ALLOW_UNMAPPED_TEAMS=true.

const PROVIDER = "football-data.org (v4)";

// ── Team mapping ────────────────────────────────────────────────────────────
// TEMPORARY MIRROR OF APP TEAM MAPPING — keep in sync until integration layer
// is wired in. This is a plain .mjs probe (self-contained on purpose); the
// canonical mapping lives in src/lib/football-data/mappings.ts. The probe flags
// any drift as UNMAPPED teams.
const APP_TEAMS = [
  // Tier 1
  "Spain", "France", "England", "Portugal", "Argentina", "Brazil", "Germany", "Netherlands",
  // Tier 2
  "Belgium", "Norway", "Colombia", "Morocco", "Japan", "USA",
  "Mexico", "Senegal", "Switzerland", "Turkey", "Uruguay", "Croatia",
  "Ecuador", "Sweden", "Austria", "Canada",
  // Tier 3
  "Ivory Coast", "Algeria", "Bosnia-Herz.", "Czechia", "Egypt", "South Korea",
  "Paraguay", "Scotland", "Australia", "Ghana", "Iran", "Tunisia",
  "DR Congo", "Cape Verde", "Iraq", "Jordan", "New Zealand", "Panama",
  "Qatar", "Saudi Arabia", "South Africa", "Uzbekistan", "Curaçao", "Haiti",
];

const TLA_TO_APP = {
  KOR: "South Korea", CIV: "Ivory Coast", BIH: "Bosnia-Herz.",
  COD: "DR Congo", CUW: "Curaçao", USA: "USA", TUR: "Turkey",
  CZE: "Czechia", CPV: "Cape Verde",
};

const PROVIDER_NAME_TO_APP = {
  "korea republic": "South Korea", "south korea": "South Korea",
  "cote d ivoire": "Ivory Coast", "ivory coast": "Ivory Coast",
  "bosnia and herzegovina": "Bosnia-Herz.", "bosnia herzegovina": "Bosnia-Herz.",
  "congo dr": "DR Congo", "dr congo": "DR Congo", "democratic republic of congo": "DR Congo",
  "united states": "USA", usa: "USA",
  turkiye: "Turkey", turkey: "Turkey",
  "czech republic": "Czechia", czechia: "Czechia",
  "cabo verde": "Cape Verde", "cape verde": "Cape Verde",
  curacao: "Curaçao",
};

function normalizeName(name) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const APP_TEAM_SET = new Set(APP_TEAMS);
const NORMALIZED_APP = {};
for (const t of APP_TEAMS) NORMALIZED_APP[normalizeName(t)] = t;

function mapTeam(team) {
  if (team.tla && TLA_TO_APP[team.tla.toUpperCase()]) return TLA_TO_APP[team.tla.toUpperCase()];
  const norm = normalizeName(team.name);
  if (PROVIDER_NAME_TO_APP[norm]) return PROVIDER_NAME_TO_APP[norm];
  if (NORMALIZED_APP[norm]) return NORMALIZED_APP[norm];
  if (APP_TEAM_SET.has(team.name)) return team.name;
  return null;
}

// ── Print helpers ─────────────────────────────────────────────────────────────
const line = (s = "") => console.log(s);
const hr = () => line("─".repeat(72));
function section(title) {
  line();
  line(`### ${title}`);
}
function sortedList(iterable) {
  return [...iterable].sort((a, b) => String(a).localeCompare(String(b)));
}

// ── Env ─────────────────────────────────────────────────────────────────────
const KEY = process.env.FOOTBALL_DATA_KEY;
const COMPETITION = process.env.FOOTBALL_DATA_COMPETITION || "WC";
const SEASON = process.env.FOOTBALL_DATA_SEASON || "2026";
const BASE_URL = process.env.FOOTBALL_DATA_BASE_URL || "https://api.football-data.org/v4";
const ALLOW_UNMAPPED = process.env.ALLOW_UNMAPPED_TEAMS === "true";

if (!KEY) {
  console.error(
    "\nERROR: FOOTBALL_DATA_KEY is not set.\n" +
      "Add it to .env (gitignored) and run:  node --env-file=.env scripts/probe-football-data.mjs\n"
  );
  process.exit(1);
}

// ── Fetch wrapper ─────────────────────────────────────────────────────────────
// Returns { ok, status, json, errorText, rateLimit }. Never throws.
let lastRateLimit = {};
async function apiGet(path) {
  const url = `${BASE_URL}${path}`;
  try {
    const res = await fetch(url, { headers: { "X-Auth-Token": KEY } });
    lastRateLimit = {
      "X-Requests-Available-Minute": res.headers.get("x-requests-available-minute"),
      "X-RequestCounter-Reset": res.headers.get("x-requestcounter-reset"),
      "Retry-After": res.headers.get("retry-after"),
    };
    const text = await res.text();
    let json = null;
    let errorText = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch (e) {
        errorText = `non-JSON body: ${text.slice(0, 200)}`;
      }
    }
    return { ok: res.ok, status: res.status, json, errorText };
  } catch (e) {
    return { ok: false, status: 0, json: null, errorText: e?.message ?? String(e) };
  }
}

// ── Report ────────────────────────────────────────────────────────────────────
async function main() {
  const warnings = [];
  const errors = [];

  hr();
  line("FOOTBALL-DATA.ORG PROBE — read-only");
  hr();
  section("CONFIG");
  line(`provider        : ${PROVIDER}`);
  line(`base URL        : ${BASE_URL}`);
  line(`competition     : ${COMPETITION}${process.env.FOOTBALL_DATA_COMPETITION ? "" : "  (default)"}`);
  line(`season          : ${SEASON}${process.env.FOOTBALL_DATA_SEASON ? "" : "  (default)"}`);
  line(`API key present : yes (${KEY.length} chars, value hidden)`);

  // 1 ── Competition ────────────────────────────────────────────────────────
  section(`COMPETITION  (GET /competitions/${COMPETITION})`);
  const compRes = await apiGet(`/competitions/${COMPETITION}`);
  line(`http status     : ${compRes.status || "FAILED"}`);
  if (!compRes.ok) {
    errors.push(`/competitions/${COMPETITION} failed (status ${compRes.status}): ${compRes.errorText ?? compRes.json?.message ?? "?"}`);
  } else {
    line(`competition name: ${compRes.json?.name ?? "(unknown)"}`);
    line(`competition id  : ${compRes.json?.id ?? "(unknown)"}`);
    line(`type            : ${compRes.json?.type ?? "(unknown)"}`);
    const cs = compRes.json?.currentSeason;
    if (cs) line(`current season  : ${cs.startDate ?? "?"} → ${cs.endDate ?? "?"} (matchday ${cs.currentMatchday ?? "?"})`);
  }

  // 2 ── Teams ──────────────────────────────────────────────────────────────
  section(`TEAMS  (GET /competitions/${COMPETITION}/teams?season=${SEASON})`);
  const teamsRes = await apiGet(`/competitions/${COMPETITION}/teams?season=${SEASON}`);
  line(`http status     : ${teamsRes.status || "FAILED"}`);
  let teams = [];
  if (!teamsRes.ok) {
    errors.push(`/teams failed (status ${teamsRes.status}): ${teamsRes.errorText ?? teamsRes.json?.message ?? "?"}`);
  } else {
    teams = Array.isArray(teamsRes.json?.teams) ? teamsRes.json.teams : [];
    line(`number of teams : ${teams.length}`);
    if (teams.length) {
      const t = teams[0];
      line(`sample team     : id=${t.id} name="${t.name}" short="${t.shortName ?? "-"}" tla=${t.tla ?? "-"} crest=${t.crest ? "yes" : "no"}`);
    }
    if (teams.length === 0) warnings.push("/teams returned 0 teams (draw may not be published yet).");
  }

  // 3 ── Matches ────────────────────────────────────────────────────────────
  section(`MATCHES  (GET /competitions/${COMPETITION}/matches?season=${SEASON})`);
  const matchesRes = await apiGet(`/competitions/${COMPETITION}/matches?season=${SEASON}`);
  line(`http status     : ${matchesRes.status || "FAILED"}`);
  let matches = [];
  const statuses = new Set();
  const stages = new Set();
  const groups = new Set();
  const matchdays = new Set();
  const matchTeamNames = new Map(); // name -> {name, tla}
  let winnersAvailable = false;
  let fullTimeAvailable = false;
  let halfTimeAvailable = false;
  let extraTimeAvailable = false;
  let penaltiesAvailable = false;

  if (!matchesRes.ok) {
    errors.push(`/matches failed (status ${matchesRes.status}): ${matchesRes.errorText ?? matchesRes.json?.message ?? "?"}`);
  } else {
    matches = Array.isArray(matchesRes.json?.matches) ? matchesRes.json.matches : [];
    line(`number of matches: ${matches.length}`);
    if (matches.length === 0) warnings.push("/matches returned 0 matches for this competition/season.");

    for (const m of matches) {
      if (typeof m.status === "string") statuses.add(m.status);
      if (typeof m.stage === "string") stages.add(m.stage);
      if (m.group) groups.add(m.group);
      if (m.matchday != null) matchdays.add(m.matchday);
      for (const side of [m.homeTeam, m.awayTeam]) {
        if (side?.name) matchTeamNames.set(side.name, { name: side.name, tla: side.tla ?? null });
      }
      const s = m.score ?? {};
      if (s.winner) winnersAvailable = true;
      if (s.fullTime && (s.fullTime.home != null || s.fullTime.away != null)) fullTimeAvailable = true;
      if (s.halfTime && (s.halfTime.home != null || s.halfTime.away != null)) halfTimeAvailable = true;
      if (s.extraTime && (s.extraTime.home != null || s.extraTime.away != null)) extraTimeAvailable = true;
      if (s.penalties && (s.penalties.home != null || s.penalties.away != null)) penaltiesAvailable = true;
    }

    line(`match statuses  : ${sortedList(statuses).join(", ") || "(none)"}`);
    line(`stages seen     : ${sortedList(stages).join(", ") || "(none)"}`);
    line(`groups seen     : ${sortedList(groups).join(", ") || "(none / not available)"}`);
    line(`matchdays seen  : ${sortedList(matchdays).join(", ") || "(none)"}`);
    line(`winners avail.  : ${winnersAvailable ? "YES" : "no"}`);
    line(`full-time avail.: ${fullTimeAvailable ? "YES" : "no"}`);
    line(`half-time avail.: ${halfTimeAvailable ? "YES" : "no"}`);
    line(`extra-time avail: ${extraTimeAvailable ? "YES" : "no"}`);
    line(`penalties avail.: ${penaltiesAvailable ? "YES" : "no"}`);

    if (matches.length) {
      const m = matches[0];
      section("SAMPLE MATCH");
      line(`  id        : ${m.id}`);
      line(`  utcDate   : ${m.utcDate}`);
      line(`  status    : ${m.status}`);
      line(`  stage     : ${m.stage}`);
      line(`  group     : ${m.group ?? "-"}`);
      line(`  matchday  : ${m.matchday ?? "-"}`);
      line(`  home      : ${m.homeTeam?.name ?? "?"} (tla ${m.homeTeam?.tla ?? "-"})`);
      line(`  away      : ${m.awayTeam?.name ?? "?"} (tla ${m.awayTeam?.tla ?? "-"})`);
      line(`  lastUpdated: ${m.lastUpdated ?? "-"}`);
      section("SAMPLE SCORE OBJECT");
      line(JSON.stringify(m.score, null, 2));
    }
  }

  // 4 ── Standings ──────────────────────────────────────────────────────────
  section(`STANDINGS  (GET /competitions/${COMPETITION}/standings?season=${SEASON})`);
  const standingsRes = await apiGet(`/competitions/${COMPETITION}/standings?season=${SEASON}`);
  line(`http status     : ${standingsRes.status || "FAILED"}`);
  if (!standingsRes.ok) {
    line(`standings avail.: NO (request failed)`);
    warnings.push(`/standings failed (status ${standingsRes.status}): ${standingsRes.errorText ?? standingsRes.json?.message ?? "?"}`);
  } else {
    const standings = Array.isArray(standingsRes.json?.standings) ? standingsRes.json.standings : [];
    const available = standings.length > 0 && standings.some((s) => Array.isArray(s.table) && s.table.length > 0);
    line(`standings avail.: ${available ? "YES" : "no"}`);
    line(`standing groups : ${standings.length}`);
    if (available) {
      const firstWithRows = standings.find((s) => Array.isArray(s.table) && s.table.length > 0);
      const row = firstWithRows.table[0];
      section("SAMPLE STANDING ROW");
      line(`  group/stage : ${firstWithRows.group ?? firstWithRows.stage} (type ${firstWithRows.type})`);
      line(`  position    : ${row.position}`);
      line(`  team        : ${row.team?.name ?? "?"}`);
      line(`  played/W/D/L: ${row.playedGames}/${row.won}/${row.draw}/${row.lost}`);
      line(`  GF/GA/GD/pts: ${row.goalsFor}/${row.goalsAgainst}/${row.goalDifference}/${row.points}`);
    } else {
      warnings.push("Standings endpoint returned no populated tables (likely empty pre-tournament).");
    }
  }

  // 5 ── Team mapping coverage ──────────────────────────────────────────────
  section("TEAM MAPPING COVERAGE");
  // Build the universe of provider team names from /teams and from match line-ups.
  const providerTeams = new Map(); // name -> {name, tla}
  for (const t of teams) providerTeams.set(t.name, { name: t.name, tla: t.tla ?? null });
  for (const [name, info] of matchTeamNames) if (!providerTeams.has(name)) providerTeams.set(name, info);

  line(`distinct provider team names : ${providerTeams.size}`);

  const mapped = [];
  const unmapped = [];
  const seenAppTeams = new Set();
  for (const info of providerTeams.values()) {
    const app = mapTeam(info);
    if (app) {
      seenAppTeams.add(app);
      mapped.push(info.name === app ? app : `${info.name} -> ${app}`);
    } else {
      unmapped.push(info.name);
    }
  }
  line(`mapped to app teams          : ${mapped.length}`);
  line(`UNMAPPED                     : ${unmapped.length}`);

  if (providerTeams.size) {
    line("\nALL PROVIDER TEAM NAMES:");
    for (const n of sortedList([...providerTeams.keys()])) {
      const app = mapTeam(providerTeams.get(n));
      line(`  ${n}${app ? (app === n ? "" : ` -> ${app}`) : "   [UNMAPPED]"}`);
    }
  }

  if (unmapped.length) {
    line("\nUNMAPPED TEAMS  (need a mappings.ts entry or a constants fix):");
    for (const u of sortedList(unmapped)) line(`  ${u}`);
    warnings.push(`${unmapped.length} provider team name(s) do not map to any app team.`);
  } else if (providerTeams.size) {
    line("\nAll provider team names map to known app teams. ✔");
  }

  // App teams not seen in football-data results.
  const missingAppTeams = APP_TEAMS.filter((t) => !seenAppTeams.has(t));
  if (providerTeams.size && missingAppTeams.length) {
    line(`\nApp teams NOT seen in football-data (${missingAppTeams.length}):`);
    line(`  ${sortedList(missingAppTeams).join(", ")}`);
  }

  // ── Rate-limit headers ────────────────────────────────────────────────────
  section("RATE-LIMIT HEADERS (from last request)");
  const rlEntries = Object.entries(lastRateLimit).filter(([, v]) => v != null);
  if (rlEntries.length) {
    for (const [k, v] of rlEntries) line(`  ${k}: ${v}`);
  } else {
    line("  (none present)");
  }

  // ── Warnings / errors ───────────────────────────────────────────────────────
  section("WARNINGS");
  if (warnings.length === 0) line("none");
  else warnings.forEach((w, i) => line(`  ${i + 1}. ${w}`));

  section("ERRORS");
  if (errors.length === 0) line("none");
  else errors.forEach((e, i) => line(`  ${i + 1}. ${e}`));

  line();
  hr();
  line("Probe complete. No data was written. No Supabase access was performed.");
  hr();

  if (unmapped.length > 0 && !ALLOW_UNMAPPED) {
    line();
    line(`EXIT 1: ${unmapped.length} unmapped team(s). Set ALLOW_UNMAPPED_TEAMS=true to override.`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("\nUNEXPECTED ERROR while running probe:");
  console.error(e?.stack ?? e?.message ?? String(e));
  process.exit(1);
});
