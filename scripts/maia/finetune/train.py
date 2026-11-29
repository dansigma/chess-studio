"""Fine-tune Maia-3 on sharded classical OTB positions."""

from __future__ import annotations

import argparse
from contextlib import nullcontext
from dataclasses import dataclass
import json
import math
from pathlib import Path
import random
import sys
from time import monotonic
from typing import TYPE_CHECKING

import numpy as np
import torch
import torch.nn.functional as F
from torch.utils.data import DataLoader, Dataset, Sampler

if TYPE_CHECKING:
    from maia3.models import MAIA3Model

THIS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(THIS_DIR))
from encoding import HISTORY, boards_to_tokens_torch  # noqa: E402

MOVE_VOCAB_SIZE = 4352
SHARD_FORMAT_VERSION = 2
MODEL_NAMES = ("maia3-5m", "maia3-23m")


@dataclass
class ShardHandle:
    boards: np.ndarray
    stm: np.ndarray
    move_idx: np.ndarray
    result: np.ndarray
    self_elo: np.ndarray
    oppo_elo: np.ndarray
    game_id: np.ndarray
    ply: np.ndarray
    legal_idx: np.ndarray
    legal_offsets: np.ndarray
    length: int


def load_shards(split_dir: Path) -> list[ShardHandle]:
    shard_dirs = sorted(p for p in split_dir.iterdir() if p.is_dir() and p.name.startswith("shard_"))
    if not shard_dirs:
        raise FileNotFoundError(f"No shard_* directories found in {split_dir}")
    shards: list[ShardHandle] = []
    for sdir in shard_dirs:
        legal_idx_path = sdir / "legal_idx.npy"
        legal_offsets_path = sdir / "legal_offsets.npy"
        if not legal_idx_path.exists() or not legal_offsets_path.exists():
            raise FileNotFoundError(
                f"Shard {sdir} is missing legal_idx.npy/legal_offsets.npy "
                f"(shard format v{SHARD_FORMAT_VERSION} required; re-run prepare_data.py)"
            )
        boards = np.load(sdir / "boards.npy", mmap_mode="r")
        shards.append(
            ShardHandle(
                boards=boards,
                stm=np.load(sdir / "stm.npy", mmap_mode="r"),
                move_idx=np.load(sdir / "move_idx.npy", mmap_mode="r"),
                result=np.load(sdir / "result.npy", mmap_mode="r"),
                self_elo=np.load(sdir / "self_elo.npy", mmap_mode="r"),
                oppo_elo=np.load(sdir / "oppo_elo.npy", mmap_mode="r"),
                game_id=np.load(sdir / "game_id.npy", mmap_mode="r"),
                ply=np.load(sdir / "ply.npy", mmap_mode="r"),
                legal_idx=np.load(legal_idx_path, mmap_mode="r"),
                legal_offsets=np.load(legal_offsets_path, mmap_mode="r"),
                length=len(boards),
            )
        )
    return shards


