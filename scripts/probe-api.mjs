// Local, READ-ONLY probe for API-Football (api-sports.io v3).
//
// Safety contract (see task brief):
//   - Does NOT import Supabase.
//   - Does NOT read SUPABASE_SERVICE_ROLE_KEY.
//   - Does NOT write anything anywhere (no DB, no files).
//   - Does NOT execute any app route.
// It only performs outbound GET requests to the football API and prints a report.
//
// Run with:  node --env-file=.env scripts/probe-api.mjs   (or: npm run api:probe)

const PROVIDER = "API-Football (api-sports.io)";
const API_BASE = "https://v3.football.api-sports.io";

// ── Team mapping ────────────────────────────────────────────────────────────
// MIRRORED from src/lib/constants.ts. This script is plain .mjs and cannot import
// the TypeScript module, so the relevant data is duplicated here. If constants.ts
// changes, update this block too. The probe flags any drift as UNMAPPED teams.
const API_NAMES = {
  "South Korea": "Korea Republic",
  "Ivory Coast": "Côte d'Ivoire",
  "Bosnia-Herz.": "Bosnia and Herzegovina",
  "DR Congo": "Congo DR",
  "Curaçao": "Curacao",
  "USA": "United States",
};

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

// Reverse lookup: API name → app display name (identity if no explicit mapping).
const REVERSE_API_NAMES = Object.fromEntries(
  Object.entries(API_NAMES).map(([app, api]) => [api, app]),
);
function fromApiName(apiName) {
  return REVERSE_API_NAMES[apiName] ?? apiName;
}
const APP_TEAM_SET = new Set(APP_TEAMS);

// ── Fixture status categorisation (API-Football status.short codes) ──────────
const STATUS = {
  finished: new Set(["FT", "AET", "PEN", "AWD", "WO"]),
  live: new Set(["1H", "HT", "2H", "ET", "BT", "P", "SUSP", "INT", "LIVE"]),
  upcoming: new Set(["TBD", "NS"]),
  postponedCancelled: new Set(["PST", "CANC", "ABD"]),
};
function categorise(short) {
  if (STATUS.finished.has(short)) return "finished";
  if (STATUS.live.has(short)) return "live";
  if (STATUS.upcoming.has(short)) return "upcoming";
  if (STATUS.postponedCancelled.has(short)) return "postponedCancelled";
  return "other";
}

// ── Small print helpers ──────────────────────────────────────────────────────
const line = (s = "") => console.log(s);
const hr = () => line("─".repeat(72));
function section(title) {
  line();
  line(`### ${title}`);
}
function sortedList(iterable) {
  return [...iterable].sort((a, b) => String(a).localeCompare(String(b)));
}

// ── Env ───────────────────────────────────────────────────────────────────────
const API_FOOTBALL_KEY = process.env.API_FOOTBALL_KEY;
const LEAGUE_ID = process.env.API_FOOTBALL_LEAGUE_ID || "1";
const SEASON = process.env.API_FOOTBALL_SEASON || "2026";

if (!API_FOOTBALL_KEY) {
  console.error(
    "\nERROR: API_FOOTBALL_KEY is not set.\n" +
      "Add it to .env (gitignored) and run:  node --env-file=.env scripts/probe-api.mjs\n",
  );
  process.exit(1);
}

// ── Fetch wrapper ─────────────────────────────────────────────────────────────
// Returns { ok, status, json, errorText, apiErrors }. Never throws; the report
// surfaces problems instead of crashing the run.
async function apiGet(path) {
  const url = `${API_BASE}${path}`;
  try {
    const res = await fetch(url, {
      headers: { "x-apisports-key": API_FOOTBALL_KEY },
    });
    let json = null;
    let parseError = null;
    try {
      json = await res.json();
    } catch (e) {
      parseError = e?.message ?? String(e);
    }
    // API-Football returns HTTP 200 even for auth/quota problems, carrying an
    // `errors` field (array when empty, object with messages when present).
    let apiErrors = null;
    if (json && json.errors) {
      const e = json.errors;
      if (Array.isArray(e)) {
        if (e.length) apiErrors = e;
      } else if (typeof e === "object" && Object.keys(e).length) {
        apiErrors = e;
      }
    }
    return {
      ok: res.ok && !parseError,
      status: res.status,
      json,
      errorText: parseError,
      apiErrors,
    };
  } catch (e) {
    return { ok: false, status: 0, json: null, errorText: e?.message ?? String(e), apiErrors: null };
  }
}

