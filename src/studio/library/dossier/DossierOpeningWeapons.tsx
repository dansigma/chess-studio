"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import type { CountsBook } from "@/src/chess/opening-book-counts-format";
import { numberSanLine } from "@/src/chess/pgn-clean";
import { PREP_TABLE_UNAVAILABLE, runPreparation, runWeaponSearch } from "@/src/engine/weapon-search";
import { readCachedWeaponSearch } from "@/src/engine/weapon-search-cache";
import { formatDecimal1, formatInteger } from "@/src/i18n/format";
import { tLibrary } from "@/src/i18n/library-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { openingAnchorKey } from "@/src/lib/line-opening";
import { loadCatalog } from "@/src/lib/openings-catalog";
import type { OverviewFilters } from "@/src/lib/my-games/overview-filters";
import type { PlayerHit } from "@/src/lib/player-types";
import type { DossierOpeningRow } from "@/src/lib/prep/dossier-openings";
import { DRAW_WEIGHTS, type GameGoal, type Opponent } from "@/src/lib/prep/opponent-model";
import { PREPARATION_NODE_BUDGET, weaponCardStats } from "@/src/lib/prep/preparation-board";
import { oppositeSide, type PrepSide } from "@/src/lib/prep/repertoire-coverage";
import type { WeaponProgress, WeaponResult, WeaponSearchInput, WeaponSearchResult } from "@/src/lib/prep/weapon-search";
import { useStudioStore } from "@/src/store/studio-store";
import { Button } from "../../ui/Button";
import { openPreparationBoard } from "./open-preparation-board";
import { prepareLine } from "./prepare-line";

const MARGINS = [0, 0.1, 0.2, 0.3, 0.5, 1];
const STUDY_LIMITS = [0, 3, 6, 9, 12];
const controlClass = "rounded border border-studio-border-subtle bg-studio-hover px-1.5 py-0.5 text-studio-fg";
type SearchState = { input: WeaponSearchInput } & (
  | { status: "running"; progress?: WeaponProgress }
  | { status: "result"; result: WeaponSearchResult }
  | { status: "unavailable" | "error" }
);

function WeaponCard({ weapon, input, book, locale, checked, disabled, onToggle }: {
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
  const path = [...input.lines[0].moves.slice(0, weapon.ply - 1), ...continuation];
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
      <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => prepareLine(path, oppositeSide(input.userColor))}>
        {tLibrary(locale, "library.dossier.weapons.view")}
      </Button>
    </li>
  );
}

async function withOpeningAnchor(input: WeaponSearchInput, eco: string | null): Promise<WeaponSearchInput> {
  const catalog = await loadCatalog().catch(() => []);
  const [line] = input.lines;
  const exact = new Set<string>();
  const byEco = new Set<string>();
  for (const entry of catalog) {
    if (entry.name.toLowerCase() === line.opening) exact.add(openingAnchorKey(entry.fen));
    else if (entry.eco === eco) byEco.add(openingAnchorKey(entry.fen));
  }
  const board = new Chess();
  let ecoPly: number | undefined;
  for (const [index, move] of line.moves.entries()) {
    const key = openingAnchorKey(board.move(move).after);
    if (exact.has(key)) return { ...input, lines: [{ ...line, openingPly: index + 1 }] };
    if (byEco.has(key)) ecoPly = index + 1;
  }
  return ecoPly === undefined ? input : { ...input, lines: [{ ...line, openingPly: ecoPly }] };
}

