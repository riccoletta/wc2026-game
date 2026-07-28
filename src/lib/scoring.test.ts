import { describe, it, expect } from "vitest";
import { scoreGroups, scoreKnockout, scoreBucketTier, scoreBucketAll, scoreBucketSimulation, buildLeaderboard, isTournamentComplete } from "./scoring";
import type {
  GroupPrediction, GroupResult, KnockoutMatch, KnockoutPrediction,
  BucketPick, TeamProgress, Member,
} from "./types";

// ---------------------------------------------------------------------------
// Helpers to build minimal fixtures
// ---------------------------------------------------------------------------

const R = "room-1";
let _id = 0;
const uid = () => `u-${++_id}`;
const mid = () => `m-${++_id}`;

function gPred(userId: string, group: string, first: string, second: string): GroupPrediction {
  return { id: mid(), room_id: R, user_id: userId, group_letter: group, first_place: first, second_place: second };
}
function gRes(group: string, first: string | null, second: string | null): GroupResult {
  return { id: mid(), room_id: R, group_letter: group, first_place: first, second_place: second };
}
function koMatch(id: string, t1: string, t2: string, winner: string | null, s1: number | null, s2: number | null, round = "r32"): KnockoutMatch {
  return { id, room_id: R, round, team1: t1, team2: t2, winner, match_order: 1, api_fixture_id: null, team1_score: s1, team2_score: s2, kickoff_at: null };
}
function koPred(userId: string, matchId: string, winner: string, s1: number | null, s2: number | null): KnockoutPrediction {
  return { id: mid(), room_id: R, user_id: userId, match_id: matchId, predicted_winner: winner, predicted_team1_score: s1, predicted_team2_score: s2 };
}
function bPick(userId: string, tier: string, team: string): BucketPick {
  return { id: mid(), room_id: R, user_id: userId, tier, team };
}
function tProg(team: string, round: string): TeamProgress {
  return { id: mid(), room_id: R, team, round };
}
function member(userId: string, name: string): Member {
  return { id: mid(), room_id: R, user_id: userId, display_name: name, email: null, is_admin: false, onboarding_done: true };
}

// ---------------------------------------------------------------------------
// GROUPS
// ---------------------------------------------------------------------------

describe("scoreGroups", () => {
  it("exact match = 4 pts", () => {
    const u = uid();
    const pts = scoreGroups(
      [gPred(u, "A", "Spain", "France")],
      [gRes("A", "Spain", "France")],
    );
    expect(pts.get(u)).toBe(4);
  });

  it("swapped 1st/2nd = 2 pts", () => {
    const u = uid();
    const pts = scoreGroups(
      [gPred(u, "A", "Spain", "France")],
      [gRes("A", "France", "Spain")],
    );
    expect(pts.get(u)).toBe(2);
  });

  it("all wrong = 0 pts", () => {
    const u = uid();
    const pts = scoreGroups(
      [gPred(u, "A", "Spain", "France")],
      [gRes("A", "Germany", "Brazil")],
    );
    expect(pts.get(u) ?? 0).toBe(0);
  });

  it("only 1st correct = 2 pts", () => {
    const u = uid();
    const pts = scoreGroups(
      [gPred(u, "A", "Spain", "Italy")],
      [gRes("A", "Spain", "France")],
    );
    expect(pts.get(u)).toBe(2);
  });

  it("only 2nd correct = 2 pts", () => {
    const u = uid();
    const pts = scoreGroups(
      [gPred(u, "A", "Italy", "France")],
      [gRes("A", "Spain", "France")],
    );
    expect(pts.get(u)).toBe(2);
  });

  it("1st predicted is actually 2nd (only) = 1 pt", () => {
    const u = uid();
    const pts = scoreGroups(
      [gPred(u, "A", "France", "Italy")],
      [gRes("A", "Spain", "France")],
    );
    expect(pts.get(u)).toBe(1);
  });

  it("no result yet = 0 pts (null places)", () => {
    const u = uid();
    const pts = scoreGroups(
      [gPred(u, "A", "Spain", "France")],
      [gRes("A", null, null)],
    );
    expect(pts.get(u) ?? 0).toBe(0);
  });

  it("12 perfect groups = 48 pts", () => {
    const u = uid();
    const letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
    const preds = letters.map((g, i) => gPred(u, g, `T${i}a`, `T${i}b`));
    const results = letters.map((g, i) => gRes(g, `T${i}a`, `T${i}b`));
    const pts = scoreGroups(preds, results);
    expect(pts.get(u)).toBe(48);
  });

  it("accumulates across multiple groups for same user", () => {
    const u = uid();
    const pts = scoreGroups(
      [gPred(u, "A", "Spain", "France"), gPred(u, "B", "Germany", "Brazil")],
      [gRes("A", "Spain", "France"), gRes("B", "Brazil", "Germany")],
    );
    // group A: exact = 4, group B: swap = 2
    expect(pts.get(u)).toBe(6);
  });
});

