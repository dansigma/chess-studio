"use client";

import { Chess } from "chess.js";
import type { CountsBook } from "@/src/chess/opening-book-counts-format";
import { numberSanLine } from "@/src/chess/pgn-clean";
import { formatDecimal1, formatInteger } from "@/src/i18n/format";
import { tLibrary } from "@/src/i18n/library-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { weaponCardStats } from "@/src/lib/prep/preparation-board";
import { oppositeSide } from "@/src/lib/prep/repertoire-coverage";
import type { WeaponResult, WeaponSearchInput } from "@/src/lib/prep/weapon-search";
import { Button } from "../../ui/Button";
import { prepareLine } from "./prepare-line";

export function WeaponCard({ weapon, input, book, locale, checked, disabled, onToggle }: {
  weapon: WeaponResult;
  input: WeaponSearchInput;
  book: CountsBook | null | undefined;
  locale: SiteLocale;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const board = new Chess(weapon.fen);
  const continuation = weapon.line.map((move) => board.move(move).san);
  const path = [...(input.lines[0]?.moves ?? []).slice(0, weapon.ply - 1), ...continuation];
  const deviation = new Chess(weapon.fen).move(weapon.move);
  const moveNumber = weapon.fen.split(" ")[5];
  const move = `${moveNumber}${deviation.color === "w" ? "." : "..."} ${deviation.san}`;
  const { games, share } = weaponCardStats(weapon, input.opponent, book);
  const integer = (value: number) => formatInteger(locale, value);
  const percent = (value: number | null) => value === null ? "—" : `${formatDecimal1(locale, 100 * value)}%`;
  const gain = Math.round(weapon.gain * 100);
  return (
    <li className="grid min-w-0 gap-1 rounded border border-studio-border-subtle p-2 text-caption text-studio-muted">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <label className="flex items-center gap-1.5 text-dense text-studio-fg">
          <input type="checkbox" checked={checked} disabled={disabled} onChange={onToggle}
            aria-label={tLibrary(locale, "library.dossier.weapons.pick", { move })} />
          <strong>{move}</strong>
        </label>
        <span className="rounded bg-studio-hover-strong px-1">{tLibrary(locale, weapon.label === "evita a abertura dele"
          ? "library.dossier.weapons.avoids" : "library.dossier.weapons.inside")}</span>
        {weapon.outOfPreparation && <span>{tLibrary(locale, "library.dossier.weapons.outsidePrep")}</span>}
      </div>
      <p className="break-words text-studio-fg">{numberSanLine(path.join(" "))}</p>
      <p>
        {tLibrary(locale, games === 1 ? "library.dossier.weapons.games.one" : "library.dossier.weapons.games.other", { count: integer(games) })}
        {" · "}
        {share === null ? tLibrary(locale, "library.dossier.weapons.bookUnknown")
          : tLibrary(locale, "library.dossier.weapons.book", { share: integer(100 * share) })}
      </p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5">
        <dt title={tLibrary(locale, "library.dossier.weapons.soundnessHelp")}>{tLibrary(locale, "library.dossier.weapons.soundness")}</dt>
        <dd>{tLibrary(locale, "library.dossier.weapons.versus", {
          weapon: percent(weapon.soundScore), main: percent(weapon.mainSoundScore),
        })}</dd>
        <dt>{tLibrary(locale, "library.dossier.weapons.difficulty")}</dt>
        <dd>{tLibrary(locale, "library.dossier.weapons.difficultyValue", {
          count: integer(weapon.hardOnlyMoves), chance: integer(100 * weapon.findAllChance),
        })}</dd>
        <dt>{tLibrary(locale, "library.dossier.weapons.gain")}</dt>
        <dd>{tLibrary(locale, "library.dossier.weapons.gainValue", {
          gain: `${gain > 0 ? "+" : gain < 0 ? "−" : ""}${integer(Math.abs(gain))}`,
        })}</dd>
        <dt>{tLibrary(locale, "library.dossier.weapons.study")}</dt>
        <dd>{tLibrary(locale, "library.dossier.weapons.newMoves", { count: integer(weapon.newMoves) })}</dd>
      </dl>
      <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => prepareLine(path, oppositeSide(input.userColor), { startFen: input.lines[0].startFen })}>
        {tLibrary(locale, "library.dossier.weapons.view")}
      </Button>
    </li>
  );
}
