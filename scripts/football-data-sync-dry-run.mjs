// DRY-RUN sync planner for football-data.org.
//
// Imports the real integration layer (src/lib/football-data/*) so it exercises
// the same code a future sync would use — but it NEVER writes anything.
//
// Safety contract:
//   - Does NOT import Supabase (the integration layer it imports does not either).
//   - Does NOT read Supabase env vars.
//   - Does NOT write to any DB or file.
//   - Does NOT call any app route.
//
// Run with:  node --env-file=.env scripts/football-data-sync-dry-run.mjs
//        (or: npm run football-data:sync:dry)
//
// Exits 1 if: required env missing, API call fails, response shape invalid,
// there are no matches, or unmapped teams exist (unless ALLOW_UNMAPPED_TEAMS=true).

import { fetchFootballDataSnapshot } from "../src/lib/football-data/client.ts";
import { normalizeSnapshot } from "../src/lib/football-data/normalize.ts";
import { buildFootballDataSyncPlan } from "../src/lib/football-data/sync-plan.ts";
import {
  FootballDataConfigError,
  FootballDataError,
} from "../src/lib/football-data/errors.ts";

const ALLOW_UNMAPPED = process.env.ALLOW_UNMAPPED_TEAMS === "true";

const line = (s = "") => console.log(s);
const hr = () => line("─".repeat(72));
function section(title) {
  line();
  line(`### ${title}`);
}
function fail(msg) {
  line();
  line(`EXIT 1: ${msg}`);
  process.exit(1);
}

async function main() {
  hr();
  line("FOOTBALL-DATA.ORG SYNC — DRY RUN (no writes)");
  hr();

  // ── Fetch ───────────────────────────────────────────────────────────────
  let raw;
  try {
    raw = await fetchFootballDataSnapshot();
  } catch (e) {
    if (e instanceof FootballDataConfigError) fail(`Configuration error: ${e.message}`);
    if (e instanceof FootballDataError) fail(`Provider/API error: ${e.message}`);
    fail(`Unexpected fetch error: ${e?.message ?? String(e)}`);
  }

  // ── Shape validation ──────────────────────────────────────────────────────
  if (!Array.isArray(raw.matches) || !Array.isArray(raw.teams)) {
    fail("Invalid response shape: expected arrays for matches and teams.");
  }
  if (raw.matches.length === 0) {
    fail("No matches returned for this competition/season — nothing to plan.");
  }

  // ── Normalize + plan ──────────────────────────────────────────────────────
  const snapshot = normalizeSnapshot(raw);
  const plan = buildFootballDataSyncPlan(snapshot, { roomId: null });

  section("SNAPSHOT");
  line(`competition : ${snapshot.competition.name ?? "?"} (${snapshot.competition.code})`);
  line(`season      : ${snapshot.competition.season}`);
  line(`fetchedAt   : ${snapshot.fetchedAt}`);
  const rl = raw.rateLimit ?? {};
  const rlStr = Object.entries(rl).filter(([, v]) => v != null).map(([k, v]) => `${k}=${v}`).join(", ");
  line(`rate-limit  : ${rlStr || "(none present)"}`);

  section("MATCH RESOLUTION");
  line(`  total matches               : ${plan.summary.matchesSeen}`);
  line(`  resolved matches            : ${plan.summary.matchesResolved}`);
  line(`  unresolved matches          : ${plan.summary.matchesUnresolved}`);
  line(`  knockout fixtures skipped   : ${plan.summary.knockoutFixturesSkipped}`);
  line(`  real unmapped teams         : ${plan.unmappedTeams.length}`);

  section("SYNC PLAN SUMMARY");
  for (const [k, v] of Object.entries(plan.summary)) {
    line(`  ${k.padEnd(24)}: ${v}`);
  }

  section("WARNINGS");
  if (plan.warnings.length === 0) line("  none");
  else
    plan.warnings.forEach((w, i) =>
      line(`  ${i + 1}. [${w.code}] ${w.message}${w.context ? ` ${JSON.stringify(w.context)}` : ""}`)
    );

  section("REAL UNMAPPED TEAMS (concrete teams with no app mapping)");
  if (plan.unmappedTeams.length === 0) line("  none");
  else plan.unmappedTeams.forEach((t) => line(`  ${t}`));

  // ── Sample rows that WOULD be upserted ──────────────────────────────────────
  const sample = (label, rows) => {
    section(`SAMPLE ${label} (${rows.length} total, showing up to 3)`);
    if (rows.length === 0) {
      line("  (none)");
      return;
    }
    rows.slice(0, 3).forEach((r) => line(`  ${JSON.stringify(r)}`));
  };
  sample("group_standings rows", plan.groupStandingsToUpsert);
  sample("group_results rows", plan.groupResultsToUpsert);
  sample("knockout_matches rows", plan.knockoutMatchesToUpsert);
  sample("team_progress rows", plan.teamProgressToUpsert);

  line();
  hr();
  line("Dry run complete. No data was written. No Supabase access was performed.");
  hr();

  if (plan.unmappedTeams.length > 0 && !ALLOW_UNMAPPED) {
    fail(
      `${plan.unmappedTeams.length} unmapped team(s). Fix mappings.ts or set ALLOW_UNMAPPED_TEAMS=true to override.`
    );
  }
}

main().catch((e) => {
  console.error("\nUNEXPECTED ERROR while running dry run:");
  console.error(e?.stack ?? e?.message ?? String(e));
  process.exit(1);
});