class ShardedBoardBatchDataset(Dataset):
    """Fetch whole batches of (hist_boards, hist_stm, self_elo, oppo_elo, move_y, value_y).

    Using a batch-level __getitem__ avoids 2048x Python per-item call overhead and
    transfers compact uint8 (B, 8, 64) boards to GPU before expanding to (B, 64, 97).
    """

    def __init__(self, split_dir: Path):
        self.shards = load_shards(split_dir)
        self.total_positions = sum(s.length for s in self.shards)
        self._hist_offsets = np.arange(HISTORY, dtype=np.int64)[None, :]  # (1, 8)
        self._back = (HISTORY - 1) - self._hist_offsets  # [7, 6, ..., 0]

    def __len__(self) -> int:
        return self.total_positions

    def __getitem__(self, batch_spec: tuple[int, np.ndarray]):
        shard_idx, idx = batch_spec
        shard = self.shards[shard_idx]
        plies = shard.ply[idx].astype(np.int64)[:, None]
        hist_idx = idx[:, None] - np.minimum(plies, self._back)

        hist_boards = np.array(shard.boards[hist_idx], dtype=np.uint8, copy=True)
        hist_stm = np.array(shard.stm[hist_idx], dtype=np.uint8, copy=True)
        self_elo = np.array(shard.self_elo[idx], dtype=np.int64, copy=True)
        oppo_elo = np.array(shard.oppo_elo[idx], dtype=np.int64, copy=True)
        move_y = np.array(shard.move_idx[idx], dtype=np.int64, copy=True)
        value_y = np.array(shard.result[idx], dtype=np.int64, copy=True)

        starts = shard.legal_offsets[idx]
        ends = shard.legal_offsets[idx + 1]
        lengths = ends - starts
        lmax = int(lengths.max())
        if int(lengths.min()) <= 0:
            raise ValueError("Shard contains a position without legal moves")
        legal_moves = np.full((len(idx), lmax), -1, dtype=np.int64)
        legal_idx_arr = shard.legal_idx
        for row, (s, e) in enumerate(zip(starts.tolist(), ends.tolist())):
            legal_moves[row, : e - s] = legal_idx_arr[s:e]

        return (
            torch.from_numpy(hist_boards),
            torch.from_numpy(hist_stm),
            torch.from_numpy(self_elo),
            torch.from_numpy(oppo_elo),
            torch.from_numpy(move_y),
            torch.from_numpy(value_y),
            torch.from_numpy(legal_moves),
        )


class ShardBatchSampler(Sampler):
    """Yield (shard_idx, batch_indices) pairs, shuffling within and across shards."""

    def __init__(
        self,
        shards: list[ShardHandle],
        batch_size: int,
        shuffle: bool,
        seed: int,
        drop_last: bool,
        *,
        elo_floor: int = 0,
        early_ply_cutoff: int = 0,
        early_ply_keep: float = 1.0,
        max_plies_per_game: int = 0,
        upsample_elo: int = 0,
        upsample_factor: int = 1,
    ):
        self.shards = shards
        self.batch_size = batch_size
        self.shuffle = shuffle
        self.seed = seed
        self.drop_last = drop_last
        self.elo_floor = elo_floor
        self.early_ply_cutoff = early_ply_cutoff
        self.early_ply_keep = early_ply_keep
        self.max_plies_per_game = max_plies_per_game
        self.upsample_elo = upsample_elo
        self.upsample_factor = upsample_factor
        self.epoch = 0
        self.skip_batches = 0
        self._batches: list[tuple[int, np.ndarray]] | None = None

    def set_epoch(self, epoch: int, skip_batches: int = 0):
        if epoch != self.epoch:
            self._batches = None
        self.epoch = epoch
        self.skip_batches = skip_batches

    def _select_positions(self, shard: ShardHandle, rng: np.random.Generator) -> np.ndarray:
        indices = np.arange(shard.length)
        if self.elo_floor:
            indices = indices[shard.self_elo >= self.elo_floor]
        if self.early_ply_cutoff and self.early_ply_keep < 1:
            early = shard.ply[indices] < self.early_ply_cutoff
            keep = ~early
            keep[early] = rng.random(early.sum()) < self.early_ply_keep
            indices = indices[keep]
        if self.max_plies_per_game and indices.size:
            # prepare_data writes whole games to one shard. Shuffle before the
            # stable grouping so each game's first K rows are a random sample.
            indices = rng.permutation(indices)
            games = shard.game_id[indices]
            grouped = np.argsort(games, kind="stable")
            games = games[grouped]
            ranks = np.arange(indices.size)
            starts = np.r_[True, games[1:] != games[:-1]]
            within_game = ranks - np.maximum.accumulate(np.where(starts, ranks, 0))
            indices = indices[grouped[within_game < self.max_plies_per_game]]
        if self.upsample_elo and self.upsample_factor > 1:
            repeats = np.where(shard.self_elo[indices] >= self.upsample_elo, self.upsample_factor, 1)
            indices = np.repeat(indices, repeats)
        return rng.permutation(indices) if self.shuffle else indices

    def _epoch_batches(self) -> list[tuple[int, np.ndarray]]:
        if self._batches is None:
            rng = np.random.default_rng(self.seed + self.epoch)
            batches = []
            for shard_idx, shard in enumerate(self.shards):
                order = self._select_positions(shard, rng)
                n = len(order)
                if self.drop_last and n >= self.batch_size:
                    n -= n % self.batch_size
                for start in range(0, n, self.batch_size):
                    batches.append((shard_idx, order[start : min(start + self.batch_size, n)]))
            if self.shuffle:
                random.Random(self.seed + self.epoch).shuffle(batches)
            self._batches = batches
        return self._batches

    @property
    def positions_per_epoch(self) -> int:
        return sum(len(indices) for _, indices in self._epoch_batches())

    def __iter__(self):
        batches = self._epoch_batches()
        for index in range(self.skip_batches, len(batches)):
            yield batches[index]

    def __len__(self) -> int:
        return max(0, len(self._epoch_batches()) - self.skip_batches)


