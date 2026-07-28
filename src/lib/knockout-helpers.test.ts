import { describe, it, expect } from "vitest";
import { isMatchEditable, isMatchLocked, scoreKnockoutMatch } from "./knockout-helpers";
import type { KnockoutMatch } from "./types";

const R = "room-1";

function mkMatch(overrides: Partial<KnockoutMatch> = {}): KnockoutMatch {
  return {
    id: "m-1",
    room_id: R,
    round: "r32",
    team1: "Spain",
    team2: "Morocco",
    winner: null,
    match_order: 1,
    api_fixture_id: null,
    team1_score: null,
    team2_score: null,
    kickoff_at: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// isMatchEditable
// ---------------------------------------------------------------------------

describe("isMatchEditable", () => {
  it("no kickoff_at + round unlocked → writable", () => {
    const m = mkMatch({ kickoff_at: null });
    expect(isMatchEditable(m, {})).toBe(true);
  });

  it("kickoff in 2 hours + round unlocked → writable", () => {
    const now = Date.now();
    const kickoff = new Date(now + 2 * 60 * 60 * 1000).toISOString();
    const m = mkMatch({ kickoff_at: kickoff });
    expect(isMatchEditable(m, {}, now)).toBe(true);
  });

  it("kickoff in 30 minutes + round unlocked → NOT writable", () => {
    const now = Date.now();
    const kickoff = new Date(now + 30 * 60 * 1000).toISOString();
    const m = mkMatch({ kickoff_at: kickoff });
    expect(isMatchEditable(m, {}, now)).toBe(false);
  });

  it("kickoff already passed → NOT writable", () => {
    const now = Date.now();
    const kickoff = new Date(now - 60 * 60 * 1000).toISOString();
    const m = mkMatch({ kickoff_at: kickoff });
    expect(isMatchEditable(m, {}, now)).toBe(false);
  });

  it("kickoff in 2 hours but round locked → NOT writable", () => {
    const now = Date.now();
    const kickoff = new Date(now + 2 * 60 * 60 * 1000).toISOString();
    const m = mkMatch({ kickoff_at: kickoff, round: "r32" });
    expect(isMatchEditable(m, { r32: true }, now)).toBe(false);
  });

  it("exactly 1 hour before kickoff → NOT writable (boundary)", () => {
    const now = Date.now();
    const kickoff = new Date(now + 60 * 60 * 1000).toISOString();
    const m = mkMatch({ kickoff_at: kickoff });
    expect(isMatchEditable(m, {}, now)).toBe(false);
  });

  it("1 hour + 1 second before kickoff → writable (boundary)", () => {
    const now = Date.now();
    const kickoff = new Date(now + 60 * 60 * 1000 + 1000).toISOString();
    const m = mkMatch({ kickoff_at: kickoff });
    expect(isMatchEditable(m, {}, now)).toBe(true);
  });

  it("no kickoff_at + round locked → NOT writable", () => {
    const m = mkMatch({ kickoff_at: null, round: "qf" });
    expect(isMatchEditable(m, { qf: true })).toBe(false);
  });

  it("unrelated round locked → writable", () => {
    const m = mkMatch({ kickoff_at: null, round: "r32" });
    expect(isMatchEditable(m, { r16: true })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// scoreKnockoutMatch
// ---------------------------------------------------------------------------

describe("scoreKnockoutMatch", () => {
  it("exact score → 3 pts", () => {
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Spain", predicted_team1_score: 2, predicted_team2_score: 1 },
      { winner: "Spain", team1_score: 2, team2_score: 1 },
    );
    expect(pts).toBe(3);
  });

  it("correct goal difference → 2 pts", () => {
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Spain", predicted_team1_score: 3, predicted_team2_score: 2 },
      { winner: "Spain", team1_score: 2, team2_score: 1 },
    );
    expect(pts).toBe(2);
  });

  it("winner only (wrong diff) → 1 pt", () => {
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Spain", predicted_team1_score: 3, predicted_team2_score: 0 },
      { winner: "Spain", team1_score: 2, team2_score: 1 },
    );
    expect(pts).toBe(1);
  });

  it("wrong winner → 0 pts", () => {
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Morocco", predicted_team1_score: 1, predicted_team2_score: 2 },
      { winner: "Spain", team1_score: 2, team2_score: 1 },
    );
    expect(pts).toBe(0);
  });

  it("match not finished (no winner) → null", () => {
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Spain", predicted_team1_score: 2, predicted_team2_score: 1 },
      { winner: null, team1_score: null, team2_score: null },
    );
    expect(pts).toBeNull();
  });

  it("draw exact score + correct winner on pens → 3 pts", () => {
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Spain", predicted_team1_score: 1, predicted_team2_score: 1 },
      { winner: "Spain", team1_score: 1, team2_score: 1 },
    );
    expect(pts).toBe(3);
  });

  it("draw diff (0) correct but wrong exact → 2 pts", () => {
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Spain", predicted_team1_score: 2, predicted_team2_score: 2 },
      { winner: "Spain", team1_score: 1, team2_score: 1 },
    );
    expect(pts).toBe(2);
  });

  it("winner only (no scores predicted) → 1 pt", () => {
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Spain", predicted_team1_score: null, predicted_team2_score: null },
      { winner: "Spain", team1_score: 2, team2_score: 1 },
    );
    expect(pts).toBe(1);
  });

  // Penalty shootout scenarios (match decided on pens, scores are regular time)

  it("penalty: exact draw score + correct winner → 3 pts", () => {
    // Pred: 1-1 Spain wins | Actual: 1-1 Spain wins on pens
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Spain", predicted_team1_score: 1, predicted_team2_score: 1 },
      { winner: "Spain", team1_score: 1, team2_score: 1 },
    );
    expect(pts).toBe(3);
  });

  it("penalty: exact draw score + wrong winner → 0 pts", () => {
    // Pred: 1-1 Morocco wins | Actual: 1-1 Spain wins on pens
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Morocco", predicted_team1_score: 1, predicted_team2_score: 1 },
      { winner: "Spain", team1_score: 1, team2_score: 1 },
    );
    expect(pts).toBe(0);
  });

  it("penalty: correct winner + diff 0 but wrong exact → 2 pts", () => {
    // Pred: 2-2 Spain wins | Actual: 1-1 Spain wins on pens
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Spain", predicted_team1_score: 2, predicted_team2_score: 2 },
      { winner: "Spain", team1_score: 1, team2_score: 1 },
    );
    expect(pts).toBe(2);
  });

  it("penalty: correct winner but non-draw prediction → 1 pt", () => {
    // Pred: 2-1 Spain wins | Actual: 1-1 Spain wins on pens
    const pts = scoreKnockoutMatch(
      { predicted_winner: "Spain", predicted_team1_score: 2, predicted_team2_score: 1 },
      { winner: "Spain", team1_score: 1, team2_score: 1 },
    );
    expect(pts).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Prediction completeness
// ---------------------------------------------------------------------------

describe("prediction completeness", () => {
  it("score 2-1 → auto-selects team1 as winner", () => {
    const s1 = 2, s2 = 1;
    const m = mkMatch();
    const winner = s1 > s2 ? m.team1 : s2 > s1 ? m.team2 : "";
    expect(winner).toBe("Spain");
  });

  it("score 1-2 → auto-selects team2 as winner", () => {
    const s1 = 1, s2 = 2;
    const m = mkMatch();
    const winner = s1 > s2 ? m.team1 : s2 > s1 ? m.team2 : "";
    expect(winner).toBe("Morocco");
  });

  it("score 1-1 → needs penalty choice (no auto winner)", () => {
    const s1 = 1, s2 = 1;
    const winner = s1 > s2 ? "team1" : s2 > s1 ? "team2" : "";
    expect(winner).toBe("");
  });

  it("prediction complete when winner is set", () => {
    const pred = { predicted_winner: "Spain", predicted_team1_score: 2, predicted_team2_score: 1 };
    expect(!!pred.predicted_winner).toBe(true);
  });

  it("prediction incomplete when draw without winner", () => {
    const pred = { predicted_winner: "", predicted_team1_score: 1, predicted_team2_score: 1 };
    expect(!!pred.predicted_winner).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isMatchLocked (complement of isMatchEditable)
// ---------------------------------------------------------------------------

describe("isMatchLocked", () => {
  it("open match → not locked", () => {
    const m = mkMatch({ kickoff_at: null });
    expect(isMatchLocked(m, {})).toBe(false);
  });

  it("kickoff in 30 min → locked", () => {
    const now = Date.now();
    const kickoff = new Date(now + 30 * 60 * 1000).toISOString();
    const m = mkMatch({ kickoff_at: kickoff });
    expect(isMatchLocked(m, {}, now)).toBe(true);
  });

  it("round locked → locked", () => {
    const m = mkMatch({ round: "r16" });
    expect(isMatchLocked(m, { r16: true })).toBe(true);
  });

  it("kickoff in 2 hours + round unlocked → not locked", () => {
    const now = Date.now();
    const kickoff = new Date(now + 2 * 60 * 60 * 1000).toISOString();
    const m = mkMatch({ kickoff_at: kickoff });
    expect(isMatchLocked(m, {}, now)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Others' prediction visibility rules
// ---------------------------------------------------------------------------

describe("others prediction visibility", () => {
  it("match open → others not visible", () => {
    const m = mkMatch({ kickoff_at: null });
    const locked = isMatchLocked(m, {});
    expect(locked).toBe(false);
  });

  it("match locked by kickoff -1h → others visible", () => {
    const now = Date.now();
    const kickoff = new Date(now + 30 * 60 * 1000).toISOString();
    const m = mkMatch({ kickoff_at: kickoff });
    const locked = isMatchLocked(m, {}, now);
    expect(locked).toBe(true);
  });

  it("match locked by round lock → others visible", () => {
    const m = mkMatch({ round: "r16" });
    const locked = isMatchLocked(m, { r16: true });
    expect(locked).toBe(true);
  });

  it("match locked without result → points null (in attesa)", () => {
    const pred = { predicted_winner: "Spain", predicted_team1_score: 2, predicted_team2_score: 1 };
    const m = mkMatch();
    const pts = scoreKnockoutMatch(pred, m);
    expect(pts).toBeNull();
  });

  it("match locked with result → points 0/1/2/3", () => {
    const pred = { predicted_winner: "Spain", predicted_team1_score: 2, predicted_team2_score: 1 };
    const m = mkMatch({ winner: "Spain", team1_score: 2, team2_score: 1 });
    const pts = scoreKnockoutMatch(pred, m);
    expect(pts).toBe(3);
  });

  it("current user always sees own prediction regardless of lock", () => {
    const m = mkMatch({ kickoff_at: null });
    const editable = isMatchEditable(m, {});
    expect(editable).toBe(true);
  });

  it("wizard does not show others — only editable matches shown", () => {
    const now = Date.now();
    const lockedMatch = mkMatch({
      id: "m-locked",
      kickoff_at: new Date(now + 30 * 60 * 1000).toISOString(),
    });
    const openMatch = mkMatch({
      id: "m-open",
      kickoff_at: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
    });
    const matches = [lockedMatch, openMatch];
    const wizardMatches = matches.filter((m) => isMatchEditable(m, {}, now));
    expect(wizardMatches).toHaveLength(1);
    expect(wizardMatches[0].id).toBe("m-open");
  });
});
