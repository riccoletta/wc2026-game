import { ROUND_ORDER } from "./constants";
import { scoreKnockoutMatch } from "./knockout-helpers";
import type {
  BucketPick, GroupPrediction, GroupResult, KnockoutMatch,
  KnockoutPrediction, Member, TeamProgress,
} from "./types";

export type ScoreBreakdown = {
  userId: string;
  displayName: string;
  bucket: number;
  groups: number;
  knockout: number;
  total: number;
  tournamentComplete: boolean;
};

function teamRound(tp: TeamProgress[], team: string): number {
  const r = tp.find((x) => x.team === team);
  return r ? (ROUND_ORDER[r.round] ?? 0) : -1; // -1 = no result yet
}

// Per-tier point ceilings. The three tiers carry different weight — a further
// run in a top tier is worth more than in a weak one — but they still sum to
// the 60-point bucket max (30 + 20 + 10). Anything unrecognised falls back to
// 20 so a mislabelled tier degrades gracefully rather than scoring 0.
const TIER_MAX: Record<number, number> = { 1: 30, 2: 20, 3: 10 };

export function bucketTierMax(tier: string): number {
  const n = Number(String(tier).replace(/\D/g, ""));
  return TIER_MAX[n] ?? 20;
}

// Bucket scoring per tier — max `max` pt (30/20/10 for tiers 1/2/3). Points come
// from the rank of the outcome (round reached) among the DISTINCT outcomes
// present in the tier, spread linearly from 0 (earliest out) to `max`
// (furthest). Every player whose team reached the same round shares that
// level's points, so a tie for furthest is `max` for all of them — not an
// average of adjacent player positions. This is the "media dei punti delle
// posizioni occupate" from the rules: when players tie, they collapse onto a
// single outcome position rather than splitting adjacent ranks. When every team
// reached the same round there is no spread, so everyone lands on the midpoint
// (max/2 → 15/10/5). Teams with no result yet always score 0.
export function scoreBucketTier(
  picks: { userId: string; team: string }[],
  tp: TeamProgress[],
  max = 20
): Map<string, number> {
  const out = new Map<string, number>();
  if (picks.length === 0) return out;
  if (picks.length === 1) {
    out.set(picks[0].userId, teamRound(tp, picks[0].team) >= 0 ? max : 0);
    return out;
  }
  // Per-user round value (treat -1 as 0 for ranking but 0 pts shown).
  const rows = picks.map((p) => {
    const r = teamRound(tp, p.team);
    return { userId: p.userId, val: Math.max(0, r), hasResult: r >= 0 };
  });
  // Distinct outcome values, best (furthest) first. Ranking over distinct
  // outcomes — not over player positions — is what caps each tier at `max` and
  // keeps ties for furthest at `max` rather than averaging down.
  const distinct = [...new Set(rows.map((r) => r.val))].sort((a, b) => b - a);
  const D = distinct.length;
  const pointsFor = (val: number): number => {
    if (D === 1) return max / 2; // everyone tied → no spread → midpoint
    const rank = distinct.indexOf(val); // 0 = furthest
    return Math.round((max * (D - 1 - rank)) / (D - 1));
  };
  for (const r of rows) {
    out.set(r.userId, r.hasResult ? pointsFor(r.val) : 0);
  }
  return out;
}

export function scoreBucketAll(
  picks: BucketPick[],
  tp: TeamProgress[]
): Map<string, number> {
  const total = new Map<string, number>();
  const byTier = new Map<string, { userId: string; team: string }[]>();
  for (const p of picks) {
    if (!byTier.has(p.tier)) byTier.set(p.tier, []);
    byTier.get(p.tier)!.push({ userId: p.user_id, team: p.team });
  }
  for (const [tier, tierPicks] of byTier) {
    const tierScores = scoreBucketTier(tierPicks, tp, bucketTierMax(tier));
    for (const [u, pts] of tierScores) {
      total.set(u, (total.get(u) ?? 0) + pts);
    }
  }
  return total;
}

