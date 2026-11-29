# Offline opponent-prep precompute

Run from the repository root with Python 3.11+ and native Stockfish 19. Set up a temporary virtual environment.

```sh
python3 -m venv /tmp/opening-prep-venv
/tmp/opening-prep-venv/bin/pip install 'onnxruntime==1.32.0' 'python-chess==1.999' 'numpy==2.4.6'
```

Use the deployed [counts book](https://xadrez.digital/book/opening-book-counts-lumbra-v5.bin.gz) (`450473959315db8beb367e7913b874c599b8b313e6ca710a77741480675659a2`, SHA-256 of the gzip bytes). The counts file has 73,900 keys. The separate [theory book](https://xadrez.digital/book/opening-book-v4.bin.gz) has 103,009 keys. See [opening-book.md](../../docs/opening-book.md#counts-file-lumbra-only) for the provenance of both releases.

The deployed [base Maia](https://xadrez.digital/engine/maia/maia3-23m-int8-v1.onnx) matches the local per-channel INT8 file (SHA-256 `d6d72a5891296af0ecad0fc2333bd0fbe41ef00910833fdab116b8c5e7859d22`). The deployed [fine-tuned Maia](https://xadrez.digital/engine/maia/maia3-23m-ft-int8-v1.onnx) matches the local per-tensor INT8 file (SHA-256 `44f4352f2f06596c2dc86ea5c5173f67e37e70d58fc4323721a74fa0382a2dc9`).

```sh
/tmp/opening-prep-venv/bin/python scripts/opening-prep/precompute.py \
  --book /path/to/opening-book-counts-lumbra-v5.bin.gz \
  --theory-book /path/to/opening-book-v4.bin.gz \
  --base-model "$HOME/data/maia/23m/maia3-23m-int8-per-channel.onnx" \
  --ft-model "$HOME/data/maia/23m-ft/best/maia3-23m-int8-per-tensor.onnx" \
  --stockfish "$HOME/data/stockfish/stockfish-19" \
  --output /path/to/opening-prep.jsonl.gz --workers 8 --depth 20 --allow-unreachable
```

Run with `--limit N` and a separate output path for a sample evenly spaced by sorted key. For a standalone history comparison, pass the same book and model arguments with `--history-check N` and omit the Stockfish, output, and limit arguments. The check compares full legal-move distributions before truncation and reports top-1 agreement and mean KL(path ‖ FEN) in nats, across all comparisons and by Elo band.

The path selector visits counts keys breadth-first. Among parents reaching a new key at the same ply, it chooses the incoming edge with the highest recorded game count and breaks ties lexicographically by the full UCI path. If supplied, the theory book extends the traversal graph with its retained moves. The selector gives edges without counts a weight of zero and borrows these graph paths only for counts keys the counts-only pass could not reach. Maia uses the last eight boards, including the current board, with the browser's left padding and per-board side-to-move orientation. A full run fails on unreachable counts keys by default. Use `--allow-unreachable` to explicitly generate a partial table with those omissions disclosed in the header.

The script checkpoints every 32 positions by default. Re-run the same command at the same git commit to reuse completed chunks. Chunk files live in the sibling `<output>.chunks/` directory and are named by a hash of the header and chunk size. You can change the worker count when resuming. Keep the checkout clean so the recorded commit identifies the code, and keep the runtime and machine the same when verifying byte-for-byte output. Stockfish runs with one thread and a fresh game per position to clear the search hash. Output ordering and gzip metadata are fixed.

## Format

The file is a single gzip stream containing UTF-8 JSON Lines. Its first line is a metadata object with `format: "opening-prep-v1"`, the counts filename, manifest version, compressed counts SHA-256, maximum ply, input key count, unreachable count, optional theory SHA-256 and recovered path count, output record count, engine and model identities, Elo bands, runtime versions, and script git commit.

Each remaining line has these fields.

| Field | Meaning |
| --- | --- |
| `key` | Unsigned `bookKey` encoded as 16 lowercase hexadecimal digits, no `0x` prefix. Sort order is ascending. In TS use `bookKey(fen).toString(16).padStart(16, "0")`. |
| `stockfish` | MultiPV order, up to five objects of shape `{uci, score, wdl}`. Score is either `{"cp": n}` (centipawns) or `{"mate": n}` (signed moves to mate), from the side to move. WDL is `[win, draw, loss]` in per mille. Expected score is `(win + draw / 2) / 1000`. |
| `maia` | Object keyed by decimal Elo string. Each band has `policy` (descending `[uci, probability]` pairs), `coverage` (retained probability mass), and `wdl` (side-to-move win, draw, loss probabilities). |

Maia uses equal raw Elo inputs for both sides. Policy probabilities come from a softmax over legal moves. The retained list stops at 95% cumulative mass or 12 moves, whichever comes first. The stored probabilities retain their original mass and are rounded to eight decimal places.

Python can stream with `gzip.open(path, "rt")` and `json.loads` on each line. TS callers can gunzip and parse the same lines with `JSON.parse`.

```sh
/tmp/opening-prep-venv/bin/python -m unittest discover -s scripts/opening-prep -v
```
