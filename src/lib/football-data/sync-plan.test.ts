import { describe, it, expect } from "vitest";
import { resolveKnockoutWinner, resolveFieldScore, buildFootballDataSyncPlan } from "./sync-plan";
import type { NormalizedMatch, NormalizedScore, NormalizedSnapshot, NormalizedTeam } from "./types";

function mkTeam(name: string): NormalizedTeam {
  return {
    providerId: 1,
    providerName: name,
    shortName: name.slice(0, 3).toUpperCase(),
    tla: name.slice(0, 3).toUpperCase(),
    crest: null,
    appName: name,
    isResolved: true,
  };
}

function mkScore(overrides: Partial<NormalizedScore> = {}): NormalizedScore {
  return {
    winner: null,
    duration: null,
    fullTime: null,
    halfTime: null,
    regularTime: null,
    extraTime: null,
    penalties: null,
    ...overrides,
  };
}

function mkMatch(overrides: Partial<NormalizedMatch> = {}): NormalizedMatch {
  return {
    id: 1,
    utcDate: "2026-07-01T18:00:00Z",
    status: "FINISHED",
    statusCategory: "finished",
    finished: true,
    stage: "QUARTER_FINALS",
    round: "qf",
    groupLetter: null,
    matchday: null,
    lastUpdated: null,
    home: mkTeam("Spain"),
    away: mkTeam("France"),
    score: mkScore(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// resolveKnockoutWinner
// ---------------------------------------------------------------------------

describe("resolveKnockoutWinner", () => {
  it("HOME winner → returns team1", () => {
    const m = mkMatch({
      score: mkScore({ winner: "HOME", fullTime: { home: 2, away: 1 } }),
    });
    expect(resolveKnockoutWinner(m, "Spain", "France")).toBe("Spain");
  });

  it("AWAY winner → returns team2", () => {
    const m = mkMatch({
      score: mkScore({ winner: "AWAY", fullTime: { home: 0, away: 1 } }),
    });
    expect(resolveKnockoutWinner(m, "Spain", "France")).toBe("France");
  });

  it("DRAW + home wins on penalties → returns team1", () => {
    const m = mkMatch({
      score: mkScore({
        winner: "DRAW",
        duration: "PENALTY_SHOOTOUT",
        fullTime: { home: 1, away: 1 },
        penalties: { home: 5, away: 3 },
      }),
    });
    expect(resolveKnockoutWinner(m, "Spain", "France")).toBe("Spain");
  });

  it("DRAW + away wins on penalties → returns team2", () => {
    const m = mkMatch({
      score: mkScore({
        winner: "DRAW",
        duration: "PENALTY_SHOOTOUT",
        fullTime: { home: 1, away: 1 },
        penalties: { home: 3, away: 5 },
      }),
    });
    expect(resolveKnockoutWinner(m, "Spain", "France")).toBe("France");
  });

  it("DRAW + no penalty data → returns null", () => {
    const m = mkMatch({
      score: mkScore({ winner: "DRAW", fullTime: { home: 1, away: 1 } }),
    });
    expect(resolveKnockoutWinner(m, "Spain", "France")).toBeNull();
  });

  it("match not finished → returns null", () => {
    const m = mkMatch({
      finished: false,
      score: mkScore({ winner: "HOME", fullTime: { home: 1, away: 0 } }),
    });
    expect(resolveKnockoutWinner(m, "Spain", "France")).toBeNull();
  });

  it("null winner → returns null", () => {
    const m = mkMatch({ score: mkScore({ winner: null }) });
    expect(resolveKnockoutWinner(m, "Spain", "France")).toBeNull();
  });

  it("HOME_TEAM winner → returns team1", () => {
    const m = mkMatch({
      score: mkScore({ winner: "HOME_TEAM" as unknown as "HOME", fullTime: { home: 2, away: 1 } }),
    });
    expect(resolveKnockoutWinner(m, "Spain", "France")).toBe("Spain");
  });

  it("AWAY_TEAM winner → returns team2", () => {
    const m = mkMatch({
      score: mkScore({ winner: "AWAY_TEAM" as unknown as "HOME", fullTime: { home: 0, away: 1 } }),
    });
    expect(resolveKnockoutWinner(m, "Spain", "France")).toBe("France");
  });
});

// ---------------------------------------------------------------------------
// buildFootballDataSyncPlan — knockout penalty scenarios
// ---------------------------------------------------------------------------

describe("buildFootballDataSyncPlan penalty knockout", () => {
  function mkSnapshot(matches: NormalizedMatch[]): NormalizedSnapshot {
    return {
      provider: "football-data",
      fetchedAt: "2026-07-01T20:00:00Z",
      competition: { id: 1, code: "WC", name: "World Cup", season: "2026" },
      teams: [],
      matches,
      standings: [],
      unmappedTeams: [],
      warnings: [],
    };
  }

  it("penalty match: saves field scores (not penalty scores) + correct winner", () => {
    const m = mkMatch({
      score: mkScore({
        winner: "DRAW",
        duration: "PENALTY_SHOOTOUT",
        regularTime: { home: 1, away: 1 },
        extraTime: { home: 0, away: 0 },
        fullTime: { home: 6, away: 4 },
        penalties: { home: 5, away: 3 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const row = plan.knockoutMatchesToUpsert[0] as Record<string, unknown>;

    expect(row.team1_score).toBe(1);
    expect(row.team2_score).toBe(1);
    expect(row.winner).toBe("Spain");
  });

  it("penalty match: away winner via penalties", () => {
    const m = mkMatch({
      score: mkScore({
        winner: "DRAW",
        duration: "PENALTY_SHOOTOUT",
        regularTime: { home: 2, away: 2 },
        extraTime: { home: 0, away: 0 },
        fullTime: { home: 6, away: 7 },
        penalties: { home: 4, away: 5 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const row = plan.knockoutMatchesToUpsert[0] as Record<string, unknown>;

    expect(row.team1_score).toBe(2);
    expect(row.team2_score).toBe(2);
    expect(row.winner).toBe("France");
  });

  it("penalty match: team progress tracks loser correctly", () => {
    const m = mkMatch({
      round: "sf",
      stage: "SEMI_FINALS",
      score: mkScore({
        winner: "DRAW",
        duration: "PENALTY_SHOOTOUT",
        fullTime: { home: 0, away: 0 },
        penalties: { home: 4, away: 3 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const progress = Object.fromEntries(
      plan.teamProgressToUpsert.map((r) => [r.team, r.round])
    );

    expect(progress["France"]).toBe("sf");
  });

  it("penalty match in final: winner gets 'winner' progress", () => {
    const m = mkMatch({
      round: "final",
      stage: "FINAL",
      score: mkScore({
        winner: "DRAW",
        duration: "PENALTY_SHOOTOUT",
        fullTime: { home: 1, away: 1 },
        penalties: { home: 5, away: 4 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const progress = Object.fromEntries(
      plan.teamProgressToUpsert.map((r) => [r.team, r.round])
    );

    expect(progress["Spain"]).toBe("winner");
    expect(progress["France"]).toBe("final");
  });

  it("penalty match: regularTime + extraTime partial gives correct field score", () => {
    const m = mkMatch({
      score: mkScore({
        winner: "DRAW",
        duration: "PENALTY_SHOOTOUT",
        regularTime: { home: 1, away: 1 },
        fullTime: { home: 3, away: 4 },
        extraTime: { home: 0, away: 0 },
        penalties: { home: 2, away: 3 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const row = plan.knockoutMatchesToUpsert[0] as Record<string, unknown>;

    expect(row.team1_score).toBe(1);
    expect(row.team2_score).toBe(1);
    expect(row.winner).toBe("France");
  });

  it("penalty match: real NL-Morocco raw payload (regularTime + extraTime partial)", () => {
    const m = mkMatch({
      home: mkTeam("Netherlands"),
      away: mkTeam("Morocco"),
      id: 537418,
      score: mkScore({
        winner: "AWAY",
        duration: "PENALTY_SHOOTOUT",
        fullTime: { home: 3, away: 4 },
        regularTime: { home: 1, away: 1 },
        extraTime: { home: 0, away: 0 },
        penalties: { home: 2, away: 3 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const row = plan.knockoutMatchesToUpsert[0] as Record<string, unknown>;

    expect(row.team1_score).toBe(1);
    expect(row.team2_score).toBe(1);
    expect(row.winner).toBe("Morocco");
  });

  it("penalty match: goals in extra time → field score is regularTime + extraTime", () => {
    const m = mkMatch({
      score: mkScore({
        winner: "DRAW",
        duration: "PENALTY_SHOOTOUT",
        regularTime: { home: 1, away: 1 },
        extraTime: { home: 1, away: 0 },
        fullTime: { home: 6, away: 4 },
        penalties: { home: 4, away: 3 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const row = plan.knockoutMatchesToUpsert[0] as Record<string, unknown>;

    expect(row.team1_score).toBe(2);
    expect(row.team2_score).toBe(1);
    expect(row.winner).toBe("Spain");
  });

  it("penalty match: regularTime present, extraTime null → uses regularTime as field score", () => {
    const m = mkMatch({
      score: mkScore({
        winner: "DRAW",
        duration: "PENALTY_SHOOTOUT",
        regularTime: { home: 1, away: 1 },
        fullTime: { home: 1, away: 1 },
        extraTime: null,
        penalties: { home: 4, away: 3 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const row = plan.knockoutMatchesToUpsert[0] as Record<string, unknown>;

    expect(row.team1_score).toBe(1);
    expect(row.team2_score).toBe(1);
    expect(row.winner).toBe("Spain");
  });

  it("extra time win (no penalties): regularTime + extraTime partial", () => {
    const m = mkMatch({
      score: mkScore({
        winner: "HOME",
        duration: "EXTRA_TIME",
        regularTime: { home: 1, away: 1 },
        fullTime: { home: 2, away: 1 },
        extraTime: { home: 1, away: 0 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const row = plan.knockoutMatchesToUpsert[0] as Record<string, unknown>;

    expect(row.team1_score).toBe(2);
    expect(row.team2_score).toBe(1);
    expect(row.winner).toBe("Spain");
  });

  it("penalty match: fallback subtracts penalties when no regularTime", () => {
    const m = mkMatch({
      score: mkScore({
        winner: "DRAW",
        duration: "PENALTY_SHOOTOUT",
        fullTime: { home: 3, away: 4 },
        regularTime: null,
        extraTime: null,
        penalties: { home: 2, away: 3 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const row = plan.knockoutMatchesToUpsert[0] as Record<string, unknown>;

    expect(row.team1_score).toBe(1);
    expect(row.team2_score).toBe(1);
    expect(row.winner).toBe("France");
  });

  it("regular time win (90 min): uses fullTime score", () => {
    const m = mkMatch({
      score: mkScore({
        winner: "HOME",
        fullTime: { home: 2, away: 1 },
      }),
    });

    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const row = plan.knockoutMatchesToUpsert[0] as Record<string, unknown>;

    expect(row.team1_score).toBe(2);
    expect(row.team2_score).toBe(1);
    expect(row.winner).toBe("Spain");
  });
});

// ---------------------------------------------------------------------------
// resolveFieldScore
// ---------------------------------------------------------------------------

describe("resolveFieldScore", () => {
  it("regular match: uses fullTime", () => {
    const m = mkMatch({
      score: mkScore({
        fullTime: { home: 2, away: 1 },
      }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: 2, away: 1 });
  });

  it("regular match: falls back to fullTime when extraTime is null", () => {
    const m = mkMatch({
      score: mkScore({
        fullTime: { home: 2, away: 1 },
        extraTime: null,
      }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: 2, away: 1 });
  });

  it("regular match: falls back to fullTime when extraTime has null values", () => {
    const m = mkMatch({
      score: mkScore({
        fullTime: { home: 2, away: 0 },
        extraTime: { home: null, away: null },
      }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: 2, away: 0 });
  });

  it("returns null scores when both are missing", () => {
    const m = mkMatch({
      score: mkScore({ fullTime: null, extraTime: null }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: null, away: null });
  });

  it("penalty shootout: regularTime + extraTime partial (NL-Morocco real case)", () => {
    const m = mkMatch({
      score: mkScore({
        duration: "PENALTY_SHOOTOUT",
        regularTime: { home: 1, away: 1 },
        extraTime: { home: 0, away: 0 },
        fullTime: { home: 3, away: 4 },
        penalties: { home: 2, away: 3 },
      }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: 1, away: 1 });
  });

  it("penalty shootout: regularTime + extraTime with goals in ET", () => {
    const m = mkMatch({
      score: mkScore({
        duration: "PENALTY_SHOOTOUT",
        regularTime: { home: 1, away: 1 },
        extraTime: { home: 1, away: 0 },
        fullTime: { home: 6, away: 4 },
        penalties: { home: 4, away: 3 },
      }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: 2, away: 1 });
  });

  it("penalty shootout: fallback subtracts penalties when regularTime missing", () => {
    const m = mkMatch({
      score: mkScore({
        duration: "PENALTY_SHOOTOUT",
        fullTime: { home: 3, away: 4 },
        extraTime: null,
        regularTime: null,
        penalties: { home: 2, away: 3 },
      }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: 1, away: 1 });
  });

  it("penalty shootout: level fullTime without penalties data returns null", () => {
    const m = mkMatch({
      score: mkScore({
        duration: "PENALTY_SHOOTOUT",
        fullTime: { home: 1, away: 1 },
        penalties: null,
        regularTime: null,
      }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: null, away: null });
  });

  it("penalty shootout: prefers regularTime when extraTime is null", () => {
    const m = mkMatch({
      score: mkScore({
        duration: "PENALTY_SHOOTOUT",
        regularTime: { home: 0, away: 0 },
        fullTime: { home: 4, away: 5 },
        extraTime: null,
        penalties: { home: 4, away: 5 },
      }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: 0, away: 0 });
  });

  it("extra time: regularTime + extraTime partial", () => {
    const m = mkMatch({
      score: mkScore({
        duration: "EXTRA_TIME",
        regularTime: { home: 1, away: 1 },
        extraTime: { home: 1, away: 0 },
        fullTime: { home: 2, away: 1 },
      }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: 2, away: 1 });
  });

  it("extra time: falls back to fullTime when no regularTime or extraTime", () => {
    const m = mkMatch({
      score: mkScore({
        duration: "EXTRA_TIME",
        fullTime: { home: 2, away: 1 },
        regularTime: null,
        extraTime: null,
      }),
    });
    expect(resolveFieldScore(m)).toEqual({ home: 2, away: 1 });
  });
});

// ---------------------------------------------------------------------------
// buildFootballDataSyncPlan — team progress
// ---------------------------------------------------------------------------

describe("buildFootballDataSyncPlan team progress", () => {
  function mkSnapshot(matches: NormalizedMatch[]): NormalizedSnapshot {
    return {
      provider: "football-data",
      fetchedAt: "2026-07-01T20:00:00Z",
      competition: { id: 1, code: "WC", name: "World Cup", season: "2026" },
      teams: [],
      matches,
      standings: [],
      unmappedTeams: [],
      warnings: [],
    };
  }

  function getProgress(plan: ReturnType<typeof buildFootballDataSyncPlan>): Record<string, string> {
    return Object.fromEntries(
      plan.teamProgressToUpsert.map((r) => [r.team, r.round])
    );
  }

  it("team in future r32 match → r32, not gs_out", () => {
    const m = mkMatch({
      id: 100,
      round: "r32",
      stage: "LAST_32",
      finished: false,
      status: "TIMED",
      statusCategory: "upcoming",
      home: mkTeam("Argentina"),
      away: mkTeam("Australia"),
      score: mkScore(),
    });
    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const p = getProgress(plan);
    expect(p["Argentina"]).toBe("r32");
    expect(p["Australia"]).toBe("r32");
  });

  it("team loses r32 → r32", () => {
    const m = mkMatch({
      id: 101,
      round: "r32",
      stage: "LAST_32",
      home: mkTeam("Argentina"),
      away: mkTeam("Australia"),
      score: mkScore({ winner: "HOME", fullTime: { home: 2, away: 0 } }),
    });
    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const p = getProgress(plan);
    expect(p["Australia"]).toBe("r32");
  });

  it("team wins r32 → r16", () => {
    const m = mkMatch({
      id: 102,
      round: "r32",
      stage: "LAST_32",
      home: mkTeam("Argentina"),
      away: mkTeam("Australia"),
      score: mkScore({ winner: "HOME", fullTime: { home: 2, away: 0 } }),
    });
    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const p = getProgress(plan);
    expect(p["Argentina"]).toBe("r16");
  });

  it("team in future r16 match → r16", () => {
    const m = mkMatch({
      id: 103,
      round: "r16",
      stage: "LAST_16",
      finished: false,
      status: "TIMED",
      statusCategory: "upcoming",
      home: mkTeam("Germany"),
      away: mkTeam("Japan"),
      score: mkScore(),
    });
    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const p = getProgress(plan);
    expect(p["Germany"]).toBe("r16");
    expect(p["Japan"]).toBe("r16");
  });

  it("team wins r16 → qf", () => {
    const m = mkMatch({
      id: 104,
      round: "r16",
      stage: "LAST_16",
      home: mkTeam("Germany"),
      away: mkTeam("Japan"),
      score: mkScore({ winner: "HOME", fullTime: { home: 1, away: 0 } }),
    });
    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const p = getProgress(plan);
    expect(p["Germany"]).toBe("qf");
  });

  it("final winner → winner", () => {
    const m = mkMatch({
      id: 105,
      round: "final",
      stage: "FINAL",
      home: mkTeam("Brazil"),
      away: mkTeam("France"),
      score: mkScore({ winner: "HOME", fullTime: { home: 3, away: 1 } }),
    });
    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const p = getProgress(plan);
    expect(p["Brazil"]).toBe("winner");
  });

  it("final loser → final", () => {
    const m = mkMatch({
      id: 106,
      round: "final",
      stage: "FINAL",
      home: mkTeam("Brazil"),
      away: mkTeam("France"),
      score: mkScore({ winner: "HOME", fullTime: { home: 3, away: 1 } }),
    });
    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const p = getProgress(plan);
    expect(p["France"]).toBe("final");
  });

  it("team not in any knockout match → gs_out", () => {
    const m = mkMatch({
      id: 107,
      round: "r32",
      stage: "LAST_32",
      finished: false,
      status: "TIMED",
      statusCategory: "upcoming",
      home: mkTeam("Argentina"),
      away: mkTeam("Australia"),
      score: mkScore(),
    });
    const plan = buildFootballDataSyncPlan(mkSnapshot([m]), { generatedAt: "t" });
    const p = getProgress(plan);
    // Any team from allTeams() that isn't Argentina or Australia should be gs_out
    expect(p["Brazil"]).toBe("gs_out");
  });
});