// ── Report ────────────────────────────────────────────────────────────────────
async function main() {
  const warnings = [];

  hr();
  line("API-FOOTBALL PROBE — read-only");
  hr();
  section("CONFIG");
  line(`provider        : ${PROVIDER}`);
  line(`base URL        : ${API_BASE}`);
  line(`league id used  : ${LEAGUE_ID}${process.env.API_FOOTBALL_LEAGUE_ID ? "" : "  (default — env not set)"}`);
  line(`season used     : ${SEASON}${process.env.API_FOOTBALL_SEASON ? "" : "  (default — env not set)"}`);
  line(`API key present : yes (${API_FOOTBALL_KEY.length} chars, value hidden)`);

  // 1 ── Verify league identity ───────────────────────────────────────────────
  section("LEAGUE IDENTITY  (GET /leagues?search=world cup)");
  const leagues = await apiGet(`/leagues?search=${encodeURIComponent("world cup")}`);
  if (!leagues.ok || leagues.apiErrors) {
    line("status: REQUEST FAILED");
    if (leagues.status) line(`http status: ${leagues.status}`);
    if (leagues.errorText) line(`error: ${leagues.errorText}`);
    if (leagues.apiErrors) line(`api errors: ${JSON.stringify(leagues.apiErrors)}`);
    warnings.push("/leagues search failed — could not confirm the World Cup league id.");
  } else {
    const found = Array.isArray(leagues.json?.response) ? leagues.json.response : [];
    line(`leagues matching "world cup": ${found.length}`);
    const candidates = found.map((item) => {
      const id = item?.league?.id;
      const name = item?.league?.name;
      const type = item?.league?.type;
      const country = item?.country?.name;
      const seasons = Array.isArray(item?.seasons) ? item.seasons.map((s) => s.year) : [];
      const hasSeason = seasons.includes(Number(SEASON));
      return { id, name, type, country, hasSeason, seasonCount: seasons.length };
    });
    for (const c of candidates) {
      const flag = String(c.id) === String(LEAGUE_ID) ? " <- LEAGUE_ID in use" : "";
      const seasonNote = c.hasSeason ? `has ${SEASON}` : `NO ${SEASON}`;
      line(`  id=${c.id}  "${c.name}"  type=${c.type}  country=${c.country}  (${seasonNote})${flag}`);
    }

    const match = candidates.find((c) => String(c.id) === String(LEAGUE_ID));
    if (!match) {
      line(`\nplausible WC league: UNCONFIRMED — id ${LEAGUE_ID} not in the search results`);
      warnings.push(
        `LEAGUE_ID=${LEAGUE_ID} did not appear in the "world cup" search results. Verify the correct id before trusting any sync.`,
      );
    } else {
      const nameLooksWC = /world cup/i.test(match.name || "");
      line(`\nplausible WC league: ${nameLooksWC ? "YES" : "MAYBE"} — id ${LEAGUE_ID} = "${match.name}" (${match.country})`);
      if (!nameLooksWC) warnings.push(`LEAGUE_ID=${LEAGUE_ID} name "${match.name}" does not contain "World Cup".`);
      if (!match.hasSeason) warnings.push(`LEAGUE_ID=${LEAGUE_ID} does not list season ${SEASON}.`);
    }
  }

  // 2 ── Fixtures ───────────────────────────────────────────────────────────────
  section(`FIXTURES  (GET /fixtures?league=${LEAGUE_ID}&season=${SEASON})`);
  const fixturesRes = await apiGet(`/fixtures?league=${LEAGUE_ID}&season=${SEASON}`);
  let fixtures = [];
  if (!fixturesRes.ok || fixturesRes.apiErrors) {
    line("status: REQUEST FAILED");
    if (fixturesRes.status) line(`http status: ${fixturesRes.status}`);
    if (fixturesRes.errorText) line(`error: ${fixturesRes.errorText}`);
    if (fixturesRes.apiErrors) line(`api errors: ${JSON.stringify(fixturesRes.apiErrors)}`);
    warnings.push("/fixtures request failed — no fixture data to analyse.");
  } else if (!Array.isArray(fixturesRes.json?.response)) {
    line("status: UNEXPECTED SHAPE — `response` is not an array");
    line(`raw keys: ${fixturesRes.json ? Object.keys(fixturesRes.json).join(", ") : "(none)"}`);
    warnings.push("/fixtures returned an unexpected shape (response is not an array).");
  } else {
    fixtures = fixturesRes.json.response;
    line(`total fixtures returned : ${fixtures.length}`);
    if (fixtures.length === 0) {
      warnings.push(
        `0 fixtures for league=${LEAGUE_ID} season=${SEASON}. The draw may not be published yet, or the league/season is wrong.`,
      );
    }

    const counts = { finished: 0, live: 0, upcoming: 0, postponedCancelled: 0, other: 0 };
    const statuses = new Set();
    const rounds = new Set();
    const apiTeamNames = new Set();
    let shapeIssue = false;

    for (const fx of fixtures) {
      const short = fx?.fixture?.status?.short;
      if (typeof short !== "string") shapeIssue = true;
      else {
        statuses.add(short);
        counts[categorise(short)]++;
      }
      const round = fx?.league?.round;
      if (typeof round === "string") rounds.add(round);
      else shapeIssue = true;

      const home = fx?.teams?.home?.name;
      const away = fx?.teams?.away?.name;
      if (typeof home === "string") apiTeamNames.add(home);
      else shapeIssue = true;
      if (typeof away === "string") apiTeamNames.add(away);
      else shapeIssue = true;
    }

    line(`upcoming                : ${counts.upcoming}`);
    line(`live                    : ${counts.live}`);
    line(`finished                : ${counts.finished}`);
    line(`postponed/cancelled     : ${counts.postponedCancelled}`);
    if (counts.other) line(`other/uncategorised     : ${counts.other}`);
    line(`distinct statuses       : ${sortedList(statuses).join(", ") || "(none)"}`);

    section("DISTINCT league.round VALUES");
    if (rounds.size === 0) {
      line("(none)");
    } else {
      for (const r of sortedList(rounds)) line(`  ${r}`);
    }

    section("SAMPLE FIXTURE (normalised)");
    if (fixtures.length) {
      const f = fixtures[0];
      const sample = {
        fixtureId: f?.fixture?.id ?? null,
        date: f?.fixture?.date ?? null,
        status: f?.fixture?.status?.short ?? null,
        round: f?.league?.round ?? null,
        home: f?.teams?.home?.name ?? null,
        away: f?.teams?.away?.name ?? null,
        score: `${f?.goals?.home ?? "-"}–${f?.goals?.away ?? "-"}`,
        penalties: `${f?.score?.penalty?.home ?? "-"}–${f?.score?.penalty?.away ?? "-"}`,
        homeWinner: f?.teams?.home?.winner ?? null,
        awayWinner: f?.teams?.away?.winner ?? null,
      };
      for (const [k, v] of Object.entries(sample)) {
        line(`  ${k.padEnd(11)}: ${v}`);
      }
    } else {
      line("(no fixtures to sample)");
    }

    // Team mapping coverage
    section("TEAM MAPPING COVERAGE");
    line(`distinct API team names : ${apiTeamNames.size}`);
    const mapped = [];
    const unmapped = [];
    for (const apiName of apiTeamNames) {
      const appName = fromApiName(apiName);
      if (APP_TEAM_SET.has(appName)) {
        mapped.push(apiName === appName ? appName : `${apiName} -> ${appName}`);
      } else {
        unmapped.push(apiName);
      }
    }
    line(`mapped to app teams     : ${mapped.length}`);
    line(`UNMAPPED                : ${unmapped.length}`);

    if (mapped.length) {
      line("\nMAPPED TEAMS:");
      for (const m of sortedList(mapped)) line(`  ${m}`);
    }
    if (unmapped.length) {
      line("\nUNMAPPED TEAMS  (need an API_NAMES entry or a constants fix):");
      for (const u of sortedList(unmapped)) line(`  ${u}`);
      warnings.push(
        `${unmapped.length} API team name(s) do not map to any app team. See UNMAPPED TEAMS above.`,
      );
    } else if (apiTeamNames.size) {
      line("\nAll API team names map to known app teams. ✔");
    }

    // App teams that never appeared in any fixture (informational).
    const seenAppTeams = new Set([...apiTeamNames].map(fromApiName));
    const missingAppTeams = APP_TEAMS.filter((t) => !seenAppTeams.has(t));
    if (apiTeamNames.size && missingAppTeams.length) {
      line(`\nApp teams NOT seen in fixtures (${missingAppTeams.length}):`);
      line(`  ${sortedList(missingAppTeams).join(", ")}`);
    }

    if (shapeIssue) {
      warnings.push("Some fixtures had missing/non-string fields (status.short, league.round, or team names).");
    }
  }

  // 3 ── Standings (optional) ─────────────────────────────────────────────────
  section(`STANDINGS  (GET /standings?league=${LEAGUE_ID}&season=${SEASON})`);
  const standingsRes = await apiGet(`/standings?league=${LEAGUE_ID}&season=${SEASON}`);
  if (!standingsRes.ok || standingsRes.apiErrors) {
    line("standings available : NO (request failed)");
    if (standingsRes.status) line(`http status: ${standingsRes.status}`);
    if (standingsRes.errorText) line(`error: ${standingsRes.errorText}`);
    if (standingsRes.apiErrors) line(`api errors: ${JSON.stringify(standingsRes.apiErrors)}`);
  } else {
    const resp = Array.isArray(standingsRes.json?.response) ? standingsRes.json.response : [];
    const groups = resp[0]?.league?.standings;
    const available = Array.isArray(groups) && groups.length > 0;
    line(`standings available : ${available ? "YES" : "no"}`);
    if (available) line(`groups/tables found : ${groups.length}`);
    else warnings.push("Standings endpoint returned no tables (may be empty pre-tournament).");
  }

  // ── Warnings summary ──────────────────────────────────────────────────────
  section("WARNINGS");
  if (warnings.length === 0) {
    line("none");
  } else {
    warnings.forEach((w, i) => line(`  ${i + 1}. ${w}`));
  }

  line();
  hr();
  line("Probe complete. No data was written. No Supabase access was performed.");
  hr();
}

main().catch((e) => {
  console.error("\nUNEXPECTED ERROR while running probe:");
  console.error(e?.stack ?? e?.message ?? String(e));
  process.exit(1);
});
