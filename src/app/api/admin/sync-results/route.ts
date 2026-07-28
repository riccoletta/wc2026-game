// POST /api/admin/sync-results — admin-triggered write sync.
//
// Authenticates the caller via their Supabase session (cookie-based), verifies
// they are an admin of DEFAULT_ROOM_ID, then proxies to the existing
// /api/sync-results?dryRun=false route server-side with the CRON_SECRET bearer
// token. This keeps CRON_SECRET server-only while letting admins trigger a
// write sync from the UI.

import { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getDefaultRoomId } from "@/lib/room";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const supabase = createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json(
      { ok: false, error: "Non autorizzato" },
      { status: 401 },
    );
  }

  let roomId: string;
  try {
    roomId = getDefaultRoomId();
  } catch {
    return Response.json(
      { ok: false, error: "Room predefinita non configurata." },
      { status: 500 },
    );
  }

  const { data: membership } = await supabase
    .from("room_members")
    .select("is_admin")
    .eq("room_id", roomId)
    .eq("user_id", user.id)
    .single();

  if (!membership?.is_admin) {
    return Response.json(
      { ok: false, error: "Solo admin" },
      { status: 403 },
    );
  }

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return Response.json(
      { ok: false, error: "Sync non configurato (CRON_SECRET mancante)." },
      { status: 500 },
    );
  }

  const origin = new URL(request.url).origin;
  const syncUrl = `${origin}/api/sync-results?dryRun=false`;

  const syncRes = await fetch(syncUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${cronSecret}` },
  });

  const data = await syncRes.json();
  return Response.json(data, { status: syncRes.status });
}
