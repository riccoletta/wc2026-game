// GET/POST /api/sync-results — football-data.org sync.
//
// SAFETY MODEL:
//   - Provider is football-data.org (the legacy API-Football path lives in
//     ./legacy-api-football.ts and is no longer wired to this route).
//   - DEFAULT is dry-run: fetch + normalize + plan + return JSON, NO writes.
//     A bare `/api/sync-results` is always safe.
//   - Write mode (dryRun=false) is fail-closed: every guard below must pass or
//     nothing is written and no service-role client is even constructed.
//   - Write mode targets ONLY DEFAULT_ROOM_ID. It never selects the first room,
//     never creates a room, never touches auth users / memberships / predictions.
//   - Tables written: group_standings, group_results, knockout_matches,
//     team_progress. Nothing else.

import { NextRequest } from "next/server";
import { fetchFootballDataSnapshot } from "@/lib/football-data/client";
import { normalizeSnapshot } from "@/lib/football-data/normalize";
import { buildFootballDataSyncPlan } from "@/lib/football-data/sync-plan";
import { FootballDataError } from "@/lib/football-data/errors";

export const dynamic = "force-dynamic";

const PROVIDER = "football-data" as const;
const SAMPLE_LIMIT = 3;

// `dryRun=false` (and only that) means write. Missing / "true" / anything else
// stays in safe dry-run mode.
function isWriteMode(request: NextRequest): boolean {
  return request.nextUrl.searchParams.get("dryRun") === "false";
}

function errorResponse(
  mode: "dry_run" | "write",
  error: string,
  details?: unknown,
  status = 400
) {
  return Response.json(
    { ok: false, provider: PROVIDER, mode, error, ...(details ? { details } : {}) },
    { status }
  );
}

async function fetchPlan(roomId: string | null) {
  const raw = await fetchFootballDataSnapshot();
  if (!Array.isArray(raw.matches) || !Array.isArray(raw.teams)) {
    throw new FootballDataError(
      "Invalid provider response shape: expected arrays for matches and teams."
    );
  }
  const snapshot = normalizeSnapshot(raw);
  const plan = buildFootballDataSyncPlan(snapshot, { roomId });
  return plan;
}

// ─── Dry-run (default): no Supabase client, no service-role key read, no writes ──
async function runDryRun() {
  // Only FOOTBALL_DATA_KEY is required here; the client throws a
  // FootballDataConfigError if it is missing.
  let plan;
  try {
    plan = await fetchPlan(null);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return errorResponse("dry_run", msg, undefined, 502);
  }

  const sample = (rows: unknown[]) => rows.slice(0, SAMPLE_LIMIT);

  return Response.json({
    ok: true,
    provider: PROVIDER,
    mode: "dry_run",
    generatedAt: plan.generatedAt,
    summary: plan.summary,
    warnings: plan.warnings,
    unmappedTeams: plan.unmappedTeams,
    samples: {
      groupStandingsToUpsert: sample(plan.groupStandingsToUpsert),
      groupResultsToUpsert: sample(plan.groupResultsToUpsert),
      knockoutMatchesToUpsert: sample(plan.knockoutMatchesToUpsert),
      teamProgressToUpsert: sample(plan.teamProgressToUpsert),
    },
  });
}

