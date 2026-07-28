export type Room = {
  id: string;
  name: string;
  code: string;
  created_by: string;
  tiers: Record<string, string[]>;
  groups_locked: boolean;
  knockout_locked: Record<string, boolean>;
  tiers_locked: boolean;
  created_at: string;
};

export type Member = {
  id: string;
  room_id: string;
  user_id: string;
  display_name: string;
  email: string | null;
  is_admin: boolean;
  onboarding_done: boolean;
};

export type BucketPick = { id: string; room_id: string; user_id: string; tier: string; team: string };
export type TeamProgress = { id: string; room_id: string; team: string; round: string };
export type GroupPrediction = {
  id: string; room_id: string; user_id: string;
  group_letter: string; first_place: string; second_place: string;
};
export type GroupResult = {
  id: string; room_id: string; group_letter: string;
  first_place: string | null; second_place: string | null;
};
export type KnockoutMatch = {
  id: string; room_id: string; round: string;
  team1: string; team2: string; winner: string | null; match_order: number;
  api_fixture_id: number | null;
  team1_score: number | null; team2_score: number | null;
  kickoff_at: string | null;
};
export type GroupStanding = {
  id: string; room_id: string; group_letter: string; position: number;
  team: string; played: number; won: number; drawn: number; lost: number;
  goals_for: number; goals_against: number; goal_diff: number; points: number;
  updated_at: string;
};
export type KnockoutPrediction = {
  id: string; room_id: string; user_id: string; match_id: string; predicted_winner: string;
  predicted_team1_score: number | null; predicted_team2_score: number | null;
};