// ---------------------------------------------------------------------------
// KNOCKOUT
// ---------------------------------------------------------------------------

describe("scoreKnockout", () => {
  it("exact score = 3 pts", () => {
    const u = uid();
    const pts = scoreKnockout(
      [koPred(u, "m1", "Spain", 2, 1)],
      [koMatch("m1", "Spain", "France", "Spain", 2, 1)],
    );
    expect(pts.get(u)).toBe(3);
  });

  it("correct goal difference = 2 pts", () => {
    const u = uid();
    const pts = scoreKnockout(
      [koPred(u, "m1", "Spain", 3, 2)],
      [koMatch("m1", "Spain", "France", "Spain", 2, 1)],
    );
    // diff predicted = 1, diff actual = 1
    expect(pts.get(u)).toBe(2);
  });

  it("winner only = 1 pt", () => {
    const u = uid();
    const pts = scoreKnockout(
      [koPred(u, "m1", "Spain", 3, 0)],
      [koMatch("m1", "Spain", "France", "Spain", 2, 1)],
    );
    // diff predicted = 3, diff actual = 1
    expect(pts.get(u)).toBe(1);
  });

  it("wrong winner = 0 pts", () => {
    const u = uid();
    const pts = scoreKnockout(
      [koPred(u, "m1", "France", 1, 2)],
      [koMatch("m1", "Spain", "France", "Spain", 2, 1)],
    );
    expect(pts.get(u) ?? 0).toBe(0);
  });

  it("no prediction scores = winner only (1 pt)", () => {
    const u = uid();
    const pts = scoreKnockout(
      [koPred(u, "m1", "Spain", null, null)],
      [koMatch("m1", "Spain", "France", "Spain", 2, 1)],
    );
    expect(pts.get(u)).toBe(1);
  });

  it("match not finished (no winner) = 0 pts", () => {
    const u = uid();
    const pts = scoreKnockout(
      [koPred(u, "m1", "Spain", 2, 1)],
      [koMatch("m1", "Spain", "France", null, null, null)],
    );
    expect(pts.get(u) ?? 0).toBe(0);
  });

  it("draw in regular time + correct winner on pens = exact score 3 pts", () => {
    const u = uid();
    const pts = scoreKnockout(
      [koPred(u, "m1", "Spain", 1, 1)],
      [koMatch("m1", "Spain", "France", "Spain", 1, 1)],
    );
    expect(pts.get(u)).toBe(3);
  });

  it("draw diff but wrong exact score = 2 pts", () => {
    const u = uid();
    const pts = scoreKnockout(
      [koPred(u, "m1", "Spain", 2, 2)],
      [koMatch("m1", "Spain", "France", "Spain", 1, 1)],
    );
    // diff both 0 → goal diff correct
    expect(pts.get(u)).toBe(2);
  });

  it("31 perfect matches = 93 pts", () => {
    const u = uid();
    const matches: KnockoutMatch[] = [];
    const preds: KnockoutPrediction[] = [];
    for (let i = 0; i < 31; i++) {
      const mId = `match-${i}`;
      matches.push(koMatch(mId, `T${i}a`, `T${i}b`, `T${i}a`, 2, 1));
      preds.push(koPred(u, mId, `T${i}a`, 2, 1));
    }
    const pts = scoreKnockout(preds, matches);
    expect(pts.get(u)).toBe(93);
  });

  it("accumulates across multiple matches for same user", () => {
    const u = uid();
    const pts = scoreKnockout(
      [
        koPred(u, "m1", "Spain", 2, 1),   // exact → 3
        koPred(u, "m2", "Germany", 3, 2),  // diff correct → 2
        koPred(u, "m3", "Brazil", 3, 0),   // winner only → 1
      ],
      [
        koMatch("m1", "Spain", "France", "Spain", 2, 1),
        koMatch("m2", "Germany", "Italy", "Germany", 2, 1),
        koMatch("m3", "Brazil", "Argentina", "Brazil", 1, 0),
      ],
    );
    expect(pts.get(u)).toBe(6);
  });

  it("penalty match: field score 1-1 + correct winner = 3 pts", () => {
    const u = uid();
    // DB stores field score (1-1) and winner (Morocco), not penalty aggregates
    const pts = scoreKnockout(
      [koPred(u, "m1", "Morocco", 1, 1)],
      [koMatch("m1", "Netherlands", "Morocco", "Morocco", 1, 1)],
    );
    expect(pts.get(u)).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// BUCKET — single tier
// ---------------------------------------------------------------------------

describe("scoreBucketTier", () => {
  // Tier maxes: Tier 1 → 30, Tier 2 → 20, Tier 3 → 10 (they still sum to 60).
  const T1 = 30, T2 = 20, T3 = 10;

  it("single pick with result = tier max", () => {
    const u = uid();
    expect(scoreBucketTier([{ userId: u, team: "Spain" }], [tProg("Spain", "qf")], T1).get(u)).toBe(30);
    expect(scoreBucketTier([{ userId: u, team: "Spain" }], [tProg("Spain", "qf")], T2).get(u)).toBe(20);
    expect(scoreBucketTier([{ userId: u, team: "Spain" }], [tProg("Spain", "qf")], T3).get(u)).toBe(10);
  });

  it("single pick without result = 0 pts", () => {
    const u = uid();
    const pts = scoreBucketTier([{ userId: u, team: "Spain" }], [], T1);
    expect(pts.get(u)).toBe(0);
  });

  it("test #1 — Tier 1 furthest scores 30", () => {
    const u1 = uid();
    const u2 = uid();
    const pts = scoreBucketTier(
      [{ userId: u1, team: "Spain" }, { userId: u2, team: "France" }],
      [tProg("Spain", "sf"), tProg("France", "r16")],
      T1,
    );
    expect(pts.get(u1)).toBe(30);
    expect(pts.get(u2)).toBe(0);
  });

  it("test #2 — Tier 2 furthest scores 20", () => {
    const u1 = uid();
    const u2 = uid();
    const pts = scoreBucketTier(
      [{ userId: u1, team: "Spain" }, { userId: u2, team: "France" }],
      [tProg("Spain", "sf"), tProg("France", "r16")],
      T2,
    );
    expect(pts.get(u1)).toBe(20);
    expect(pts.get(u2)).toBe(0);
  });

  it("test #3 — Tier 3 furthest scores 10", () => {
    const u1 = uid();
    const u2 = uid();
    const pts = scoreBucketTier(
      [{ userId: u1, team: "Spain" }, { userId: u2, team: "France" }],
      [tProg("Spain", "sf"), tProg("France", "r16")],
      T3,
    );
    expect(pts.get(u1)).toBe(10);
    expect(pts.get(u2)).toBe(0);
  });

  it("test #5 — Tier 1 qf/r32 → qf 30, r32 0", () => {
    const u1 = uid();
    const u2 = uid();
    const u3 = uid();
    const pts = scoreBucketTier(
      [
        { userId: u1, team: "Argentina" },
        { userId: u2, team: "France" },
        { userId: u3, team: "Netherlands" },
      ],
      [tProg("Argentina", "qf"), tProg("France", "qf"), tProg("Netherlands", "r32")],
      T1,
    );
    expect(pts.get(u1)).toBe(30);
    expect(pts.get(u2)).toBe(30);
    expect(pts.get(u3)).toBe(0);
  });

  it("test #6 — Tier 2 qf/r16/r32/gs_out → 20/13/7/0", () => {
    const uQf = uid();
    const uR16 = uid();
    const uR32 = uid();
    const uOut = uid();
    const pts = scoreBucketTier(
      [
        { userId: uQf, team: "Norway" },
        { userId: uR16, team: "USA" },
        { userId: uR32, team: "Croatia" },
        { userId: uOut, team: "Uruguay" },
      ],
      [
        tProg("Norway", "qf"),
        tProg("USA", "r16"),
        tProg("Croatia", "r32"),
        tProg("Uruguay", "gs_out"),
      ],
      T2,
    );
    expect(pts.get(uQf)).toBe(20);
    expect(pts.get(uR16)).toBe(13);
    expect(pts.get(uR32)).toBe(7);
    expect(pts.get(uOut)).toBe(0);
  });

  it("test #7 — Tier 3 r32/gs_out → 10/0", () => {
    const uR32 = uid();
    const uOut = uid();
    const pts = scoreBucketTier(
      [{ userId: uR32, team: "Algeria" }, { userId: uOut, team: "South Korea" }],
      [tProg("Algeria", "r32"), tProg("South Korea", "gs_out")],
      T3,
    );
    expect(pts.get(uR32)).toBe(10);
    expect(pts.get(uOut)).toBe(0);
  });

  it("test #8 — same round in the same tier → same points", () => {
    const u1 = uid();
    const u2 = uid();
    const u3 = uid();
    // u1 and u2 tied for furthest (both qf), u3 earliest out (r16)
    const pts = scoreBucketTier(
      [
        { userId: u1, team: "Spain" },
        { userId: u2, team: "France" },
        { userId: u3, team: "Germany" },
      ],
      [tProg("Spain", "qf"), tProg("France", "qf"), tProg("Germany", "r16")],
      T1,
    );
    // Tie for furthest is the tier max for both — not an average.
    expect(pts.get(u1)).toBe(30);
    expect(pts.get(u2)).toBe(30);
    expect(pts.get(u3)).toBe(0);
  });

  it("test #9 — single distinct outcome lands on the tier midpoint", () => {
    const mk = (max: number) =>
      scoreBucketTier(
        [
          { userId: "a", team: "Spain" },
          { userId: "b", team: "France" },
          { userId: "c", team: "Germany" },
        ],
        [tProg("Spain", "qf"), tProg("France", "qf"), tProg("Germany", "qf")],
        max,
      );
    // All qf → no spread → everyone on max/2.
    expect(mk(T1).get("a")).toBe(15);
    expect(mk(T2).get("a")).toBe(10);
    expect(mk(T3).get("a")).toBe(5);
  });

  it("team with no result (val -1 → hasResult false) = 0 pts", () => {
    const u1 = uid();
    const u2 = uid();
    const pts = scoreBucketTier(
      [{ userId: u1, team: "Spain" }, { userId: u2, team: "Unknown" }],
      [tProg("Spain", "r32")],
      T1,
    );
    expect(pts.get(u1)).toBe(30);
    expect(pts.get(u2)).toBe(0);
  });

  it("empty picks = empty result", () => {
    const pts = scoreBucketTier([], [], T1);
    expect(pts.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// BUCKET — all tiers
// ---------------------------------------------------------------------------

describe("scoreBucketAll", () => {
  it("test #4 — bucket total max = 60 (30 + 20 + 10) if best in all tiers", () => {
    const u = uid();
    const pts = scoreBucketAll(
      [
        bPick(u, "Tier 1", "Spain"),
        bPick(u, "Tier 2", "Belgium"),
        bPick(u, "Tier 3", "Australia"),
      ],
      [
        tProg("Spain", "winner"),
        tProg("Belgium", "sf"),
        tProg("Australia", "qf"),
      ],
    );
    // single pick per tier → tier max each: 30 + 20 + 10 = 60
    expect(pts.get(u)).toBe(60);
  });

  it("multiple users across tiers", () => {
    const u1 = uid();
    const u2 = uid();
    const pts = scoreBucketAll(
      [
        bPick(u1, "Tier 1", "Spain"),
        bPick(u2, "Tier 1", "France"),
        bPick(u1, "Tier 2", "Belgium"),
        bPick(u2, "Tier 2", "Japan"),
      ],
      [
        tProg("Spain", "winner"),
        tProg("France", "r16"),
        tProg("Belgium", "sf"),
        tProg("Japan", "sf"),
      ],
    );
    // Tier 1 (max 30): u1=30, u2=0 (Spain winner > France r16)
    // Tier 2 (max 20): tied (both sf) → single distinct outcome → midpoint 10 each
    expect(pts.get(u1)).toBe(40);
    expect(pts.get(u2)).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// BUCKET SIMULATION (CLI helper)
// ---------------------------------------------------------------------------

describe("scoreBucketSimulation", () => {
  it("two users picking the same team get identical points", () => {
    const rows = scoreBucketSimulation({
      tier: "Tier 1",
      picks: [
        { name: "Paolo", team: "Argentina" },
        { name: "Riccardo", team: "France" },
        { name: "Matteo", team: "France" },
      ],
      teamProgress: [
        { team: "Argentina", round: "r16" },
        { team: "France", round: "winner" },
      ],
    });
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    // Tier 1 max is 30. France (winner) is furthest → both France pickers get
    // the full 30; a tie for furthest must NOT average down. Argentina (r16) → 0.
    expect(byName.Riccardo.points).toBe(30);
    expect(byName.Matteo.points).toBe(30);
    expect(byName.Paolo.points).toBe(0);
    // rounds echoed back for display
    expect(byName.Paolo.round).toBe("r16");
    expect(byName.Riccardo.round).toBe("winner");
  });

  // The four reference cases from the bucket rules — driven through the exact
  // function the CLI (bucket:sim) and the live leaderboard both use.
  const pointsByName = (input: Parameters<typeof scoreBucketSimulation>[0]) =>
    Object.fromEntries(scoreBucketSimulation(input).map((r) => [r.name, r.points]));

  it("Case A — Tier 1 tie for furthest (winner) each score 30", () => {
    expect(
      pointsByName({
        tier: "Tier 1",
        picks: [
          { name: "Paolo", team: "Argentina" },
          { name: "Riccardo", team: "France" },
          { name: "Matteo", team: "France" },
        ],
        teamProgress: [
          { team: "Argentina", round: "r16" },
          { team: "France", round: "winner" },
        ],
      }),
    ).toEqual({ Paolo: 0, Riccardo: 30, Matteo: 30 });
  });

  it("Case B — Tier 1 two distinct winners both score 30", () => {
    expect(
      pointsByName({
        tier: "Tier 1",
        picks: [
          { name: "A", team: "Argentina" },
          { name: "B", team: "France" },
          { name: "C", team: "Brazil" },
        ],
        teamProgress: [
          { team: "Argentina", round: "r16" },
          { team: "France", round: "winner" },
          { team: "Brazil", round: "winner" },
        ],
      }),
    ).toEqual({ A: 0, B: 30, C: 30 });
  });

  it("Case C — Tier 1 three distinct outcomes spread 0 / 15 / 30", () => {
    expect(
      pointsByName({
        tier: "Tier 1",
        picks: [
          { name: "A", team: "Argentina" },
          { name: "B", team: "France" },
          { name: "C", team: "Brazil" },
        ],
        teamProgress: [
          { team: "Argentina", round: "r16" },
          { team: "France", round: "qf" },
          { team: "Brazil", round: "winner" },
        ],
      }),
    ).toEqual({ A: 0, B: 15, C: 30 });
  });

  it("Case D — Tier 1 central tie (both qf) share the middle position at 15", () => {
    expect(
      pointsByName({
        tier: "Tier 1",
        picks: [
          { name: "A", team: "Argentina" },
          { name: "B", team: "France" },
          { name: "C", team: "Brazil" },
          { name: "D", team: "Spain" },
        ],
        teamProgress: [
          { team: "Argentina", round: "r16" },
          { team: "France", round: "qf" },
          { team: "Brazil", round: "qf" },
          { team: "Spain", round: "winner" },
        ],
      }),
    ).toEqual({ A: 0, B: 15, C: 15, D: 30 });
  });

  // The three reference cases from the product spec, one per tier.
  it("spec Tier 1 example — Argentina/France/Spain = 30, Netherlands = 0", () => {
    expect(
      pointsByName({
        tier: "Tier 1",
        picks: [
          { name: "Paolo", team: "Argentina" },
          { name: "Kim", team: "Netherlands" },
          { name: "2006", team: "France" },
          { name: "Riccardo", team: "France" },
          { name: "Zock", team: "France" },
          { name: "Nico", team: "Argentina" },
          { name: "GIO", team: "Spain" },
          { name: "Mark", team: "France" },
        ],
        teamProgress: [
          { team: "Argentina", round: "qf" },
          { team: "Netherlands", round: "r32" },
          { team: "France", round: "qf" },
          { team: "Spain", round: "qf" },
        ],
      }),
    ).toEqual({ Paolo: 30, Kim: 0, "2006": 30, Riccardo: 30, Zock: 30, Nico: 30, GIO: 30, Mark: 30 });
  });

  it("spec Tier 2 example — Norway/Morocco = 20, USA = 13, Croatia/Sweden = 7, Uruguay = 0", () => {
    expect(
      pointsByName({
        tier: "Tier 2",
        picks: [
          { name: "Paolo", team: "USA" },
          { name: "Kim", team: "Uruguay" },
          { name: "2006", team: "Norway" },
          { name: "Riccardo", team: "Norway" },
          { name: "Zock", team: "Morocco" },
          { name: "Nico", team: "Morocco" },
          { name: "GIO", team: "Croatia" },
          { name: "Mark", team: "Sweden" },
        ],
        teamProgress: [
          { team: "USA", round: "r16" },
          { team: "Uruguay", round: "gs_out" },
          { team: "Norway", round: "qf" },
          { team: "Morocco", round: "qf" },
          { team: "Croatia", round: "r32" },
          { team: "Sweden", round: "r32" },
        ],
      }),
    ).toEqual({ Paolo: 13, Kim: 0, "2006": 20, Riccardo: 20, Zock: 20, Nico: 20, GIO: 7, Mark: 7 });
  });

  it("spec Tier 3 example — Algeria/Ivory Coast/Australia = 10, South Korea/Saudi Arabia = 0", () => {
    expect(
      pointsByName({
        tier: "Tier 3",
        picks: [
          { name: "Paolo", team: "Algeria" },
          { name: "Kim", team: "South Korea" },
          { name: "2006", team: "Ivory Coast" },
          { name: "Riccardo", team: "Ivory Coast" },
          { name: "Zock", team: "Ivory Coast" },
          { name: "Nico", team: "Saudi Arabia" },
          { name: "GIO", team: "Ivory Coast" },
          { name: "Mark", team: "Australia" },
        ],
        teamProgress: [
          { team: "Algeria", round: "r32" },
          { team: "South Korea", round: "gs_out" },
          { team: "Ivory Coast", round: "r32" },
          { team: "Saudi Arabia", round: "gs_out" },
          { team: "Australia", round: "r32" },
        ],
      }),
    ).toEqual({ Paolo: 10, Kim: 0, "2006": 10, Riccardo: 10, Zock: 10, Nico: 0, GIO: 10, Mark: 10 });
  });

  it("matches scoreBucketTier exactly (no math divergence)", () => {
    const picks = [
      { name: "A", team: "Spain" },
      { name: "B", team: "France" },
      { name: "C", team: "Germany" },
    ];
    const teamProgress = [
      { team: "Spain", round: "qf" },
      { team: "France", round: "qf" },
      { team: "Germany", round: "r16" },
    ];
    const sim = scoreBucketSimulation({ tier: "Tier 1", picks, teamProgress });
    const tier = scoreBucketTier(
      picks.map((p, i) => ({ userId: String(i), team: p.team })),
      teamProgress.map((x) => tProg(x.team, x.round)),
      30, // Tier 1 max
    );
    sim.forEach((row, i) => {
      expect(row.points).toBe(tier.get(String(i)));
    });
  });
});

// ---------------------------------------------------------------------------
// FULL LEADERBOARD
// ---------------------------------------------------------------------------

describe("buildLeaderboard", () => {
  it("total max = 201 (60 bucket + 48 groups + 93 knockout)", () => {
    const u = uid();
    const m = member(u, "Perfetto");

    // Bucket: single user per tier → 20 each = 60
    const bucketPicks = [
      bPick(u, "Tier 1", "Spain"),
      bPick(u, "Tier 2", "Belgium"),
      bPick(u, "Tier 3", "Australia"),
    ];
    const tp = [
      tProg("Spain", "winner"),
      tProg("Belgium", "sf"),
      tProg("Australia", "qf"),
    ];

    // Groups: 12 perfect = 48
    const letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
    const groupPreds = letters.map((g, i) => gPred(u, g, `G${i}a`, `G${i}b`));
    const groupResults = letters.map((g, i) => gRes(g, `G${i}a`, `G${i}b`));

    // Knockout: 31 perfect = 93 (last one is the final)
    const koMatches: KnockoutMatch[] = [];
    const koPreds: KnockoutPrediction[] = [];
    for (let i = 0; i < 31; i++) {
      const mId = `ko-${i}`;
      const round = i === 30 ? "final" : "r32";
      koMatches.push(koMatch(mId, `K${i}a`, `K${i}b`, `K${i}a`, 2, 1, round));
      koPreds.push(koPred(u, mId, `K${i}a`, 2, 1));
    }

    const board = buildLeaderboard([m], bucketPicks, tp, groupPreds, groupResults, koMatches, koPreds);
    expect(board).toHaveLength(1);
    expect(board[0].bucket).toBe(60);
    expect(board[0].groups).toBe(48);
    expect(board[0].knockout).toBe(93);
    expect(board[0].total).toBe(201);
  });

  it("sorts by total descending", () => {
    const u1 = uid();
    const u2 = uid();
    const m1 = member(u1, "Low");
    const m2 = member(u2, "High");

    const board = buildLeaderboard(
      [m1, m2],
      [], [],
      [gPred(u1, "A", "Spain", "France"), gPred(u2, "A", "Spain", "France")],
      [gRes("A", "Spain", "France")],
      [koMatch("s1", "Spain", "France", "Spain", 2, 1)],
      [koPred(u2, "s1", "Spain", 2, 1)],
    );
    // u2 has groups (4) + knockout (3) = 7; u1 has groups (4) only = 4
    expect(board[0].userId).toBe(u2);
    expect(board[1].userId).toBe(u1);
  });

  it("member with no picks/predictions = 0 total", () => {
    const u = uid();
    const m = member(u, "Ghost");
    const board = buildLeaderboard([m], [], [], [], [], [], []);
    expect(board[0].total).toBe(0);
    expect(board[0].bucket).toBe(0);
    expect(board[0].groups).toBe(0);
    expect(board[0].knockout).toBe(0);
  });

  it("tournament not finished → bucket = 0, total = groups + knockout", () => {
    const u = uid();
    const m = member(u, "MidTournament");
    const bucketPicks = [bPick(u, "Tier 1", "Spain")];
    const tp = [tProg("Spain", "sf")];
    const groupPreds = [gPred(u, "A", "Spain", "France")];
    const groupResults = [gRes("A", "Spain", "France")];
    const koMatches = [
      koMatch("m1", "Spain", "France", "Spain", 2, 1),
      koMatch("fin", "Spain", "Brazil", null, null, null, "final"),
    ];
    const koPreds = [koPred(u, "m1", "Spain", 2, 1)];

    const board = buildLeaderboard([m], bucketPicks, tp, groupPreds, groupResults, koMatches, koPreds);
    expect(board[0].bucket).toBe(0);
    expect(board[0].groups).toBe(4);
    expect(board[0].knockout).toBe(3);
    expect(board[0].total).toBe(7);
    expect(board[0].tournamentComplete).toBe(false);
  });

  it("tournament finished → bucket contributes, total = groups + knockout + bucket", () => {
    const u = uid();
    const m = member(u, "PostTournament");
    const bucketPicks = [bPick(u, "Tier 1", "Spain")];
    const tp = [tProg("Spain", "winner")];
    const groupPreds = [gPred(u, "A", "Spain", "France")];
    const groupResults = [gRes("A", "Spain", "France")];
    const koMatches = [
      koMatch("m1", "Spain", "France", "Spain", 2, 1),
      koMatch("fin", "Spain", "Brazil", "Spain", 1, 0, "final"),
    ];
    const koPreds = [koPred(u, "m1", "Spain", 2, 1)];

    const board = buildLeaderboard([m], bucketPicks, tp, groupPreds, groupResults, koMatches, koPreds);
    // Single Tier 1 pick → full Tier 1 max (30).
    expect(board[0].bucket).toBe(30);
    expect(board[0].groups).toBe(4);
    expect(board[0].knockout).toBe(3);
    expect(board[0].total).toBe(37);
    expect(board[0].tournamentComplete).toBe(true);
  });

  it("total max = 201 only after tournament complete", () => {
    const u = uid();
    const m = member(u, "Perfetto2");
    const bucketPicks = [
      bPick(u, "Tier 1", "Spain"),
      bPick(u, "Tier 2", "Belgium"),
      bPick(u, "Tier 3", "Australia"),
    ];
    const tp = [
      tProg("Spain", "winner"),
      tProg("Belgium", "sf"),
      tProg("Australia", "qf"),
    ];
    const letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
    const groupPreds = letters.map((g, i) => gPred(u, g, `G${i}a`, `G${i}b`));
    const groupResults = letters.map((g, i) => gRes(g, `G${i}a`, `G${i}b`));
    const koMatches: KnockoutMatch[] = [];
    const koPreds: KnockoutPrediction[] = [];
    for (let i = 0; i < 31; i++) {
      const mId = `ko2-${i}`;
      const round = i === 30 ? "final" : "r32";
      koMatches.push(koMatch(mId, `K${i}a`, `K${i}b`, `K${i}a`, 2, 1, round));
      koPreds.push(koPred(u, mId, `K${i}a`, 2, 1));
    }

    const board = buildLeaderboard([m], bucketPicks, tp, groupPreds, groupResults, koMatches, koPreds);
    expect(board[0].bucket).toBe(60);
    expect(board[0].groups).toBe(48);
    expect(board[0].knockout).toBe(93);
    expect(board[0].total).toBe(201);
    expect(board[0].tournamentComplete).toBe(true);
  });

  it("max score before final excludes bucket", () => {
    const u = uid();
    const m = member(u, "PreFinal");
    const bucketPicks = [
      bPick(u, "Tier 1", "Spain"),
      bPick(u, "Tier 2", "Belgium"),
      bPick(u, "Tier 3", "Australia"),
    ];
    const tp = [
      tProg("Spain", "winner"),
      tProg("Belgium", "sf"),
      tProg("Australia", "qf"),
    ];
    const letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
    const groupPreds = letters.map((g, i) => gPred(u, g, `G${i}a`, `G${i}b`));
    const groupResults = letters.map((g, i) => gRes(g, `G${i}a`, `G${i}b`));
    const koMatches: KnockoutMatch[] = [];
    const koPreds: KnockoutPrediction[] = [];
    for (let i = 0; i < 30; i++) {
      const mId = `ko3-${i}`;
      koMatches.push(koMatch(mId, `K${i}a`, `K${i}b`, `K${i}a`, 2, 1));
      koPreds.push(koPred(u, mId, `K${i}a`, 2, 1));
    }
    // final without winner
    koMatches.push(koMatch("ko3-fin", "K30a", "K30b", null, null, null, "final"));

    const board = buildLeaderboard([m], bucketPicks, tp, groupPreds, groupResults, koMatches, koPreds);
    expect(board[0].bucket).toBe(0);
    expect(board[0].total).toBe(48 + 90); // groups + 30 knockout matches
    expect(board[0].tournamentComplete).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// TOURNAMENT COMPLETE
// ---------------------------------------------------------------------------

describe("isTournamentComplete", () => {
  it("final without winner → false", () => {
    expect(isTournamentComplete([
      koMatch("f1", "Spain", "Brazil", null, null, null, "final"),
    ])).toBe(false);
  });

  it("final with winner → true", () => {
    expect(isTournamentComplete([
      koMatch("f1", "Spain", "Brazil", "Spain", 1, 0, "final"),
    ])).toBe(true);
  });

  it("no final match at all → false", () => {
    expect(isTournamentComplete([
      koMatch("m1", "Spain", "France", "Spain", 2, 1),
    ])).toBe(false);
  });

  it("empty matches → false", () => {
    expect(isTournamentComplete([])).toBe(false);
  });
});
