// Single-room app: there is exactly one official WC26 room. Its id always comes
// from the environment — never from `rooms.limit(1)` — so the app can never
// accidentally attach a user to the wrong room or create a new one.
//
// Server code (sync route, server components) reads DEFAULT_ROOM_ID.
// Client components only see NEXT_PUBLIC_DEFAULT_ROOM_ID (set both to the same
// UUID). A room UUID is not a secret, so exposing it to the client is safe.
export function getDefaultRoomId(): string {
  const roomId =
    process.env.DEFAULT_ROOM_ID || process.env.NEXT_PUBLIC_DEFAULT_ROOM_ID;
  if (!roomId) {
    throw new Error(
      "Official room is not configured. Set NEXT_PUBLIC_DEFAULT_ROOM_ID (and DEFAULT_ROOM_ID for the sync route) in your environment.",
    );
  }
  return roomId;
}
