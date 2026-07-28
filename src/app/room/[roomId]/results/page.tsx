"use client";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { FLAGS, GROUPS } from "@/lib/constants";
import type { GroupStanding } from "@/lib/types";

export default function ResultsPage() {
  const supabase = createClient();
  const { roomId } = useParams<{ roomId: string }>();
  const [standings, setStandings] = useState<GroupStanding[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("group_standings")
      .select("*")
      .eq("room_id", roomId)
      .order("group_letter", { ascending: true })
      .order("position", { ascending: true });
    setStandings((data ?? []) as GroupStanding[]);
    setLoading(false);
  }, [roomId, supabase]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`results-${roomId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "group_standings", filter: `room_id=eq.${roomId}` }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load, roomId, supabase]);

  if (loading) return <p className="text-[var(--muted)]">Caricamento…</p>;

  const byTeam = new Map<string, GroupStanding>();
  for (const row of standings) byTeam.set(`${row.group_letter}|${row.team}`, row);

  const latest = standings.reduce<string | null>(
    (acc, r) => (!acc || r.updated_at > acc ? r.updated_at : acc),
    null,
  );

  const letters = Object.keys(GROUPS);

  // Build rows from the static GROUPS constant so we always render all 12 groups,
  // overlaying live stats where the API has reported any.
  const byGroup = new Map<string, GroupStanding[]>();
  for (const letter of letters) {
    const rows = GROUPS[letter].map((team) => {
      const live = byTeam.get(`${letter}|${team}`);
      return live ?? ({
        id: `placeholder-${letter}-${team}`,
        room_id: roomId,
        group_letter: letter,
        position: 0,
        team,
        played: 0, won: 0, drawn: 0, lost: 0,
        goals_for: 0, goals_against: 0, goal_diff: 0, points: 0,
        updated_at: "",
      } as GroupStanding);
    });
    rows.sort((a, b) =>
      b.points - a.points ||
      b.goal_diff - a.goal_diff ||
      b.goals_for - a.goals_for ||
      a.team.localeCompare(b.team)
    );
    rows.forEach((r, i) => { r.position = i + 1; });
    byGroup.set(letter, rows);
  }

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <p className="section-title">In diretta da API-Football</p>
        <h2 className="page-title">Risultati</h2>
        <p className="page-sub">
          Classifica gironi, aggiornata ad ogni sync.
          {latest && (
            <> · Ultimo aggiornamento <span className="text-ink">{new Date(latest).toLocaleString("it-IT")}</span></>
          )}
        </p>
      </header>

      <div className="grid sm:grid-cols-2 gap-3">
        {letters.map((letter) => {
          const rows = byGroup.get(letter)!;
          return (
              <section key={letter} className="card p-4 space-y-3">
                <h3 className="font-bold">
                  Girone <span className="text-[var(--gold)]">{letter}</span>
                </h3>
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="py-1 pr-2 w-5" />
                      <th className="py-1 pr-2 text-left" />
                      <th className="py-1 px-1 text-right text-[10px] uppercase tracking-wider font-normal text-[var(--muted)]">G</th>
                      <th className="py-1 px-1 text-right text-[10px] uppercase tracking-wider font-normal text-[var(--muted)]">V</th>
                      <th className="py-1 px-1 text-right text-[10px] uppercase tracking-wider font-normal text-[var(--muted)]">P</th>
                      <th className="py-1 px-1 text-right text-[10px] uppercase tracking-wider font-normal text-[var(--muted)]">S</th>
                      <th className="py-1 px-1 text-right text-[10px] uppercase tracking-wider font-normal text-[var(--muted)]">DR</th>
                      <th className="py-1 pl-2 text-right text-[10px] uppercase tracking-wider font-normal text-[var(--muted)]">Pt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const qualifies = r.position <= 2;
                      return (
                        <tr key={r.team} className="border-t border-[var(--border)] first:border-t-0">
                          <td className="py-1.5 pr-2 w-5 text-right text-[var(--muted)] text-xs">{r.position}</td>
                          <td className="py-1.5 pr-2">
                            <span className="mr-1">{FLAGS[r.team] ?? "🏳️"}</span>
                            <span className={qualifies ? "font-semibold" : ""}>{r.team}</span>
                          </td>
                          <td className="py-1.5 px-1 text-right text-xs text-[var(--muted)]">{r.played}</td>
                          <td className="py-1.5 px-1 text-right text-xs text-[var(--muted)]">{r.won}</td>
                          <td className="py-1.5 px-1 text-right text-xs text-[var(--muted)]">{r.drawn}</td>
                          <td className="py-1.5 px-1 text-right text-xs text-[var(--muted)]">{r.lost}</td>
                          <td className="py-1.5 px-1 text-right text-xs text-[var(--muted)]">
                            {r.goal_diff > 0 ? `+${r.goal_diff}` : r.goal_diff}
                          </td>
                          <td className="py-1.5 pl-2 text-right font-bold text-[var(--gold)]">{r.points}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
            </section>
          );
        })}
      </div>
    </div>
  );
}