export function DossierOpeningWeapons({
  row: { key: opening, line: mainLine, eco }, opponent, opponentColor, book, locale, player, openingLabel, sources, gameCount,
  accounts, filters, gameLimit,
}: {
  row: DossierOpeningRow;
  opponent: Opponent;
  opponentColor: PrepSide;
  book: CountsBook | null | undefined;
  locale: SiteLocale;
  player: string;
  openingLabel: string;
  sources: readonly string[];
  gameCount: number;
  accounts?: readonly PlayerHit[];
  filters?: OverviewFilters;
  gameLimit?: number;
}) {
  const userColor = oppositeSide(opponentColor);
  const repertoire = useStudioStore((state) => state.boards.find((board) => board.repertoireColor === userColor)?.tree);
  const userRating = useStudioStore((state) => state.settings.maiaElo);
  const [goal, setGoal] = useState<GameGoal>("balanced");
  const [margin, setMargin] = useState(0.3);
  const [maxNewMoves, setMaxNewMoves] = useState<number>();
  const [avoidOpening, setAvoidOpening] = useState(false);
  const [search, setSearch] = useState<SearchState>();
  const [cached, setCached] = useState<{ input: WeaponSearchInput; result: WeaponSearchResult }>();
  const [selection, setSelection] = useState<{ result: WeaponSearchResult; weapons: ReadonlySet<WeaponResult> }>();
  const [build, setBuild] = useState<{ result: WeaponSearchResult; nodes: number | "error" }>();
  const controller = useRef<AbortController | null>(null);
  const line = mainLine.join(" ");
  const input = useMemo<WeaponSearchInput>(() => {
    const board = new Chess();
    const moves: string[] = [];
    for (const token of line.split(" ").filter(Boolean)) {
      try {
        moves.push(board.move(token).san);
      } catch {
        break;
      }
    }
    return {
      lines: moves.length >= (userColor === "white" ? 1 : 2) ? [{ opening, moves }] : [],
      opponent, userColor, userRating, repertoire, goal, maxNewMoves, avoidOpening,
      // A local linear UI scale: 1 pawn corresponds to 0.10 expected score.
      soundMargin: margin / 10,
    };
  }, [opening, line, opponent, userColor, userRating, repertoire, goal, margin, maxNewMoves, avoidOpening]);

  useEffect(() => {
    if (!input.lines.length || book === undefined || typeof indexedDB === "undefined") return;
    let active = true;
    void withOpeningAnchor(input, eco).then((resolved) => active ? readCachedWeaponSearch(resolved, Boolean(book)) : undefined).then((result) => {
      if (active && result) setCached({ input, result });
    });
    return () => { active = false; };
  }, [input, book, eco]);

  useEffect(() => () => {
    controller.current?.abort();
    controller.current = null;
  }, [input]);

  const current = search?.input === input ? search : undefined;
  const result = current?.status === "result" ? current.result : cached?.input === input ? cached.result : undefined;
  const running = current?.status === "running";
  const progress = running ? current.progress : undefined;

  const checked = selection?.result === result ? selection?.weapons : undefined;
  const buildProgress = build?.result === result ? build?.nodes : undefined;
  const building = typeof buildProgress === "number";

  async function createPreparation() {
    if (controller.current || !result || !checked?.size) return;
    const run = new AbortController();
    controller.current = run;
    setBuild({ result, nodes: 0 });
    const preparation = {
      search: input,
      weapons: result.results.filter(weapon => checked.has(weapon)),
      title: `Preparação: ${player} — ${openingLabel}`,
      player, sources, gameCount, date: new Date().toISOString().slice(0, 10),
      accounts, filters, gameLimit, eco,
    };
    try {
      const tree = await runPreparation(preparation, {
        signal: run.signal,
        onProgress: nodes => {
          if (!run.signal.aborted) setBuild({ result, nodes });
        },
      });
      if (!run.signal.aborted) {
        openPreparationBoard(tree, preparation);
        setBuild(undefined);
      }
    } catch {
      if (!run.signal.aborted) setBuild({ result, nodes: "error" });
    } finally {
      if (controller.current === run) controller.current = null;
    }
  }

  async function searchOpening() {
    if (controller.current) return;
    const run = new AbortController();
    controller.current = run;
    setSearch({ input, status: "running" });
    try {
      const resolved = await withOpeningAnchor(input, eco);
      if (run.signal.aborted) return;
      const result = await runWeaponSearch(resolved, {
        signal: run.signal,
        onProgress: (progress) => {
          if (!run.signal.aborted) setSearch({ input, status: "running", progress });
        },
      });
      if (!run.signal.aborted) setSearch({ input, status: "result", result });
    } catch (error) {
      if (!run.signal.aborted) {
        setSearch({ input, status: error instanceof Error && error.message === PREP_TABLE_UNAVAILABLE ? "unavailable" : "error" });
      }
    } finally {
      if (controller.current === run) controller.current = null;
    }
  }

  function cancel() {
    controller.current?.abort();
    controller.current = null;
    if (building) setBuild(undefined);
    else setSearch(undefined);
  }

  const searchLabel = tLibrary(locale, "library.dossier.weapons.title");
  return (
    <section aria-label={searchLabel} className="grid min-w-0 gap-2 border-t border-studio-border-subtle p-2">
      <h5 className="text-caption font-semibold text-studio-fg">{searchLabel}</h5>
      <fieldset disabled={running || building} className="flex min-w-0 flex-wrap gap-x-3 gap-y-2 text-caption text-studio-muted">
        <label className="grid gap-0.5">
          {tLibrary(locale, "library.dossier.weapons.goal")}
          <select className={controlClass} value={goal} onChange={(event) => setGoal(event.target.value as GameGoal)}>
            {(Object.keys(DRAW_WEIGHTS) as GameGoal[]).map((value) => (
              <option key={value} value={value}>{tLibrary(locale, `library.dossier.weapons.${value}`)}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-0.5" title={tLibrary(locale, "library.dossier.weapons.marginHelp")}>
          {tLibrary(locale, "library.dossier.weapons.margin")}
          <select className={controlClass} value={margin} onChange={(event) => setMargin(Number(event.target.value))}>
            {MARGINS.map((value) => (
              <option key={value} value={value}>
                {tLibrary(locale, "library.dossier.weapons.upTo", { value: `${value ? "−" : ""}${formatDecimal1(locale, value)}` })}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-0.5">
          {tLibrary(locale, "library.dossier.weapons.studyLimit")}
          <select className={controlClass} value={maxNewMoves ?? ""} onChange={(event) => setMaxNewMoves(event.target.value === "" ? undefined : Number(event.target.value))}>
            <option value="">{tLibrary(locale, "library.dossier.weapons.noLimit")}</option>
            {STUDY_LIMITS.map((value) => <option key={value} value={value}>{formatInteger(locale, value)}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1.5 self-end py-0.5">
          <input type="checkbox" checked={avoidOpening} onChange={(event) => setAvoidOpening(event.target.checked)} />
          {tLibrary(locale, "library.dossier.weapons.avoid")}
        </label>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2 text-caption text-studio-muted">
        {running ? (
          <>
            <Button size="sm" variant="secondary" onClick={cancel}>{tLibrary(locale, "library.dossier.weapons.cancel")}</Button>
            <span role="status">
              {tLibrary(locale, progress?.stage === "shortlist" || progress?.stage === "deep"
                ? `library.dossier.weapons.${progress.stage}` : "library.dossier.weapons.starting")}
              {progress && progress.total > 0 && ` ${progress.done}/${progress.total}`}
            </span>
          </>
        ) : (
          <Button size="sm" variant="secondary" disabled={!input.lines.length || building} onClick={searchOpening}>
            {tLibrary(locale, "library.dossier.weapons.search")}
          </Button>
        )}
        {!input.lines.length && <span>{tLibrary(locale, "library.dossier.weapons.noLine")}</span>}
        {(current?.status === "unavailable" || current?.status === "error") && (
          <span role="status">{tLibrary(locale, `library.dossier.weapons.${current.status}`)}</span>
        )}
      </div>
      {result && !running && (
        <>
          {(result.timedOutOpenings.length > 0 || result.skippedBranches > 0) && (
            <p role="status" className="text-caption text-studio-muted">{tLibrary(locale, "library.dossier.weapons.partial")}</p>
          )}
          {result.results.length > 0 ? (
            <>
              <ul className="grid min-w-0 gap-1.5">
                {result.results.map((weapon) => (
                  <WeaponCard key={`${weapon.ply}:${weapon.fen}:${weapon.move}`} weapon={weapon} input={input} book={book} locale={locale}
                    checked={checked?.has(weapon) ?? false} disabled={building} onToggle={() => {
                      const weapons = new Set(checked);
                      if (!weapons.delete(weapon)) weapons.add(weapon);
                      setSelection({ result, weapons });
                    }} />
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2 text-caption text-studio-muted">
                {building ? (
                  <>
                    <Button size="sm" variant="secondary" onClick={cancel}>{tLibrary(locale, "library.dossier.weapons.cancel")}</Button>
                    <span role="status">{tLibrary(locale, "library.dossier.weapons.building")} {buildProgress}/{PREPARATION_NODE_BUDGET}</span>
                  </>
                ) : (
                  <Button size="sm" variant="secondary" disabled={!checked?.size} onClick={createPreparation}>
                    {tLibrary(locale, "library.dossier.weapons.create")}
                  </Button>
                )}
                {buildProgress === "error" && <span role="status">{tLibrary(locale, "library.dossier.weapons.buildError")}</span>}
              </div>
            </>
          ) : (
            <p role="status" className="text-caption text-studio-muted">{tLibrary(locale, "library.dossier.weapons.empty")}</p>
          )}
        </>
      )}
    </section>
  );
}