// Pure bucket simulation for a single tier — reuses scoreBucketTier so the
// math stays identical to the leaderboard. Used by the bucket:sim CLI to force
// bucket scoring even though the product only assigns buckets once the
// tournament is complete. Names are used as identities; results map back by
// index so duplicate names never collide.
export type BucketSimPick = { name: string; team: string };
export type BucketSimProgress = { team: string; round: string };
export type BucketSimRow = { name: string; team: string; round: string; points: number };

export function scoreBucketSimulation(input: {
  tier: string;
  picks: BucketSimPick[];
  teamProgress: BucketSimProgress[];
}): BucketSimRow[] {
  const tp: TeamProgress[] = input.teamProgress.map((x) => ({
    id: "", room_id: "", team: x.team, round: x.round,
  }));
  const picks = input.picks.map((p, i) => ({ userId: String(i), team: p.team }));
  const scores = scoreBucketTier(picks, tp, bucketTierMax(input.tier));
  return input.picks.map((p, i) => {
    const prog = input.teamProgress.find((x) => x.team === p.team);
    return {
      name: p.name,
      team: p.team,
      round: prog ? prog.round : "",
      points: scores.get(String(i)) ?? 0,
    };
  });
}

export function scoreGroups(
  preds: GroupPrediction[],
  results: GroupResult[]
): Map<string, number> {
  const out = new Map<string, number>();
  const byGroup = new Map<string, GroupResult>();
  for (const r of results) byGroup.set(r.group_letter, r);

  for (const p of preds) {
    const r = byGroup.get(p.group_letter);
    if (!r || !r.first_place || !r.second_place) continue;
    let pts = 0;
    if (p.first_place === r.first_place) pts += 2;
    else if (p.first_place === r.second_place) pts += 1;
    if (p.second_place === r.second_place) pts += 2;
    else if (p.second_place === r.first_place) pts += 1;
    out.set(p.user_id, (out.get(p.user_id) ?? 0) + pts);
  }
  return out;
}

export function scoreKnockout(
  preds: KnockoutPrediction[],
  matches: KnockoutMatch[]
): Map<string, number> {
  const out = new Map<string, number>();
  const byId = new Map<string, KnockoutMatch>();
  for (const m of matches) byId.set(m.id, m);

  for (const p of preds) {
    const m = byId.get(p.match_id);
    if (!m) continue;
    const pts = scoreKnockoutMatch(p, m);
    if (pts !== null && pts > 0) {
      out.set(p.user_id, (out.get(p.user_id) ?? 0) + pts);
    }
  }
  return out;
}

export function isTournamentComplete(koMatches: KnockoutMatch[]): boolean {
  return koMatches.some((m) => m.round === "final" && m.winner !== null);
}

export function buildLeaderboard(
  members: Member[],
  bucketPicks: BucketPick[],
  tp: TeamProgress[],
  groupPreds: GroupPrediction[],
  groupResults: GroupResult[],
  koMatches: KnockoutMatch[],
  koPreds: KnockoutPrediction[]
): ScoreBreakdown[] {
  const complete = isTournamentComplete(koMatches);
  const b = complete ? scoreBucketAll(bucketPicks, tp) : new Map<string, number>();
  const g = scoreGroups(groupPreds, groupResults);
  const k = scoreKnockout(koPreds, koMatches);

  const rows: ScoreBreakdown[] = members.map((m) => {
    const bucket = round1(b.get(m.user_id) ?? 0);
    const groups = round1(g.get(m.user_id) ?? 0);
    const knockout = round1(k.get(m.user_id) ?? 0);
    return {
      userId: m.user_id,
      displayName: m.display_name,
      bucket, groups, knockout,
      total: round1(bucket + groups + knockout),
      tournamentComplete: complete,
    };
  });
  rows.sort((a, b) => b.total - a.total);
  return rows;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