def build_lr_lambda(warmup_steps: int, max_steps: int, min_lr_ratio: float):
    def lr_lambda(step: int) -> float:
        if warmup_steps > 0 and step < warmup_steps:
            return float(step + 1) / float(warmup_steps)
        progress = min(1.0, max(0.0, (step - warmup_steps) / max(1, max_steps - warmup_steps)))
        cosine = 0.5 * (1.0 + math.cos(math.pi * progress))
        return min_lr_ratio + (1.0 - min_lr_ratio) * cosine

    return lr_lambda


def load_model(checkpoint: Path | None, device: str, model_name: str | None) -> MAIA3Model:
    from maia3.model_registry import resolve_checkpoint_path, resolve_model_spec
    from maia3.models import MAIA3Model
    from maia3.uci import parse_args as parse_maia_args

    if checkpoint is None:
        checkpoint = resolve_checkpoint_path(resolve_model_spec(model_name or MODEL_NAMES[0]))
    state = torch.load(checkpoint, map_location="cpu", weights_only=True)
    if isinstance(state, dict) and "model_state_dict" in state:
        saved_model = state.get("args", {}).get("model")
        if saved_model and model_name and saved_model != model_name:
            raise ValueError(f"Checkpoint uses {saved_model}, requested {model_name}")
        model_name = model_name or saved_model
        state = state["model_state_dict"]
    cfg = parse_maia_args(["--model", model_name or MODEL_NAMES[0], "--device", device])
    model = MAIA3Model(cfg)
    model.load_state_dict({k.replace("smolgen", "gab"): v for k, v in state.items()})
    return model.to(device)


def autocast_for(device: str):
    if torch.device(device).type == "cuda":
        return torch.autocast("cuda", dtype=torch.bfloat16)
    return nullcontext()


def replace_opponent_elo(self_elo, oppo_elo, fraction: float, seed: int):
    if fraction == 0:
        return oppo_elo
    generator = torch.Generator(device=self_elo.device).manual_seed(seed)
    replace = torch.rand(self_elo.shape, device=self_elo.device, generator=generator) < fraction
    return torch.where(replace, self_elo, oppo_elo)


def masked_policy_kl(base_logits, tuned_logits, legal_mask):
    """Mean KL(base || tuned) over distributions on legal moves."""
    base_logp = F.log_softmax(base_logits.float().masked_fill(~legal_mask, -torch.inf), dim=-1)
    tuned_logp = F.log_softmax(tuned_logits.float().masked_fill(~legal_mask, -torch.inf), dim=-1)
    # Set invalid entries to zero before subtracting so -inf - -inf never occurs.
    delta = base_logp.masked_fill(~legal_mask, 0) - tuned_logp.masked_fill(~legal_mask, 0)
    return (base_logp.exp() * delta).sum(dim=-1).mean()


