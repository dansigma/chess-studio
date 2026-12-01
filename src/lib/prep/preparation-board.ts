import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { CountsBook } from "@/src/chess/opening-book-counts-format";
import { formatDecimal1, formatInteger } from "@/src/i18n/format";
import { createEmptyTree, fenKey, type GameTree, type TreeNode } from "@/src/chess/tree";
import type { OverviewFilters } from "@/src/lib/my-games/overview-filters";
import type { PlayerHit } from "@/src/lib/player-types";
import { difficulty, DRAW_WEIGHTS, ERROR_REGRET_THRESHOLD, expectedScore, opponentPolicy, type GameGoal } from "./opponent-model";
import { findModelGames } from "./model-games";
import type { Wdl } from "./opening-prep-table";
import { WEAPON_COMMENT_MARKER } from "./preparation-import";
import type { WeaponPosition, WeaponResult, WeaponSearchInput, WeaponSearchOptions } from "./weapon-search";
import { searchHorizon } from "./weapon-search";

export const PREPARATION_NODE_BUDGET = 240;
const REPLY_COVERAGE = 0.9;
const MIN_LINE_PROBABILITY = 0.02;
const BLUNDER_THRESHOLD = 0.20;
const GOAL_NAMES = { win: "Jogar para ganhar", balanced: "Equilibrado", solid: "Jogar com solidez" };
const percentFormat = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const percent = (value: number) => percentFormat.format(value);
const scoreText = (value: number | null) => value === null ? "—" : percent(value);

export type PreparationInput = {
  search: WeaponSearchInput;
  weapons: readonly WeaponResult[];
  title: string;
  player: string;
  sources: readonly string[];
  gameCount: number;
  date: string;
  accounts?: readonly PlayerHit[];
  filters?: OverviewFilters;
  gameLimit?: number;
  eco?: string | null;
};

export type PreparationHeader = {
  player: string;
  sources: string[];
  gameCount: number;
  date: string;
  updatedDate?: string;
  goal: GameGoal;
  soundMargin: number;
  maxNewMoves?: number;
  avoidOpening: boolean;
  versions: string[];
};

const GOAL_BY_NAME = Object.fromEntries(
  (Object.entries(GOAL_NAMES) as [GameGoal, string][]).map(([goal, name]) => [name, goal]),
) as Record<string, GameGoal>;

function parsePtNumber(raw: string): number {
  return Number(raw.trim().replace(",", "."));
}