// ─── Write mode: fail-closed guards, then write ONLY to DEFAULT_ROOM_ID ─────────
async function runWrite(request: NextRequest) {
  // Guard 1: writes must be explicitly enabled.
  if (process.env.SYNC_WRITE_ENABLED !== "true") {
    return errorResponse("write", "Writes are disabled (SYNC_WRITE_ENABLED is not \"true\").", undefined, 403);
  }

  // Guard 2 + 3: CRON_SECRET must exist AND match the bearer token. Checking
  // existence first means we never compare against "Bearer undefined".
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return errorResponse("write", "CRON_SECRET is not configured; refusing to write.", undefined, 403);
  }
  const auth = request.headers.get("authorization");
  if (auth !== `Bearer ${cronSecret}`) {
    return errorResponse("write", "Unauthorized: missing or invalid Bearer token.", undefined, 401);
  }

  // Guard 4-7: everything the write path needs must be present.
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const roomId = process.env.DEFAULT_ROOM_ID;
  const footballDataKey = process.env.FOOTBALL_DATA_KEY;

  const missing: string[] = [];
  if (!serviceRoleKey) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl) missing.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!roomId) missing.push("DEFAULT_ROOM_ID");
  if (!footballDataKey) missing.push("FOOTBALL_DATA_KEY");
  if (missing.length > 0) {
    return errorResponse(
      "write",
      "Write mode is not fully configured; refusing to write.",
      { missing },
      403
    );
  }

  // All guards passed. Fetch + plan BEFORE constructing the service-role client
  // so a provider failure never opens a privileged DB connection.
  let plan: Awaited<ReturnType<typeof fetchPlan>>;
  try {
    plan = await fetchPlan(roomId!);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return errorResponse("write", msg, undefined, 502);
  }

  // Service-role client (bypasses RLS) is created only now — after every guard.
  const { createClient } = await import("@supabase/supabase-js");
  const supabase = createClient(supabaseUrl!, serviceRoleKey!, {
    auth: { persistSession: false },
  });

  const writes = {
    groupStandings: 0,
    groupResults: 0,
    knockoutMatches: 0,
    teamProgress: 0,
  };
  const warnings = [...plan.warnings];

  // Best-effort observability log. Service-role client bypasses RLS, so this
  // insert is the ONLY writer of api_sync_logs. A log failure must never hide
  // the underlying sync outcome — it only appends a warning.
  async function persistLog(status: "success" | "warning" | "error", errorMessage?: string) {
    const { error } = await supabase.from("api_sync_logs").insert({
      room_id: roomId,
      provider: PROVIDER,
      mode: "write",
      status,
      summary: plan.summary,
      warnings,
      unmapped_teams: plan.unmappedTeams,
      writes,
      error_message: errorMessage ?? null,
    });
    if (error) {
      warnings.push({
        code: "sync_log_insert_failed",
        message: `Failed to persist sync log: ${error.message}`,
      });
    }
  }

  // On an upsert failure, record an error log (with whatever was written so
  // far) then return the original error to the caller.
  async function failWrite(message: string) {
    await persistLog("error", message);
    return errorResponse("write", message, { warnings }, 500);
  }

  // group_standings — full standings derived from finished group matches.
  if (plan.groupStandingsToUpsert.length > 0) {
    const { error } = await supabase
      .from("group_standings")
      .upsert(plan.groupStandingsToUpsert, {
        onConflict: "room_id,group_letter,position",
      });
    if (error) {
      return failWrite(`group_standings upsert failed: ${error.message}`);
    }
    writes.groupStandings = plan.groupStandingsToUpsert.length;
  }

  // group_results — only complete groups (plan finalizes when all 4 played 3).
  if (plan.groupResultsToUpsert.length > 0) {
    const { error } = await supabase
      .from("group_results")
      .upsert(plan.groupResultsToUpsert, { onConflict: "room_id,group_letter" });
    if (error) {
      return failWrite(`group_results upsert failed: ${error.message}`);
    }
    writes.groupResults = plan.groupResultsToUpsert.length;
  }

  // knockout_matches — only fully-resolved fixtures (plan skips unresolved).
  // Writes scores too (team1_score/team2_score), unlike the legacy path.
  if (plan.knockoutMatchesToUpsert.length > 0) {
    const { error } = await supabase
      .from("knockout_matches")
      .upsert(plan.knockoutMatchesToUpsert, {
        onConflict: "room_id,api_fixture_id",
      });
    if (error) {
      return failWrite(`knockout_matches upsert failed: ${error.message}`);
    }
    writes.knockoutMatches = plan.knockoutMatchesToUpsert.length;
  }

  // team_progress — conservative (plan only derives from complete results).
  if (plan.teamProgressToUpsert.length > 0) {
    const { error } = await supabase
      .from("team_progress")
      .upsert(plan.teamProgressToUpsert, { onConflict: "room_id,team" });
    if (error) {
      return failWrite(`team_progress upsert failed: ${error.message}`);
    }
    writes.teamProgress = plan.teamProgressToUpsert.length;
  }

  const status = warnings.length > 0 ? "warning" : "success";
  await persistLog(status);

  return Response.json({
    ok: true,
    provider: PROVIDER,
    mode: "write",
    status,
    generatedAt: plan.generatedAt,
    summary: plan.summary,
    writes,
    warnings,
    unmappedTeams: plan.unmappedTeams,
  });
}

async function handle(request: NextRequest) {
  return isWriteMode(request) ? runWrite(request) : runDryRun();
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
