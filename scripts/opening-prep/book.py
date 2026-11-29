"""Read XDOC v1 and reconstruct paths through the retained book moves."""

import gzip
import struct
from dataclasses import dataclass
from pathlib import Path

import chess


@dataclass(frozen=True)
class Position:
    total: int
    moves: tuple[tuple[chess.Move, int], ...]


def read_book(path: Path, *, theory: bool = False) -> tuple[int, dict[int, Position]]:
    data = gzip.decompress(path.read_bytes())
    magic = b"XDOB" if theory else b"XDOC"
    if len(data) < 16 or data[:5] != magic + b"\x01":
        raise ValueError(f"Expected a {magic.decode()} v1 book")
    max_ply = data[5]
    key_count, move_count = struct.unpack_from("<II", data, 8)
    offset = 16

    def varint(maximum: int) -> int:
        nonlocal offset
        value = 0
        for shift in range(0, 64, 7):
            byte = data[offset]
            offset += 1
            value |= (byte & 127) << shift
            if value > maximum:
                break
            if byte < 128:
                return value
        raise ValueError("Invalid XDOC varint")

    positions = {}
    key = 0
    moves_read = 0
    for _ in range(key_count):
        key += varint((1 << 64) - 1 - key)
        total = 0 if theory else varint((1 << 53) - 1)
        count = data[offset]
        offset += 1
        if key in positions or not count:
            raise ValueError("Duplicate or empty XDOC position")
        moves = []
        last_code = -1
        remaining = total
        for _ in range(count):
            code, = struct.unpack_from("<H", data, offset)
            offset += 2
            games = 0 if theory else varint(remaining)
            if not last_code < code <= 0x4FFF or (not theory and not games):
                raise ValueError("Invalid XDOC move")
            promotion = (None, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN)[code >> 12]
            moves.append((chess.Move(code & 63, (code >> 6) & 63, promotion), games))
            remaining -= games
            last_code = code
        positions[key] = Position(total, tuple(moves))
        moves_read += count
    if offset != len(data) or moves_read != move_count:
        raise ValueError("XDOC length mismatch")
    return max_ply, positions


def book_key(board: chess.Board) -> int:
    # chess.js writes an en passant square only when the capture is legal.
    core = " ".join(board.fen(en_passant="legal").split()[:4])
    value = 0xCBF29CE484222325
    for byte in core.encode("ascii"):
        value = ((value ^ byte) * 0x100000001B3) & ((1 << 64) - 1)
    return value


def select_paths(positions: dict[int, Position], max_ply: int) -> dict[int, tuple[str, ...]]:
    root = book_key(chess.Board())
    if root not in positions:
        raise ValueError("Counts book lacks the start position")
    frontier = {root: chess.Board()}
    paths = {root: ()}
    for _ in range(max_ply):
        candidates = {}
        for key, board in frontier.items():
            path = paths[key]
            for move, games in positions[key].moves:
                if not board.is_legal(move):
                    raise ValueError(f"Illegal book move {move.uci()} after {path}")
                board.push(move)
                child = book_key(board)
                if child in positions and child not in paths:
                    # Edge counts measure games that played this move from this parent.
                    candidate = (-games, path + (move.uci(),))
                    if child not in candidates or candidate < candidates[child][0]:
                        candidates[child] = (candidate, board.copy(stack=False))
                board.pop()
        frontier = {key: board for key, (_, board) in candidates.items()}
        if not frontier:
            break
        paths.update({key: path for key, ((_, path), _) in candidates.items()})
    return paths


def merge_path_graph(counts: dict[int, Position], theory: dict[int, Position]) -> dict[int, Position]:
    graph = dict(counts)
    for key, theory_pos in theory.items():
        if key not in counts:
            graph[key] = theory_pos
            continue
        pos = counts[key]
        counted = {move for move, _ in pos.moves}
        extra = tuple(pair for pair in theory_pos.moves if pair[0] not in counted)
        if extra:
            graph[key] = Position(pos.total, pos.moves + extra)
    return graph
