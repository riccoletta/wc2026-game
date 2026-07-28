"use client";
import { ROUNDS, ROUND_LABEL } from "@/lib/constants";

export default function RulesPage() {
  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <p className="section-title">Come funziona</p>
        <h2 className="page-title">Punteggio</h2>
        <p className="page-sub">
          Massimo <span className="text-[var(--gold)] font-semibold">201 punti</span> totali su tre categorie.
        </p>
      </header>

      {/* Bucket */}
      <section className="card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg flex items-center gap-2">
            <span>🎯</span> Bucket
          </h3>
          <span className="text-[var(--t1)] font-bold">max 60 pt</span>
        </div>
        <p className="text-sm text-[var(--muted)] leading-relaxed">
          Il bucket vale fino a <strong className="text-ink">60 punti</strong> totali: Tier 1 fino a <strong className="text-ink">30 pt</strong>, Tier 2 fino a <strong className="text-ink">20 pt</strong>, Tier 3 fino a <strong className="text-ink">10 pt</strong>.
          In ogni tier, chi ha la squadra arrivata più lontano prende il massimo del tier; chi ha quella uscita prima prende 0; gli outcome intermedi sono distribuiti proporzionalmente.
        </p>
        <p className="text-sm text-[var(--muted)] leading-relaxed">
          I punti Bucket vengono assegnati solo a fine Mondiale, in base al risultato finale raggiunto dalle squadre scelte. Durante il torneo, non impattano la classifica live.
        </p>
        <div className="space-y-1.5 text-sm">
          <Row label="Tier 1" value="max 30 pt" color="var(--t1)" />
          <Row label="Tier 2" value="max 20 pt" color="var(--t2)" />
          <Row label="Tier 3" value="max 10 pt" color="var(--t3)" />
        </div>
      </section>

      {/* Groups */}
      <section className="card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg flex items-center gap-2">
            <span>📋</span> Gironi
          </h3>
          <span className="text-[var(--grp)] font-bold">max 48 pt</span>
        </div>
        <p className="text-sm text-[var(--muted)] leading-relaxed">
          Per ogni girone hai previsto chi finisce <strong className="text-ink">1°</strong> e <strong className="text-ink">2°</strong>.
          Ogni girone vale max <strong className="text-ink">4 pt</strong> × 12 gironi = 48 pt.
        </p>
        <div className="space-y-1.5 text-sm">
          <Row label="Hai indovinato il 1° posto esatto" value="+2 pt" color="var(--grp)" />
          <Row label="Hai messo come 1° la squadra che è finita 2°" value="+1 pt" color="var(--grp)" />
          <Row label="Hai indovinato il 2° posto esatto" value="+2 pt" color="var(--grp)" />
          <Row label="Hai messo come 2° la squadra che è finita 1°" value="+1 pt" color="var(--grp)" />
        </div>
      </section>

      {/* Knockout */}
      <section className="card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg flex items-center gap-2">
            <span>🏆</span> Knockout
          </h3>
          <span className="text-[var(--ko)] font-bold">max 93 pt</span>
        </div>
        <p className="text-sm text-[var(--muted)] leading-relaxed">
          Per ogni partita della fase a eliminazione diretta prevedi vincitore e risultato esatto.
          Vale uguale per tutti i round. 31 partite × max 3 pt = 93 pt.
        </p>
        <div className="space-y-1.5 text-sm">
          <Row label="Risultato esatto (es. 2–1 e hai detto 2–1)" value="+3 pt" color="var(--ko)" />
          <Row label="Vincitore giusto + differenza reti giusta (es. 2–1 e hai detto 3–2)" value="+2 pt" color="var(--ko)" />
          <Row label="Hai indovinato solo il vincitore" value="+1 pt" color="var(--ko)" />
          <Row label="Vincitore sbagliato" value="0 pt" color="var(--muted)" />
        </div>
        <p className="text-xs text-[var(--muted)] leading-relaxed">
          Il risultato esatto si riferisce ai tempi regolamentari (inclusi supplementari).
          I rigori decidono chi passa ma non cambiano il punteggio: se finisce 1–1 e una squadra
          vince ai rigori, il risultato esatto resta 1–1; il vincitore è chi passa il turno.
        </p>
      </section>

      {/* Total */}
      <section className="card-flat p-4 flex items-center justify-between">
        <span className="font-bold">Totale massimo</span>
        <span className="text-2xl font-black text-[var(--gold)]">201 pt</span>
      </section>
    </div>
  );
}

function Row({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1 border-b border-[var(--border)] last:border-0">
      <span className="text-[var(--muted)]">{label}</span>
      <span className="font-semibold shrink-0" style={{ color }}>{value}</span>
    </div>
  );
}