def prune_step_checkpoints(out_dir: Path, keep: int):
    if keep < 0:
        return
    checkpoints = [
        (int(path.stem[5:]), path)
        for path in out_dir.glob("step_*.pt")
        if path.stem[5:].isdigit()
    ]
    for step, path in sorted(checkpoints, reverse=True)[keep:]:
        if step != 10000:
            path.unlink()


def build_legal_mask(legal_moves: torch.Tensor, vocab_size: int = MOVE_VOCAB_SIZE) -> torch.Tensor:
    """Scatter (B, Lmax) padded (-1) legal move indices into a (B, vocab_size) bool mask."""
    mask = torch.zeros(
        (legal_moves.shape[0], vocab_size + 1),
        device=legal_moves.device,
        dtype=torch.bool,
    )
    safe_idx = torch.where(legal_moves >= 0, legal_moves, vocab_size)
    mask.scatter_(1, safe_idx, True)
    return mask[:, :vocab_size]


@torch.no_grad()
def evaluate(
    model: MAIA3Model,
    val_loader: DataLoader,
    lambda_value: float,
    max_batches: int,
    device: str,
) -> dict[str, float]:
    was_training = model.training
    model.eval()
    total_policy_ce = 0.0
    total_value_ce = 0.0
    total_top1 = 0
    total_top3 = 0
    total_n = 0

    for b_idx, batch in enumerate(val_loader):
        if max_batches > 0 and b_idx >= max_batches:
            break
        hist_boards, hist_stm, self_elo, oppo_elo, move_y, value_y, legal_moves = batch
        hist_boards = hist_boards.to(device, non_blocking=True)
        hist_stm = hist_stm.to(device, non_blocking=True)
        self_elo = self_elo.to(device, non_blocking=True)
        oppo_elo = oppo_elo.to(device, non_blocking=True)
        move_y = move_y.to(device, non_blocking=True)
        value_y = value_y.to(device, non_blocking=True)
        legal_moves = legal_moves.to(device, non_blocking=True)

        tokens = boards_to_tokens_torch(hist_boards, hist_stm)
        with autocast_for(device):
            logits_move, logits_value, _ = model(tokens, self_elo, oppo_elo)
        legal_mask = build_legal_mask(legal_moves, logits_move.shape[-1])
        if b_idx == 0:
            assert legal_mask.gather(1, move_y.unsqueeze(1)).all(), "Val label move outside legal mask"
        masked_move_logits = logits_move.float().masked_fill(~legal_mask, float("-inf"))
        p_ce = F.cross_entropy(masked_move_logits, move_y, reduction="sum").item()
        v_ce = F.cross_entropy(logits_value.float(), value_y, reduction="sum").item()
        top3_idx = masked_move_logits.topk(3, dim=-1).indices
        top1 = (top3_idx[:, 0] == move_y).sum().item()
        top3 = (top3_idx == move_y.unsqueeze(1)).any(dim=-1).sum().item()

        bsz = move_y.shape[0]
        total_policy_ce += p_ce
        total_value_ce += v_ce
        total_top1 += top1
        total_top3 += top3
        total_n += bsz

    model.train(was_training)
    if total_n == 0:
        raise RuntimeError("Validation loader yielded 0 positions")
    policy_ce = total_policy_ce / total_n
    value_ce = total_value_ce / total_n
    return {
        "val_policy_ce": policy_ce,
        "val_value_ce": value_ce,
        "val_loss": policy_ce + lambda_value * value_ce,
        "val_top1": total_top1 / total_n,
        "val_top3": total_top3 / total_n,
        "val_positions": total_n,
    }


