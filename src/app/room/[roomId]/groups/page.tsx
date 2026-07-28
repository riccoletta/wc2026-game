"use client";
import { useEffect, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { GROUPS, FLAGS } from "@/lib/constants";

type Pred = { first_place: string; second_place: string };

export default function GroupsPage() {
  const supabase = createClient();
  const { roomId } = useParams<{ roomId: string }>();
  const [userId, setUserId] = useState<string | null>(null);
  const [adminLocked, setAdminLocked] = useState(false);
  const [savedPreds, setSavedPreds] = useState<Record<string, Pred>>({});
  const [draftPreds, setDraftPreds] = useState<Record<string, Pred>>({});
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error" | "warning"; msg: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const groupKeys = Object.keys(GROUPS);

  const fetchPreds = useCallback(async (uid: string) => {
    const { data } = await supabase
      .from("group_predictions")
      .select("group_letter,first_place,second_place")
      .eq("room_id", roomId)
      .eq("user_id", uid);
    const m: Record<string, Pred> = {};
    for (const p of data ?? []) m[p.group_letter] = { first_place: p.first_place, second_place: p.second_place };
    setSavedPreds(m);
    return m;
  }, [roomId, supabase]);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);
      const { data: room } = await supabase
        .from("rooms")
        .select("groups_locked")
        .eq("id", roomId)
        .single();
      setAdminLocked(!!room?.groups_locked);
      await fetchPreds(user.id);
      setLoading(false);
    })();
  }, [roomId, supabase, fetchPreds]);

  useEffect(() => {
    const ch = supabase
      .channel(`group-locks-${roomId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "rooms", filter: `id=eq.${roomId}` },
        (payload) => {
          const next = payload.new as { groups_locked?: boolean };
          if (next.groups_locked !== undefined) {
            setAdminLocked(!!next.groups_locked);
            if (next.groups_locked) {
              setEditing(false);
              setDraftPreds({});
              setFeedback(null);
            }
          }
        },
      )
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [roomId, supabase]);

  function enterEdit() {
    setDraftPreds(structuredClone(savedPreds));
    setFeedback(null);
    setEditing(true);
  }

  function cancelEdit() {
    setDraftPreds({});
    setFeedback(null);
    setEditing(false);
  }

  function tap(group: string, team: string) {
    if (!editing) return;
    setDraftPreds((s) => {
      const cur: Pred = s[group] ?? { first_place: "", second_place: "" };
      let next: Pred;
      if (cur.first_place === team) {
        next = { first_place: "", second_place: cur.second_place };
      } else if (cur.second_place === team) {
        next = { first_place: cur.first_place, second_place: "" };
      } else if (!cur.first_place) {
        next = { first_place: team, second_place: cur.second_place };
      } else if (!cur.second_place) {
        next = { first_place: cur.first_place, second_place: team };
      } else {
        next = { first_place: cur.first_place, second_place: team };
      }
      return { ...s, [group]: next };
    });
  }

  async function saveAll() {
    if (!userId) return;

    for (const g of groupKeys) {
      const p = draftPreds[g];
      if (!p?.first_place || !p?.second_place) {
        setFeedback({ type: "warning", msg: "Completa tutti i gironi prima di salvare." });
        return;
      }
      if (p.first_place === p.second_place) {
        setFeedback({ type: "warning", msg: `Girone ${g}: la prima e la seconda non possono essere la stessa squadra.` });
        return;
      }
    }

    setSaving(true);
    setFeedback(null);

    const rows = groupKeys.map((g) => ({
      room_id: roomId,
      user_id: userId,
      group_letter: g,
      first_place: draftPreds[g].first_place,
      second_place: draftPreds[g].second_place,
    }));

    console.log("group_predictions payload", rows);

    const { error } = await supabase
      .from("group_predictions")
      .upsert(rows, { onConflict: "room_id,user_id,group_letter" });

    if (error) {
      console.error("group_predictions save failed", error);
      setFeedback({ type: "error", msg: "Errore nel salvataggio. Riprova." });
      setSaving(false);
      return;
    }

    await fetchPreds(userId);
    setSaving(false);
    setEditing(false);
    setDraftPreds({});
    setFeedback({ type: "success", msg: "Pronostici salvati ✅" });
  }

  const preds = editing ? draftPreds : savedPreds;
  const done = groupKeys.filter((g) => savedPreds[g]?.first_place && savedPreds[g]?.second_place).length;
  const locked = adminLocked;

  const hasDraftChanges = editing && JSON.stringify(draftPreds) !== JSON.stringify(savedPreds);

  if (loading) {
    return (
      <div className="space-y-5">
        <header className="space-y-3">
          <div>
            <p className="section-title">Gioco 2A</p>
            <h2 className="page-title">Fase a gironi</h2>
          </div>
        </header>
        <div className="card p-4 text-center text-[var(--muted)] animate-pulse">Caricamento…</div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <header className="space-y-3">
        <div className="flex items-end justify-between">
          <div>
            <p className="section-title">Gioco 2A</p>
            <h2 className="page-title">Fase a gironi</h2>
          </div>
          <div className="text-right">
            <div className="text-xs text-[var(--muted)]">completati</div>
            <div className="font-bold">
              <span className="text-[var(--gold)]">{done}</span> / {groupKeys.length}
            </div>
          </div>
        </div>
        <div className="progress-bar">
          <div style={{ width: `${(done / groupKeys.length) * 100}%` }} />
        </div>
        <p className="page-sub">
          Tocca una volta per 🥇 1°, di nuovo per 🥈 2°. 2 pt posizione esatta, 1 pt squadra giusta posizione sbagliata.
          Max <span className="text-[var(--gold)] font-semibold">48 pt</span>.
        </p>
      </header>

      {locked && (
        <div className="card p-3 text-sm text-[var(--gold)] flex items-center gap-2">
          🔒 <span>Gironi bloccati. Non puoi più modificare i pronostici.</span>
        </div>
      )}

      {feedback && (
        <div
          className={`card p-3 text-sm flex items-center gap-2 ${
            feedback.type === "success"
              ? "text-emerald-300"
              : feedback.type === "error"
                ? "text-red-400"
                : "text-amber-300"
          }`}
        >
          {feedback.type === "success" && "✅"}
          {feedback.type === "error" && "❌"}
          {feedback.type === "warning" && "⚠️"}
          <span>{feedback.msg}</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        {!locked && !editing && (
          <button onClick={enterEdit} className="btn btn-sm">
            Modifica pronostici
          </button>
        )}
        {editing && (
          <>
            <div className="flex items-center gap-2">
              <button onClick={saveAll} disabled={saving} className="btn btn-sm">
                {saving ? "Salvataggio…" : "Salva pronostici"}
              </button>
              <button onClick={cancelEdit} disabled={saving} className="btn-ghost btn-sm">
                Annulla
              </button>
            </div>
            {hasDraftChanges && (
              <span className="text-xs text-amber-300">Modifiche non salvate</span>
            )}
          </>
        )}
        {!editing && !locked && done === groupKeys.length && (
          <span className="text-xs text-emerald-300">{done}/{groupKeys.length} gironi completati</span>
        )}
        {!editing && !locked && done > 0 && done < groupKeys.length && (
          <span className="text-xs text-[var(--muted)]">{done}/{groupKeys.length} gironi completati</span>
        )}
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        {Object.entries(GROUPS).map(([letter, teams]) => {
          const p = preds[letter] ?? { first_place: "", second_place: "" };
          const complete = p.first_place && p.second_place;
          return (
            <section key={letter} className="card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-bold">
                  Girone <span className="text-[var(--gold)]">{letter}</span>
                </h3>
                {complete && !editing && <span className="text-emerald-300 text-xs">✓</span>}
              </div>
              <div className="space-y-2">
                {teams.map((t) => {
                  const isFirst = p.first_place === t;
                  const isSecond = p.second_place === t;
                  return (
                    <button
                      key={t}
                      disabled={!editing}
                      onClick={() => tap(letter, t)}
                      className={`team-card ${isFirst ? "first" : ""} ${isSecond ? "second" : ""}`}
                    >
                      <span className="flag">{FLAGS[t] ?? "🏳️"}</span>
                      <span className="name">{t}</span>
                      {isFirst && <span className="slot">1°</span>}
                      {isSecond && <span className="slot">2°</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {editing && (
        <div className="flex items-center justify-center gap-2 pb-4">
          <button onClick={saveAll} disabled={saving} className="btn">
            {saving ? "Salvataggio…" : "Salva pronostici"}
          </button>
          <button onClick={cancelEdit} disabled={saving} className="btn-ghost">
            Annulla
          </button>
        </div>
      )}
    </div>
  );
}