/** Parses the summary comment written by `buildPreparationBoard`. */
export function parsePreparationHeader(comment: string | undefined): PreparationHeader | null {
  if (!comment) return null;
  const player = /Jogador:\s*(.+?)\.\s+Fontes:/.exec(comment)?.[1]?.trim();
  const rawSources = /Fontes:\s*(.+?)\.\s+Partidas:/.exec(comment)?.[1]?.trim();
  const rawGames = /Partidas:\s*(\d+)\.\s+Data:/.exec(comment)?.[1];
  const date = /Data:\s*(\d{4}-\d{2}-\d{2})\./.exec(comment)?.[1];
  const updatedDate = /Atualizada:\s*(\d{4}-\d{2}-\d{2})\./.exec(comment)?.[1];
  const rawGoal = /Objetivo:\s*(.+?)\s*\(peso do empate:/.exec(comment)?.[1]?.trim();
  const rawMargin = /Margem de solidez \(ΔE\):\s*([\d.,]+)%\./.exec(comment)?.[1];
  const rawStudy = /Limite de estudo:\s*(.+?)\.\s+Evitar a abertura:/.exec(comment)?.[1]?.trim();
  const rawAvoid = /Evitar a abertura:\s*(sim|não)\./.exec(comment)?.[1];
  const rawVersions = /Versões da tabela e dos modelos:\s*(.+?)\.\s*$/.exec(comment)?.[1]?.trim();

  if (!player || !rawSources || !rawGames || !date || !rawGoal || !rawMargin || !rawStudy || !rawAvoid) {
    return null;
  }
  const goal = GOAL_BY_NAME[rawGoal];
  const gameCount = Number(rawGames);
  const soundMargin = parsePtNumber(rawMargin) / 100;
  if (!goal || !Number.isFinite(gameCount) || !Number.isFinite(soundMargin)) {
    return null;
  }
  const maxNewMoves = rawStudy === "sem limite" ? undefined : Number(rawStudy);
  if (maxNewMoves !== undefined && !Number.isFinite(maxNewMoves)) {
    return null;
  }
  const sources = rawSources === "—" ? [] : rawSources.split(",").map((s) => s.trim()).filter(Boolean);
  const versions = rawVersions ? rawVersions.split(",").map((s) => s.trim()).filter(Boolean) : [];
  return {
    player,
    sources,
    gameCount,
    date,
    ...(updatedDate ? { updatedDate } : {}),
    goal,
    soundMargin,
    maxNewMoves,
    avoidOpening: rawAvoid === "sim",
    versions,
  };
}

/** Updates the game count and update date in a preparation header comment. */
export function updatePreparationHeader(
  comment: string | undefined,
  update: { gameCount: number; updatedDate: string; versions?: readonly string[] },
): string | undefined {
  if (!comment) return comment;
  let next = comment.replace(/Partidas:\s*\d+\./, `Partidas: ${update.gameCount}.`);
  if (/Atualizada:\s*\d{4}-\d{2}-\d{2}\./.test(next)) {
    next = next.replace(/Atualizada:\s*\d{4}-\d{2}-\d{2}\./, `Atualizada: ${update.updatedDate}.`);
  } else if (/Data:\s*\d{4}-\d{2}-\d{2}\./.test(next)) {
    next = next.replace(/(Data:\s*\d{4}-\d{2}-\d{2}\.)/, `$1 Atualizada: ${update.updatedDate}.`);
  }
  if (update.versions) {
    next = next.replace(
      /Versões da tabela e dos modelos:\s*.*?\.\s*$/,
      `Versões da tabela e dos modelos: ${update.versions.join(", ")}.`,
    );
  }
  return next;
}

export function weaponCardStats(weapon: WeaponResult, opponent: WeaponSearchInput["opponent"], book?: CountsBook | null) {
  const after = new Chess(weapon.fen).move(weapon.move).after;
  const games = opponent.history.get(bookKey(after))?.games ?? 0;
  const position = book?.positionFor(bookKey(weapon.fen));
  const share = position?.total
    ? (position.moves.find(move => move.uci === weapon.move)?.games ?? 0) / position.total
    : null;
  return { games, share };
}

function weaponComment(weapon: WeaponResult, opponent: WeaponSearchInput["opponent"], book?: CountsBook | null) {
  const { games, share } = weaponCardStats(weapon, opponent, book);
  const gain = Math.round(100 * weapon.gain);
  const integer = (value: number) => formatInteger("pt-br", value);
  const cardPercent = (value: number | null) => value === null ? "—" : `${formatDecimal1("pt-br", 100 * value)}%`;
  return [
    `Partidas: ${integer(games)}. Frequência no livro: ${share === null ? "—" : `${integer(share * 100)}%`}.`,
    `${WEAPON_COMMENT_MARKER} ${cardPercent(weapon.soundScore)} vs. ${cardPercent(weapon.mainSoundScore)}.`,
    `Lances únicos difíceis: ${weapon.hardOnlyMoves}. Chance de achar todos: ${integer(100 * weapon.findAllChance)}%.`,
    `Chance calibrada de erro na linha: ${percent(weapon.opponentErrorChance)}.`,
    `Ganho esperado: ${gain > 0 ? "+" : ""}${gain} p.p. Lances para aprender: ${weapon.newMoves}.`,
  ].join(" ");
}

function annotate(node: TreeNode, text: string) {
  node.comment = [node.comment, text].filter(Boolean).join(" ");
}

type Ending = { eval: number; expected: number };
type Branch = {
  node: TreeNode;
  ply: number;
  fens: readonly string[];
  probability: number;
  ending?: Ending;
  opponentBest?: number;
  answerReply?: boolean;
};

export async function buildPreparationBoard(input: PreparationInput, options: Pick<WeaponSearchOptions, "evaluate" | "countsBook"> & {
  versions: readonly string[];
  signal: AbortSignal;
  onProgress?: (nodes: number) => void;
  lookupModelGames?: typeof findModelGames;
}): Promise<GameTree> {
  const { search, weapons } = input;
  const { signal, countsBook } = options;
  signal.throwIfAborted();
  const line = search.lines.find(line => line.opening === weapons[0]?.opening);
  if (!line) throw new Error("Preparação sem linha de abertura");
  const goal = search.goal ?? "balanced";
  const side = search.userColor === "white" ? "w" : "b";
  const start = new Chess(line.startFen);
  const tree = createEmptyTree(start.fen());
  tree.startComment = [
    `Jogador: ${input.player}. Fontes: ${input.sources.join(", ") || "—"}. Partidas: ${input.gameCount}. Data: ${input.date}.`,
    `Objetivo: ${GOAL_NAMES[goal]} (peso do empate: ${percent(DRAW_WEIGHTS[goal])}).`,
    `Margem de solidez (ΔE): ${percent(search.soundMargin ?? 0.03)}. Limite de estudo: ${search.maxNewMoves ?? "sem limite"}.`,
    `Evitar a abertura: ${search.avoidOpening ? "sim" : "não"}. Lance único e erro: ΔE ≥ 0,10. Erro grave: ΔE ≥ 0,20.`,
    `Versões da tabela e dos modelos: ${options.versions.join(", ")}.`,
  ].join(" ");

  let nodes = 0;
  function append(parent: GameTree | TreeNode, board: Chess, move: string) {
    const played = board.move(move);
    board.undo();
    const node: TreeNode = {
      id: `prep-${++nodes}`, san: played.san, uci: played.lan, fen: played.after,
      from: played.from, to: played.to, children: [],
    };
    parent.children.push(node);
    return node;
  }

  function toUser(wdl: Wdl, userTurn: boolean): Wdl {
    return userTurn ? wdl : [wdl[2], wdl[1], wdl[0]];
  }

  function endingFrom(wdl: Wdl, userTurn: boolean, leaf = wdl): Ending {
    return { eval: expectedScore(toUser(wdl, userTurn)), expected: expectedScore(toUser(leaf, userTurn), goal) };
  }

  function markMistake(node: TreeNode, regret: number) {
    // WDL and the draw weights resolve to 1/20,000 E.
    const delta = Math.round(regret * 20_000) / 20_000;
    if (delta >= BLUNDER_THRESHOLD) node.nags = [4];
    else if (delta >= ERROR_REGRET_THRESHOLD) node.nags = [2];
  }

  async function read(fens: readonly string[], leaf: boolean) {
    signal.throwIfAborted();
    const position: WeaponPosition = { fen: fens[fens.length - 1], fens: fens.slice(-8), leaf, stage: "deep", signal };
    const row = await options.evaluate(position);
    signal.throwIfAborted();
    return row;
  }

  function policyFor(fen: string, row: NonNullable<Awaited<ReturnType<typeof read>>>) {
    const policy = opponentPolicy(fen, search.opponent, { size: 1, positionFor: () => row }, countsBook);
    return typeof policy === "string" ? new Map<string, number>() : policy;
  }

  function annotateProbability(node: TreeNode, probability: number) {
    node.probability = probability;
    annotate(node, `Probabilidade: ${percent(probability)}.`);
  }

  // Install every chosen weapon before spending the continuation budget.
  const queue: Branch[] = [];
  const lookupModelGames = options.lookupModelGames ?? findModelGames;
  const modelGameLookups: Promise<void>[] = [];
  const trunk: { node: TreeNode; fens: readonly string[] }[] = [];
  const fens = [start.fen()];
  options.onProgress?.(nodes);
  let parent: GameTree | TreeNode = tree;
  const lastPoint = Math.max(...weapons.map(weapon => weapon.ply));
  const horizon = searchHorizon(line.searchAtEnd ? line.moves.length : undefined);
  if (lastPoint > Math.min(horizon, line.moves.length + 1) || lastPoint < 1) throw new Error("Desvio fora da abertura");
  for (let ply = 1; ply <= lastPoint; ply += 1) {
    for (const weapon of weapons.filter(weapon => weapon.ply === ply)) {
      if (fenKey(weapon.fen) !== fenKey(start.fen()) || start.turn() !== side) {
        throw new Error("A surpresa não corresponde à linha de abertura");
      }
      const node = append(parent, start, weapon.move);
      node.comment = weaponComment(weapon, search.opponent, countsBook);
      modelGameLookups.push(lookupModelGames(node.fen, search.userColor, signal).then(
        games => { node.modelGames = games; },
        () => { node.modelGames = []; },
      ));
      queue.push({ node, ply, fens: [...fens, node.fen], probability: 1,
        ending: { eval: weapon.soundScore, expected: weapon.expectedScore } });
    }
    if (ply < lastPoint) {
      const node = append(parent, start, line.moves[ply - 1]);
      if (ply < weapons[0].ply && parent.children.length > 1) {
        parent.children.unshift(parent.children.pop()!);
      }
      if (start.turn() !== side) trunk.push({ node, fens: [...fens] });
      start.move(node.uci);
      fens.push(node.fen);
      parent = node;
    }
  }

  options.onProgress?.(nodes);
  for (const { node, fens } of trunk) {
    const row = await read(fens, false);
    if (row) annotateProbability(node, policyFor(fens[fens.length - 1], row).get(node.uci) ?? 0);
    else annotate(node, "Probabilidade indisponível.");
  }

  function close(branch: Branch, ending = branch.ending) {
    annotate(branch.node, `Avaliação (E): ${scoreText(ending?.eval ?? null)}. Pontuação esperada: ${scoreText(ending?.expected ?? null)}.`);
  }

  // Breadth-first expansion gives each weapon and likely reply a plan before
  // spending the remaining budget on deeper continuations.
  let reservedAnswers = 0;
  for (const branch of queue) {
    if (branch.answerReply && branch.ply < horizon) reservedAnswers -= 1;
    const { node, ply, fens, probability } = branch;
    signal.throwIfAborted();
    options.onProgress?.(nodes);
    const board = new Chess(node.fen);
    const userTurn = board.turn() === side;
    if (board.isGameOver() || fens.filter(fen => fenKey(fen) === fenKey(node.fen)).length >= 3) {
      close(branch, endingFrom(board.isCheckmate() ? [0, 0, 1000] : [0, 1000, 0], userTurn));
      continue;
    }
    const unlikely = probability < MIN_LINE_PROBABILITY && !branch.answerReply;
    const leaf = ply >= horizon || unlikely;
    const atBudget = nodes + reservedAnswers >= PREPARATION_NODE_BUDGET;
    const row = atBudget ? null : await read(fens, leaf);
    const best = row?.stockfish[0];
    const ending = best ? endingFrom(best.wdl, userTurn, row?.leafWdl) : branch.ending;
    if (best && branch.opponentBest !== undefined) {
      markMistake(node, branch.opponentBest - (1 - expectedScore(best.wdl, goal)));
    }
    if (!row || !best || leaf) {
      if (atBudget) annotate(node, "Limite de nós da preparação atingido.");
      else if (!best) annotate(node, "Análise indisponível nesta posição.");
      close(branch, ending);
      continue;
    }
    if (userTurn) {
      const next = append(node, board, best.uci);
      queue.push({ node: next, ply: ply + 1, fens: [...fens, next.fen], probability,
        ending: endingFrom(best.wdl, true) });
      continue;
    }

    const policy = policyFor(node.fen, row);
    const moverGoal = 1 - DRAW_WEIGHTS[goal];
    const model = difficulty(row.stockfish, policy, moverGoal);
    const scores = new Map(row.stockfish.map(move => [move.uci, expectedScore(move.wdl, moverGoal)]));
    const defence = row.stockfish.reduce((top, move) => scores.get(move.uci)! > scores.get(top.uci)! ? move : top);
    const bestScore = scores.get(defence.uci)!;
    const ordered = [...policy].sort((a, b) => b[1] - a[1]);
    const chosen = new Set([defence.uci]);
    let mass = 0;
    for (const [uci, chance] of ordered) {
      chosen.add(uci);
      mass += chance;
      if (mass >= REPLY_COVERAGE - 1e-9) break;
    }

    // Reserve room for one answer per opponent reply whenever space permits.
    const slots = Math.floor((PREPARATION_NODE_BUDGET - nodes - reservedAnswers) / 2);
    if (!slots) {
      close(branch, ending);
      continue;
    }
    let replies = ordered.filter(([uci]) => chosen.has(uci)).slice(0, slots);
    if (!replies.some(([uci]) => uci === defence.uci)) {
      replies = [...replies.slice(0, -1), [defence.uci, policy.get(defence.uci) ?? 0]];
    }
    if (typeof model !== "string") annotate(node, `Chance calibrada de erro nesta posição: ${percent(model.errorChance)}.`);
    for (const [uci, chance] of replies) {
      const next = append(node, board, uci);
      if (ply + 1 < horizon) reservedAnswers += 1;
      annotateProbability(next, chance);
      const score = scores.get(uci);
      if (uci === defence.uci) {
        next.nags = [1];
        annotate(next, "Melhor defesa dele.");
        if (typeof model !== "string" && model.onlyMoveGap >= ERROR_REGRET_THRESHOLD) {
          next.nags.push(7);
          annotate(next, `Ele precisa achar ${next.san}.`);
        }
      } else if (score !== undefined) {
        markMistake(next, bestScore - score);
      }
      const move = row.stockfish.find(move => move.uci === uci);
      queue.push({ node: next, ply: ply + 1, fens: [...fens, next.fen], probability: probability * chance,
        ending: move ? endingFrom(move.wdl, false) : undefined,
        answerReply: true, opponentBest: score === undefined ? bestScore : undefined });
    }
  }
  options.onProgress?.(nodes);
  await Promise.all(modelGameLookups);
  signal.throwIfAborted();
  return tree;
}
