import gzip
import json
from pathlib import Path
import struct
import tempfile
import unittest

import chess
import numpy as np

from book import Position, book_key, merge_path_graph, read_book, select_paths
from precompute import Maia, atomic_output, json_line, log_softmax, maia_record, replay


def key_after(path):
    board = chess.Board()
    for move in path.split():
        board.push_uci(move)
    return book_key(board)


def position(*moves):
    return Position(sum(games for _, games in moves),
                    tuple((chess.Move.from_uci(uci), games) for uci, games in moves))


class PathsTest(unittest.TestCase):
    def test_counts_and_theory_decoder(self):
        # Root key zero and e2e4 (from square 12, to square 28).
        code = struct.pack("<H", 12 | (28 << 6))
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "book.gz"
            for magic, body in ((b"XDOC", b"\0\x14\x01" + code + b"\x0a"),
                               (b"XDOB", b"\0\x01" + code)):
                path.write_bytes(gzip.compress(struct.pack("<4sBB2xII", magic, 1, 40, 1, 1) + body))
                ply, entries = read_book(path, theory=magic == b"XDOB")
                self.assertEqual(ply, 40)
                self.assertEqual(entries[0].moves, position(("e2e4", 10 if magic == b"XDOC" else 0)).moves)

    def test_transposition_prefers_the_most_games_then_uci(self):
        lines = ("g1f3 d7d5 g2g3", "g2g3 d7d5 g1f3")
        target = key_after(lines[0])
        self.assertEqual(target, key_after(lines[1]))
        root = key_after("")
        self.assertEqual(root, 0xE7550032F70614FC)
        counts = {root: position(("g1f3", 100), ("g2g3", 50)), target: position(("c7c5", 30))}
        for line, weight in zip(lines, (10, 25)):
            first, second, third = line.split()
            counts[key_after(first)] = position((second, 40))
            counts[key_after(f"{first} {second}")] = position((third, weight))
        self.assertEqual(select_paths(counts, 3)[target], tuple(lines[1].split()))
        counts[key_after("g1f3 d7d5")] = position(("g2g3", 25))
        self.assertEqual(select_paths(dict(reversed(list(counts.items()))), 3)[target], tuple(lines[0].split()))
        self.assertNotIn(target, select_paths(counts, 2))

    def test_theory_can_bridge_missing_edges(self):
        root, first, target = map(key_after, ("", "e2e4", "e2e4 e7e5"))
        counts = {root: position(("d2d4", 5)), target: position(("g1f3", 5))}
        theory = {root: position(("e2e4", 0)), first: position(("e7e5", 0))}
        self.assertNotIn(target, select_paths(counts, 2))
        paths = select_paths(merge_path_graph(counts, theory), 2)
        self.assertEqual(paths[target], ("e2e4", "e7e5"))
        self.assertEqual(set(paths) & counts.keys(), {root, target})

    def test_replay_keeps_last_eight_boards_and_move_stack(self):
        board, history = replay("g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8".split())
        self.assertEqual(len(history), 8)
        self.assertEqual(len(board.move_stack), 8)
        self.assertFalse(np.array_equal(history[0], history[-1]))


class RecordsTest(unittest.TestCase):
    def test_maia_batches_keep_self_and_opponent_elos_in_order(self):
        class Session:
            def run(self, outputs, inputs):
                self.inputs = inputs
                return np.zeros((2, 4352)), np.zeros((2, 3))

        model = Maia({})
        session = Session()
        model.sessions["ft"] = session
        board, history = replay(["e2e4"])
        moves, predictions = model.predict(board, history, {
            "ft": {"equal": (2340, 2340), "paired": (2340, 2190)},
        })
        self.assertEqual(session.inputs["self_elo"].tolist(), [2340, 2340])
        self.assertEqual(session.inputs["oppo_elo"].tolist(), [2340, 2190])
        np.testing.assert_array_equal(session.inputs["tokens"][0], session.inputs["tokens"][1])
        self.assertEqual(list(predictions), ["equal", "paired"])
        self.assertEqual(len(predictions["paired"][0]), len(moves))

    def test_policy_cutoff_and_value_orientation(self):
        value = np.log([0.1, 0.2, 0.7])
        record = maia_record(["e2e4", "d2d4", "c2c4"], np.log([0.8, 0.16, 0.04]), value)
        self.assertEqual(record, {"policy": [["e2e4", 0.8], ["d2d4", 0.16]],
                                  "coverage": 0.96, "wdl": [0.7, 0.2, 0.1]})
        uniform = log_softmax(np.zeros(20))
        capped = maia_record([str(i).zfill(2) for i in range(20)], uniform, value)
        self.assertEqual(len(capped["policy"]), 12)
        self.assertEqual(capped["coverage"], 0.6)
        self.assertEqual(capped["policy"][0], ["00", 0.05])

    def test_json_and_gzip_are_stable(self):
        header = json_line({"records": 1, "format": "opening-prep-v1"})
        self.assertEqual(json.loads(header)["records"], 1)
        self.assertEqual(header, b'{"format":"opening-prep-v1","records":1}\n')
        with tempfile.TemporaryDirectory() as temp:
            paths = [Path(temp) / name for name in ("a.gz", "b.gz")]
            for path in paths:
                with atomic_output(path, compressed=True) as output:
                    output.write(header)
            self.assertEqual(paths[0].read_bytes(), paths[1].read_bytes())
            self.assertEqual(gzip.decompress(paths[0].read_bytes()), header)
