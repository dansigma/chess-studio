"use client";

import { useEffect, useMemo, useState } from "react";
import type { GameTree, Path } from "@/src/chess/tree";
import { tLibrary } from "@/src/i18n/library-strings";
import type { Opponent } from "@/src/lib/prep/opponent-model";
import { selectActiveBoard, useStudioStore } from "@/src/store/studio-store";
import { PreparationSignInInvite } from "./PreparationSignInInvite";
import { WeaponSearchSection } from "./library/dossier/WeaponSearchSection";
import { useCountsBook } from "./library/dossier/use-counts-book";
import { buildPreparationOpponentAsync, loadPreparationGames } from "./library/prep-refresh-loader";
import { parsePrepPanelParams, type PrepPanelParams } from "./prep-panel-params";

function positionFromPath(tree: GameTree, path: Path) {
  const moves: string[] = [];
  let fen = tree.startFen;
  let children = tree.children;
  let lastMove: string | undefined;
  for (const index of path) {
    const node = children[index];
    if (!node) return { moves: [] };
    const [, turn, , , , number] = fen.split(" ");
    lastMove = `${number}${turn === "w" ? "." : "..."}${node.san}`;
    moves.push(node.san);
    children = node.children;
    fen = node.fen;
  }
  return { moves, lastMove };
}

export function PrepWeaponsPanel({ params }: { params?: unknown }) {
  const context = useMemo(() => parsePrepPanelParams(params), [params]);
  const user = useStudioStore(state => state.user);
  const locale = useStudioStore(state => state.settings.locale);
  if (!user) return <PreparationSignInInvite locale={locale} />;
  return context && <PositionWeapons key={JSON.stringify([user.id, context])} context={context} />;
}

function PositionWeapons({ context }: { context: PrepPanelParams }) {
  const { accounts, displayName, opponentColor, gameLimit, filters } = context;
  const locale = useStudioStore(state => state.settings.locale);
  const databases = useStudioStore(state => state.files.databases);
  const { tree, path } = useStudioStore(selectActiveBoard);
  const book = useCountsBook();
  const [loaded, setLoaded] = useState<{
    databases: typeof databases;
    opponent: Opponent;
    gameCount: number;
  } | { databases: typeof databases; error: true }>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const games = await loadPreparationGames(accounts, filters, gameLimit, databases, signal);
        signal.throwIfAborted();
        const opponent = await buildPreparationOpponentAsync(games, Date.now(), signal);
        if (!signal.aborted) setLoaded({ databases, opponent, gameCount: games.length });
      } catch {
        if (!signal.aborted) setLoaded({ databases, error: true });
      }
    })();
    return () => controller.abort();
  }, [accounts, filters, gameLimit, databases]);

  const position = positionFromPath(tree, path);
  const current = loaded?.databases === databases ? loaded : undefined;
  if (current && "error" in current) {
    return <p role="status" className="p-2 text-caption text-studio-muted">
      {tLibrary(locale, "library.dossier.weapons.gamesError")}
    </p>;
  }
  const caption = position.lastMove
    ? tLibrary(locale, "library.dossier.weapons.afterMove", { move: position.lastMove })
    : tLibrary(locale, "library.dossier.weapons.startPosition");

  return (
    <div className="h-full overflow-auto bg-studio-panel">
      <WeaponSearchSection
        opening="Position"
        openingLabel={caption}
        mainLine={position.moves}
        atPosition={{ startFen: tree.startFen, caption }}
        opponent={current?.opponent}
        opponentColor={opponentColor}
        book={book}
        locale={locale}
        player={displayName}
        sources={[...new Set(accounts.map(account => tLibrary(locale, `library.dossier.source.${account.source}`)))]}
        gameCount={current?.gameCount ?? 0}
        accounts={accounts}
        filters={filters}
        gameLimit={gameLimit}
      />
    </div>
  );
}
