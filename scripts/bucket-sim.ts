/**
 * Bucket simulator CLI.
 *
 * Forces bucket scoring for a single tier, independent of the product rule that
 * only assigns bucket points once the tournament is complete. The math is NOT
 * reimplemented here — it delegates to scoreBucketSimulation, which reuses the
 * same scoreBucketTier function the live leaderboard uses.
 *
 * Usage:
 *   npm run bucket:sim -- \
 *     --tier 1 \
 *     --picks "Paolo=Argentina,Riccardo=France,Matteo=France" \
 *     --progress "Argentina=r16,France=winner"
 */
import { scoreBucketSimulation } from "../src/lib/scoring";
import { ROUND_ORDER } from "../src/lib/constants";

const VALID_ROUNDS = Object.keys(ROUND_ORDER); // gs_out, r32, r16, qf, sf, final, winner

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      fail(`Missing value for --${key}`);
    }
    out[key] = value;
    i++;
  }
  return out;
}

// Parse "A=1,B=2" into pairs, validating the "key=value" shape of each entry.
function parsePairs(raw: string, flag: string): { key: string; value: string }[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((entry) => {
      const parts = entry.split("=");
      if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {
        fail(`Invalid ${flag} entry "${entry}" — expected format Name=Value`);
      }
      return { key: parts[0].trim(), value: parts[1].trim() };
    });
}

function pad(s: string, width: number): string {
  return s.length >= width ? s : s + " ".repeat(width - s.length);
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (!args.tier) fail("Missing --tier (e.g. --tier 1)");
  if (!args.picks) fail('Missing --picks (e.g. --picks "Paolo=Argentina,Riccardo=France")');
  if (!args.progress) fail('Missing --progress (e.g. --progress "Argentina=r16,France=winner")');

  const tierNum = Number(args.tier);
  if (!Number.isInteger(tierNum) || tierNum <= 0) {
    fail(`Invalid --tier "${args.tier}" — expected a positive integer`);
  }
  const tierLabel = `Tier ${tierNum}`;

  const picks = parsePairs(args.picks, "--picks").map((p) => ({ name: p.key, team: p.value }));
  if (picks.length === 0) fail("No picks provided in --picks");

  const progressPairs = parsePairs(args.progress, "--progress");
  const teamProgress = progressPairs.map((p) => ({ team: p.key, round: p.value }));

  // Validate rounds.
  for (const { team, round } of teamProgress) {
    if (!VALID_ROUNDS.includes(round)) {
      fail(
        `Invalid round "${round}" for team "${team}". Valid rounds: ${VALID_ROUNDS.join(", ")}`,
      );
    }
  }

  // Every picked team must have a progress entry — otherwise scoring would
  // silently treat it as "no result" (0 pts), which hides a user mistake.
  const progressTeams = new Set(teamProgress.map((p) => p.team));
  for (const pick of picks) {
    if (!progressTeams.has(pick.team)) {
      fail(`Missing progress for team: ${pick.team}`);
    }
  }

  const rows = scoreBucketSimulation({ tier: tierLabel, picks, teamProgress });

  // --- Output -------------------------------------------------------------
  console.log(`Bucket simulator — ${tierLabel}`);
  console.log("");

  console.log("Team progress:");
  const teamW = Math.max(...teamProgress.map((p) => p.team.length), "Team".length);
  for (const { team, round } of teamProgress) {
    console.log(`${pad(team, teamW)} → ${round}`);
  }
  console.log("");

  console.log("Results:");
  const nameW = Math.max(...rows.map((r) => r.name.length), "Player".length);
  const pickW = Math.max(...rows.map((r) => r.team.length), "Pick".length);
  const roundW = Math.max(...rows.map((r) => r.round.length), "Round".length);
  console.log(
    `${pad("Player", nameW)}  ${pad("Pick", pickW)}  ${pad("Round", roundW)}  Points`,
  );
  for (const r of rows) {
    console.log(
      `${pad(r.name, nameW)}  ${pad(r.team, pickW)}  ${pad(r.round, roundW)}  ${r.points}`,
    );
  }
}

main();
