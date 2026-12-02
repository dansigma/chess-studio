"""Maia3-23M ONNX encoder and inference engine (CUDA with CPU fallback)."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import threading
from typing import Sequence

import chess
import numpy as np
import onnxruntime as ort

from .config import file_sha256

HISTORY = 8
WIDTH = HISTORY * 12 + 1  # 97


def board_channels(board: chess.Board) -> np.ndarray:
    """Encode a single board into (64, 12) uint8 piece-plane channels from STM POV."""
    channels = np.zeros((64, 12), dtype=np.uint8)
    mirror = 0 if board.turn == chess.WHITE else 56
    for square, piece in board.piece_map().items():
        channel = piece.piece_type - 1 + (0 if piece.color == board.turn else 6)
        channels[square ^ mirror, channel] = 1
    return channels


def encode_history(history: Sequence[np.ndarray]) -> np.ndarray:
    """Encode up to 8 plies of board channels into (64, 97) uint8 tokens."""
    tokens = np.zeros((64, WIDTH), dtype=np.uint8)
    tail = list(history[-HISTORY:])
    padded = [tail[0]] * (HISTORY - len(tail)) + tail
    tokens[:, : HISTORY * 12] = np.concatenate(padded, axis=1)
    return tokens


def move_index(move: chess.Move, turn: bool) -> int:
    """Map a chess.Move to Maia3's 4352-move policy vocabulary index."""
    if move.promotion:
        source = chess.square_file(move.from_square)
        target = chess.square_file(move.to_square)
        promotion = (chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT).index(move.promotion)
        return 4096 + (source * 8 + target) * 4 + promotion
    mirror = 0 if turn == chess.WHITE else 56
    return (move.from_square ^ mirror) * 64 + (move.to_square ^ mirror)


def _softmax(x: np.ndarray) -> np.ndarray:
    shifted = x.astype(np.float64) - np.max(x)
    exps = np.exp(shifted)
    return exps / np.sum(exps)


@dataclass(frozen=True)
class MaiaRawOutput:
    raw_moves: list[tuple[str, float]]  # sorted descending by prob, sums to 1.0
    raw_chances: dict[str, float] | None  # {"white", "draw", "black"}


class MaiaEngine:
    """Thread-safe wrapper around Maia3-23M ONNX Runtime session."""

    def __init__(self, model_path: Path, device: str = "auto") -> None:
        self.model_path = Path(model_path)
        self.model_sha256 = file_sha256(self.model_path)

        # Help onnxruntime-gpu locate pip-installed CUDA/cuDNN libraries if available.
        if hasattr(ort, "preload_dlls"):
            try:
                ort.preload_dlls()
            except Exception:
                pass

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1

        if device == "cpu":
            providers = ["CPUExecutionProvider"]
        elif device == "cuda":
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
        else:
            providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]

        self.session = ort.InferenceSession(str(self.model_path), opts, providers=providers)
        active = self.session.get_providers()
        self.provider = active[0] if active else "CPUExecutionProvider"
        self._lock = threading.Lock()

    def predict(
        self,
        fen: str,
        history_fens: Sequence[str] | None,
        elo: int,
        oppo_elo: int | None = None,
        temperature: float = 1.0,
    ) -> MaiaRawOutput:
        board = chess.Board(fen)
        legal = sorted(board.legal_moves, key=lambda m: m.uci())
        if not legal:
            return MaiaRawOutput(raw_moves=[], raw_chances=None)

        fens = list(history_fens) if history_fens else [fen]
        if chess.Board(fens[-1]).board_fen() != board.board_fen():
            fens.append(fen)
        boards = [chess.Board(f) for f in fens[-HISTORY:]]
        tokens = encode_history([board_channels(b) for b in boards]).astype(np.float32)

        self_elo = int(max(0, min(5000, round(elo))))
        other_elo = int(max(0, min(5000, round(oppo_elo if oppo_elo is not None else elo))))

        with self._lock:
            move_logits, value_logits = self.session.run(
                ["move_logits", "value_logits"],
                {
                    "tokens": tokens[None, :, :],
                    "self_elo": np.array([self_elo], dtype=np.int64),
                    "oppo_elo": np.array([other_elo], dtype=np.int64),
                },
            )

        indices = [move_index(m, board.turn) for m in legal]
        temp = float(temperature) if temperature > 0 else 1.0
        scaled_logits = move_logits[0, indices].astype(np.float64) / temp
        probs = _softmax(scaled_logits)
        raw_moves = sorted(
            ((m.uci(), float(p)) for m, p in zip(legal, probs)),
            key=lambda x: (-x[1], x[0]),
        )

        # ONNX value_logits are [loss, draw, win] from side-to-move POV.
        val_wdl = _softmax(value_logits[0].astype(np.float64))
        loss, draw, win = float(val_wdl[0]), float(val_wdl[1]), float(val_wdl[2])
        raw_chances = (
            {"white": win, "draw": draw, "black": loss}
            if board.turn == chess.WHITE
            else {"white": loss, "draw": draw, "black": win}
        )
        return MaiaRawOutput(raw_moves=raw_moves, raw_chances=raw_chances)
