import type { KnockoutMatch, KnockoutPrediction } from "./types";

export function isMatchLocked(
  match: KnockoutMatch,
  locks: Record<string, boolean>,
  now?: number,
): boolean {
  return !isMatchEditable(match, locks, now);
}

export function isMatchEditable(
  match: KnockoutMatch,
  locks: Record<string, boolean>,
  now?: number,
): boolean {
  if (locks[match.round]) return false;
  if (match.kickoff_at) {
    const deadline = new Date(match.kickoff_at).getTime() - 60 * 60 * 1000;
    if ((now ?? Date.now()) >= deadline) return false;
  }
  return true;
}

export function scoreKnockoutMatch(
  pred: Pick<KnockoutPrediction, "predicted_winner" | "predicted_team1_score" | "predicted_team2_score">,
  match: Pick<KnockoutMatch, "winner" | "team1_score" | "team2_score">,
): number | null {
  if (!match.winner) return null;
  if (pred.predicted_winner !== match.winner) return 0;

  let pts = 1;
  if (
    pred.predicted_team1_score != null && pred.predicted_team2_score != null &&
    match.team1_score != null && match.team2_score != null
  ) {
    if (
      pred.predicted_team1_score === match.team1_score &&
      pred.predicted_team2_score === match.team2_score
    ) {
      pts = 3;
    } else if (
      (pred.predicted_team1_score - pred.predicted_team2_score) ===
      (match.team1_score - match.team2_score)
    ) {
      pts = 2;
    }
  }
  return pts;
}
