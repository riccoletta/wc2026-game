"use client";
import { FLAGS, ODDS } from "@/lib/constants";

export function TeamChip({
  team, selected, onClick, showOdds = false, disabled = false,
}: {
  team: string; selected?: boolean; onClick?: () => void;
  showOdds?: boolean; disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`chip ${selected ? "chip-selected" : ""} ${disabled ? "opacity-60" : ""}`}
    >
      <span>{FLAGS[team] ?? "🏳️"}</span>
      <span className="text-sm">{team}</span>
      {showOdds && ODDS[team] && <span className="odds-badge">{ODDS[team]}</span>}
    </button>
  );
}
