import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { TabBar } from "@/components/TabBar";
import { getDefaultRoomId } from "@/lib/room";

export default async function RoomLayout({
  children, params,
}: { children: React.ReactNode; params: { roomId: string } }) {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/");
  // Single-room app: only the official room is reachable. Any other id is
  // bounced to the official standings rather than allowed through.
  const defaultRoomId = getDefaultRoomId();
  if (params.roomId !== defaultRoomId) redirect(`/room/${defaultRoomId}/standings`);
  const { data: member } = await supabase
    .from("room_members")
    .select("is_admin, display_name, onboarding_done")
    .eq("room_id", params.roomId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!member) redirect("/join");
  if (!member.is_admin && !member.onboarding_done) redirect("/join");

  return (
    <div className="max-w-2xl mx-auto px-4 pt-5 pb-32">
      <header className="flex items-center justify-between mb-5">
        <div>
          <p className="section-title">UV · Summer 2026</p>
          <h1 className="text-xl font-bold text-[var(--gold)]">WC26 Prediction Game</h1>
        </div>
        <span className="text-xs text-[var(--muted)]">
          {member.display_name}{member.is_admin && " · admin"}
        </span>
      </header>
      {children}
      <TabBar roomId={params.roomId} isAdmin={!!member.is_admin} />
    </div>
  );
}