def save_checkpoint(
    path: Path,
    model: MAIA3Model,
    optimizer: torch.optim.Optimizer,
    scheduler: torch.optim.lr_scheduler.LambdaLR,
    step: int,
    best_val_loss: float,
    no_improve: int,
    args_dict: dict,
    epoch: int,
    batches_consumed: int,
):
    torch.save(
        {
            "step": step,
            "epoch": epoch,
            "batches_consumed": batches_consumed,
            "best_val_loss": best_val_loss,
            "no_improve": no_improve,
            "model_state_dict": model.state_dict(),
            "optimizer_state_dict": optimizer.state_dict(),
            "scheduler_state_dict": scheduler.state_dict(),
            "args": args_dict,
        },
        path,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--out-dir", required=True, type=Path)
    parser.add_argument("--checkpoint", default=None, type=Path)
    parser.add_argument("--model", choices=MODEL_NAMES, default=MODEL_NAMES[0])
    parser.add_argument("--device", default="cuda")
    parser.add_argument("--select-metric", choices=("policy_ce", "loss"), default="policy_ce")
    parser.add_argument("--elo-floor", default=0, type=int)
    parser.add_argument("--early-ply-cutoff", default=0, type=int)
    parser.add_argument("--early-ply-keep", default=1.0, type=float)
    parser.add_argument("--max-plies-per-game", default=0, type=int)
    parser.add_argument("--upsample-elo", default=0, type=int)
    parser.add_argument("--upsample-factor", default=1, type=int)
    parser.add_argument("--same-elo-frac", default=0.0, type=float)
    parser.add_argument("--kl-base", default=0.0, type=float)
    parser.add_argument("--grad-accum", default=1, type=int)
    parser.add_argument("--compile", action="store_true")
    parser.add_argument("--bench-steps", default=0, type=int)
    parser.add_argument("--keep-step-checkpoints", default=-1, type=int)
    parser.add_argument("--resume", default=None, type=Path)
    parser.add_argument("--batch-size", default=2048, type=int)
    parser.add_argument("--lr", default=3e-5, type=float)
    parser.add_argument("--weight-decay", default=0.01, type=float)
    # Loss = legal-masked CE(policy) + lambda_value * CE(value).
    parser.add_argument("--lambda-value", default=1.0, type=float)
    parser.add_argument("--max-steps", default=50000, type=int)
    parser.add_argument("--warmup-steps", default=500, type=int)
    parser.add_argument("--min-lr-ratio", default=0.1, type=float)
    parser.add_argument("--grad-clip", default=1.0, type=float)
    parser.add_argument("--eval-every", default=500, type=int)
    parser.add_argument("--val-max-batches", default=250, type=int)
    parser.add_argument("--save-every", default=1000, type=int)
    parser.add_argument("--log-every", default=50, type=int)
    parser.add_argument("--patience", default=10, type=int)
    parser.add_argument("--num-workers", default=4, type=int)
    parser.add_argument("--seed", default=1523, type=int)
    # Optional Lichess mixing hook (not implemented in SIG-1523; no Lichess download here).
    parser.add_argument("--mix-lichess", default=None, type=Path, help="Optional Lichess shard dir (TODO)")
    parser.add_argument("--mix-lichess-ratio", default=0.0, type=float, help="Fraction of batch from Lichess (TODO)")
    args = parser.parse_args()

    if min(args.grad_accum, args.batch_size, args.upsample_factor) < 1:
        parser.error("--grad-accum, --batch-size and --upsample-factor must be positive")
    if not 0 <= args.early_ply_keep <= 1 or not 0 <= args.same_elo_frac <= 1:
        parser.error("--early-ply-keep and --same-elo-frac must be in [0, 1]")
    if min(args.elo_floor, args.early_ply_cutoff, args.max_plies_per_game,
           args.upsample_elo, args.kl_base, args.bench_steps) < 0 or args.keep_step_checkpoints < -1:
        parser.error("Sampler, KL and benchmark options must be nonnegative, with -1 allowed for checkpoint retention")
    if args.bench_steps and args.resume:
        parser.error("--bench-steps requires a fresh run")

    if args.mix_lichess is not None or args.mix_lichess_ratio > 0.0:
        raise NotImplementedError(
            "--mix-lichess is a reserved interface hook for mixing Lichess shards; "
            "no Lichess data is downloaded or mixed in SIG-1523."
        )

    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    random.seed(args.seed)

    if not args.bench_steps:
        args.out_dir.mkdir(parents=True, exist_ok=True)
    metrics_path = args.out_dir / "metrics.jsonl"

    train_ds = ShardedBoardBatchDataset(args.data_dir / "train")
    val_ds = ShardedBoardBatchDataset(args.data_dir / "val")
    print(
        f"Loaded shards: train={train_ds.total_positions:,} pos ({len(train_ds.shards)} shards) | "
        f"val={val_ds.total_positions:,} pos ({len(val_ds.shards)} shards)",
        flush=True,
    )

    train_sampler = ShardBatchSampler(
        train_ds.shards, args.batch_size, shuffle=True, seed=args.seed, drop_last=True,
        elo_floor=args.elo_floor, early_ply_cutoff=args.early_ply_cutoff,
        early_ply_keep=args.early_ply_keep, max_plies_per_game=args.max_plies_per_game,
        upsample_elo=args.upsample_elo, upsample_factor=args.upsample_factor,
    )
    val_sampler = ShardBatchSampler(
        val_ds.shards, args.batch_size, shuffle=False, seed=args.seed, drop_last=False,
        elo_floor=args.elo_floor,
    )

    print(
        f"Effective epoch 0 positions: train={train_sampler.positions_per_epoch:,} | "
        f"val={val_sampler.positions_per_epoch:,}", flush=True,
    )
    if not len(train_sampler):
        raise ValueError("Training sampler produced no batches in epoch 0")

    device = args.device
    is_cuda = torch.device(device).type == "cuda"
    loader_kwargs = {
        "batch_size": None,
        "num_workers": args.num_workers,
        "pin_memory": is_cuda,
    }
    if args.num_workers > 0:
        loader_kwargs["prefetch_factor"] = 4
        loader_kwargs["persistent_workers"] = True

    train_loader = DataLoader(train_ds, sampler=train_sampler, **loader_kwargs)
    val_loader = DataLoader(val_ds, sampler=val_sampler, **loader_kwargs)

    model = load_model(args.checkpoint, device, args.model)
    base_model = None
    if args.kl_base:
        base_model = load_model(args.checkpoint, device, args.model).eval().requires_grad_(False)
    forward_model = torch.compile(model) if args.compile else model
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=args.weight_decay)
    scheduler = torch.optim.lr_scheduler.LambdaLR(
        optimizer, build_lr_lambda(args.warmup_steps, args.max_steps, args.min_lr_ratio)
    )

    step = epoch = batches_consumed = 0
    best_val_loss = float("inf")
    no_improve = 0
    if args.resume is not None:
        ckpt = torch.load(args.resume, map_location="cpu", weights_only=True)
        if ckpt.get("args", {}).get("model", MODEL_NAMES[0]) != args.model:
            parser.error("--model must match the resumed checkpoint")
        model.load_state_dict(ckpt["model_state_dict"])
        optimizer.load_state_dict(ckpt["optimizer_state_dict"])
        scheduler.load_state_dict(ckpt["scheduler_state_dict"])
        step = int(ckpt["step"])
        if ckpt.get("args", {}).get("select_metric", "loss") == args.select_metric:
            best_val_loss = float(ckpt.get("best_val_loss", float("inf")))
            no_improve = int(ckpt.get("no_improve", 0))
        if "epoch" in ckpt:
            epoch, batches_consumed = ckpt["epoch"], ckpt["batches_consumed"]
        else:
            epoch, batches_consumed = divmod(step, len(train_sampler))
        del ckpt
        print(f"Resumed from {args.resume} at step {step} (best_val_loss={best_val_loss:.4f})", flush=True)

    args_dict = {k: str(v) if isinstance(v, Path) else v for k, v in vars(args).items()}
    if not args.bench_steps:
        (args.out_dir / "config.json").write_text(json.dumps(args_dict, indent=2), encoding="utf-8")

    model.train()
    target_steps = args.bench_steps or args.max_steps
    bench_start = args.bench_steps // 2
    bench_positions = 0
    pos_window = micro_window = pending = 0
    metric_sums = torch.zeros(4, device=device)

    def log_metric(record: dict):
        with metrics_path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record) + "\n")

    if step == 0 and not args.bench_steps:
        val_stats = evaluate(model, val_loader, args.lambda_value, args.val_max_batches, device)
        val_stats["step"] = 0
        val_stats["type"] = "val"
        log_metric(val_stats)
        print(
            f"[val step 0] loss={val_stats['val_loss']:.4f} "
            f"policy={val_stats['val_policy_ce']:.4f} "
            f"value={val_stats['val_value_ce']:.4f} "
            f"top1={val_stats['val_top1']:.2%}",
            flush=True,
        )

    stop_early = False
    optimizer.zero_grad(set_to_none=True)
    t_window = bench_time = monotonic()
    while step < target_steps and not stop_early:
        train_sampler.set_epoch(epoch, batches_consumed)
        for batch_index, batch in enumerate(train_loader, start=batches_consumed):
            batches_consumed = batch_index + 1
            hist_boards, hist_stm, self_elo, oppo_elo, move_y, value_y, legal_moves = batch
            hist_boards = hist_boards.to(device, non_blocking=True)
            hist_stm = hist_stm.to(device, non_blocking=True)
            self_elo = self_elo.to(device, non_blocking=True)
            oppo_elo = oppo_elo.to(device, non_blocking=True)
            move_y = move_y.to(device, non_blocking=True)
            value_y = value_y.to(device, non_blocking=True)
            legal_moves = legal_moves.to(device, non_blocking=True)

            # Seed by the global micro-batch index so resume reproduces replacement.
            oppo_elo = replace_opponent_elo(
                self_elo, oppo_elo, args.same_elo_frac, args.seed + step * args.grad_accum + pending,
            )
            tokens = boards_to_tokens_torch(hist_boards, hist_stm)
            with autocast_for(device):
                logits_move, logits_value, _ = forward_model(tokens, self_elo, oppo_elo)
                if base_model is not None:
                    with torch.no_grad():
                        base_logits, _, _ = base_model(tokens, self_elo, oppo_elo)
            legal_mask = build_legal_mask(legal_moves, logits_move.shape[-1])
            if step < 5:
                assert legal_mask.gather(1, move_y.unsqueeze(1)).all(), "Train label move outside legal mask"
            masked_move_logits = logits_move.float().masked_fill(~legal_mask, float("-inf"))
            p_loss = F.cross_entropy(masked_move_logits, move_y)
            v_loss = F.cross_entropy(logits_value.float(), value_y)
            kl = p_loss.new_zeros(())
            if base_model is not None:
                kl = masked_policy_kl(base_logits, logits_move, legal_mask)
            loss = p_loss + args.lambda_value * v_loss + args.kl_base * kl
            (loss / args.grad_accum).backward()

            bsz = move_y.shape[0]
            if args.bench_steps:
                if step >= bench_start:
                    bench_positions += bsz
            else:
                pos_window += bsz
                micro_window += 1
                metric_sums += torch.stack((loss.detach(), p_loss.detach(), v_loss.detach(), kl.detach()))

            pending += 1
            if pending < args.grad_accum:
                continue
            torch.nn.utils.clip_grad_norm_(model.parameters(), args.grad_clip)
            optimizer.step()
            scheduler.step()
            optimizer.zero_grad(set_to_none=True)
            pending = 0
            step += 1

            if args.bench_steps:
                if step == bench_start or step == target_steps:
                    if is_cuda:
                        torch.cuda.synchronize(device)
                    now = monotonic()
                    if step == target_steps:
                        rate = bench_positions / max(now - bench_time, 1e-6)
                        print(
                            f"Benchmark: {step} optimizer steps, mean {rate:,.1f} pos/s "
                            f"over last {step - bench_start} steps",
                            flush=True,
                        )
                        return
                    bench_time = now
                continue

            if step % args.log_every == 0 or step == target_steps:
                avg_loss, avg_policy, avg_value, avg_kl = (metric_sums / micro_window).tolist()
                dt = monotonic() - t_window
                pos_per_s = pos_window / max(dt, 1e-6)
                rec = {
                    "type": "train",
                    "step": step,
                    "epoch": epoch,
                    "lr": scheduler.get_last_lr()[0],
                    "loss": avg_loss,
                    "policy_ce": avg_policy,
                    "value_ce": avg_value,
                    "kl_base": avg_kl,
                    "pos_per_s": round(pos_per_s, 1),
                }
                log_metric(rec)
                print(
                    f"[step {step}/{target_steps}] loss={avg_loss:.4f} "
                    f"(p={avg_policy:.4f}, v={avg_value:.4f}, kl={avg_kl:.4f}) "
                    f"lr={rec['lr']:.2e} | {pos_per_s:,.0f} pos/s",
                    flush=True,
                )
                t_window = monotonic()
                pos_window = micro_window = 0
                metric_sums.zero_()

            if step % args.eval_every == 0 or step == args.max_steps:
                val_stats = evaluate(model, val_loader, args.lambda_value, args.val_max_batches, device)
                val_stats["step"] = step
                val_stats["type"] = "val"
                log_metric(val_stats)
                selection_value = val_stats[f"val_{args.select_metric}"]
                improved = selection_value < best_val_loss
                if improved:
                    best_val_loss = selection_value
                    no_improve = 0
                    save_checkpoint(
                        args.out_dir / "best.pt",
                        model,
                        optimizer,
                        scheduler,
                        step,
                        best_val_loss,
                        no_improve,
                        args_dict,
                        epoch,
                        batches_consumed,
                    )
                else:
                    no_improve += 1
                print(
                    f"[val step {step}] loss={val_stats['val_loss']:.4f} "
                    f"policy={val_stats['val_policy_ce']:.4f} "
                    f"value={val_stats['val_value_ce']:.4f} "
                    f"top1={val_stats['val_top1']:.2%} "
                    f"{'*BEST*' if improved else f'(no_improve={no_improve})'}",
                    flush=True,
                )
                if args.patience > 0 and no_improve >= args.patience:
                    print(f"Early stopping at step {step} (patience={args.patience})", flush=True)
                    stop_early = True
                    break

            if step % args.save_every == 0 or step == args.max_steps:
                save_checkpoint(
                    args.out_dir / f"step_{step:06d}.pt",
                    model,
                    optimizer,
                    scheduler,
                    step,
                    best_val_loss,
                    no_improve,
                    args_dict,
                    epoch,
                    batches_consumed,
                )
                prune_step_checkpoints(args.out_dir, args.keep_step_checkpoints)
                save_checkpoint(
                    args.out_dir / "last.pt",
                    model,
                    optimizer,
                    scheduler,
                    step,
                    best_val_loss,
                    no_improve,
                    args_dict,
                    epoch,
                    batches_consumed,
                )

            if step >= args.max_steps:
                break
        if step < target_steps and not stop_early:
            epoch += 1
            batches_consumed = 0

    save_checkpoint(
        args.out_dir / "last.pt",
        model,
        optimizer,
        scheduler,
        step,
        best_val_loss,
        no_improve,
        args_dict,
        epoch,
        batches_consumed,
    )
    print(f"Training finished at step {step}. Best val_{args.select_metric}={best_val_loss:.4f}", flush=True)


if __name__ == "__main__":
    main()
