use std::{
    cmp::Reverse,
    collections::HashSet,
    fs::{self, File},
    io::{BufWriter, Write},
    path::Path,
    time::Instant,
};

use anyhow::{Context, Result, ensure};
use flate2::{Compression, write::DeflateEncoder};
use rayon::prelude::*;
use serde_json::{Value, json};

use crate::{
    BATCH_BLOCKS, SCRATCH_LIMIT, SHARDS,
    games::{BLOCK, Store, replay_tree},
    layout::varint,
    release::{Meta, file_info},
};

const FORMAT: u32 = 4;
const PAGE_BYTES: usize = 16 * 1024;
const RECORD_BYTES: usize = 12;
const SHARED_FILES: [&str; 12] = [
    "games.bin",
    "games.idx",
    "game-meta.bin",
    "rating-cuts.bin",
    "warm.bin",
    "warm.idx",
    "warm-large.bin",
    "cold.bin",
    "cold.idx",
    "players.bin",
    "players.idx",
    "player-games.bin",
];
const TREE_FILES: [&str; 2] = ["tree.bin", "tree.idx"];

#[derive(Clone, Copy, Default)]
struct MoveStats {
    code: u16,
    results: [u32; 3],
    rated: u32,
    rating_sum: u64,
}

struct Pages {
    data: BufWriter<File>,
    index: Vec<(u64, u64)>,
    offset: u64,
    raw: Vec<u8>,
    previous: u64,
    positions: u64,
    moves: u64,
}

impl Pages {
    fn create(dir: &Path) -> Result<Self> {
        Ok(Self {
            data: BufWriter::new(File::create(dir.join("tree.bin"))?),
            index: Vec::new(),
            offset: 0,
            raw: Vec::with_capacity(PAGE_BYTES),
            previous: 0,
            positions: 0,
            moves: 0,
        })
    }

    fn push(
        &mut self,
        key: u64,
        group: &[(u64, u16, u32)],
        moves: &mut Vec<MoveStats>,
    ) -> Result<()> {
        if self.raw.is_empty() {
            self.index.push((key, self.offset));
            self.previous = key;
        }
        moves.clear();
        for rows in group.chunk_by(|a, b| a.1 == b.1) {
            let code = rows[0].1;
            if code == 0 {
                continue;
            }
            let mut stats = MoveStats {
                code,
                ..Default::default()
            };
            for &(_, _, meta) in rows {
                stats.results[(meta >> 16) as usize] += 1;
                let rating = u64::from(meta & 0xffff);
                stats.rated += u32::from(rating > 0);
                stats.rating_sum += rating;
            }
            moves.push(stats);
        }
        moves.sort_unstable_by_key(|m| (Reverse(m.results.iter().sum::<u32>()), m.code));

        varint(key - self.previous, &mut self.raw);
        self.previous = key;
        varint(group.len() as u64, &mut self.raw);
        varint(moves.len() as u64, &mut self.raw);
        for stats in moves.iter() {
            self.raw.extend(stats.code.to_le_bytes());
            for count in stats.results {
                varint(u64::from(count), &mut self.raw);
            }
            let rated = u64::from(stats.rated);
            let average = if rated == 0 {
                0
            } else {
                (stats.rating_sum + rated / 2) / rated
            };
            varint(average, &mut self.raw);
        }
        self.positions += 1;
        self.moves += moves.len() as u64;
        if self.raw.len() >= PAGE_BYTES {
            self.flush()?;
        }
        Ok(())
    }

    fn flush(&mut self) -> Result<()> {
        if self.raw.is_empty() {
            return Ok(());
        }
        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&self.raw)?;
        let bytes = encoder.finish()?;
        ensure!(bytes.len() <= 65536, "tree page exceeds range limit");
        self.data.write_all(&bytes)?;
        self.offset += bytes.len() as u64;
        self.raw.clear();
        Ok(())
    }

    fn finish(&mut self, dir: &Path) -> Result<()> {
        self.flush()?;
        self.data.flush()?;
        let mut index = BufWriter::new(File::create(dir.join("tree.idx"))?);
        index.write_all(b"XDTI")?;
        for field in [FORMAT, u32::try_from(self.index.len())?, 0] {
            index.write_all(&field.to_le_bytes())?;
        }
        for &(key, offset) in &self.index {
            index.write_all(&key.to_le_bytes())?;
            index.write_all(&offset.to_le_bytes())?;
        }
        index.write_all(&self.offset.to_le_bytes())?;
        index.flush()?;
        Ok(())
    }
}

fn build(source: &Path, dir: &Path, count: Option<usize>) -> Result<Value> {
    let start = Instant::now();
    let store = Store::open_version(source, 4)?;
    let count = count.unwrap_or(store.games);
    let selection = store.selection(count)?;
    let metadata = fs::read(source.join("game-meta.bin"))?;
    ensure!(metadata.len() == store.games * 8, "wrong metadata size");

    // Shard on the high key byte. The remaining seven key bytes, move code
    // and packed rating/result occupy 12 bytes per distinct position/game.
    let scratch = tempfile::tempdir_in(dir)?;
    let mut piles = (0..SHARDS)
        .map(|shard| {
            File::create(scratch.path().join(shard.to_string()))
                .map(|file| BufWriter::with_capacity(128 * 1024, file))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut pairs = 0u64;
    let mut truncated = 0;
    for batch in selection.chunks(BATCH_BLOCKS) {
        let blocks: Vec<_> = batch
            .par_iter()
            .map(|&(block, take)| {
                let mut rows = Vec::new();
                let mut seen = HashSet::new();
                let mut stopped = 0;
                for (line, sans) in store.block(block)?.into_iter().take(take).enumerate() {
                    let at = (block * BLOCK + line) * 8;
                    let meta = Meta::decode(&metadata[at..at + 8])?;
                    let packed = u32::from(meta.average()) | (u32::from(meta.result) << 16);
                    seen.clear();
                    if !replay_tree(&sans, |key, code| {
                        if seen.insert(key) {
                            rows.push((key, code, packed));
                        }
                    }) {
                        stopped += 1;
                    }
                }
                Ok((rows, stopped))
            })
            .collect::<Result<_>>()?;
        for (rows, stopped) in blocks {
            truncated += stopped;
            pairs += rows.len() as u64;
            ensure!(
                pairs * RECORD_BYTES as u64 <= SCRATCH_LIMIT,
                "12 GB scratch limit exceeded"
            );
            for (key, code, meta) in rows {
                let mut row = [0; RECORD_BYTES];
                row[..7].copy_from_slice(&key.to_le_bytes()[..7]);
                row[7..9].copy_from_slice(&code.to_le_bytes());
                row[9..].copy_from_slice(&meta.to_le_bytes()[..3]);
                piles[(key >> 56) as usize].write_all(&row)?;
            }
        }
    }
    for mut pile in piles {
        pile.flush()?;
    }
    drop(metadata);
    let replay_seconds = start.elapsed().as_secs_f64();

    let mut pages = Pages::create(dir)?;
    let mut moves = Vec::new();
    let mut warm_pairs = 0u64;
    for shard in 0..SHARDS {
        let path = scratch.path().join(shard.to_string());
        let bytes = fs::read(&path)?;
        fs::remove_file(path)?;
        ensure!(
            bytes.len().is_multiple_of(RECORD_BYTES),
            "partial tree scratch record"
        );
        let mut records: Vec<_> = bytes
            .par_chunks_exact(RECORD_BYTES)
            .map(|row| {
                let mut key = [shard as u8; 8];
                key[..7].copy_from_slice(&row[..7]);
                let code = u16::from_le_bytes([row[7], row[8]]);
                let meta = u32::from_le_bytes([row[9], row[10], row[11], 0]);
                (u64::from_le_bytes(key), code, meta)
            })
            .collect();
        drop(bytes);
        records.par_sort_unstable_by_key(|&(key, code, _)| (key, code));
        for group in records
            .chunk_by(|a, b| a.0 == b.0)
            .filter(|group| group.len() >= 2)
        {
            warm_pairs += group.len() as u64;
            pages.push(group[0].0, group, &mut moves)?;
        }
    }
    scratch.close()?;
    pages.finish(dir)?;
    let stats = json!({
        "formatVersion": FORMAT,
        "maxPly": 0,
        "pages": pages.index.len(),
        "positions": pages.positions,
        "moves": pages.moves,
        "postings": pairs,
        "warmPostings": warm_pairs,
        "truncatedGames": truncated,
        "scratchBytes": pairs * RECORD_BYTES as u64,
        "replaySeconds": replay_seconds,
        "seconds": start.elapsed().as_secs_f64(),
        "treeBytes": pages.offset + fs::metadata(dir.join("tree.idx"))?.len(),
    });
    println!("{stats}");
    Ok(stats)
}

fn stage(out: &Path) -> Result<tempfile::TempDir> {
    ensure!(!out.exists(), "output already exists: {}", out.display());
    let parent = out
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    Ok(tempfile::Builder::new()
        .prefix(".xd-tree-")
        .tempdir_in(parent)?)
}

fn manifest(dir: &Path, version: u32) -> Result<Value> {
    let value: Value = serde_json::from_reader(File::open(dir.join("manifest.json"))?)?;
    ensure!(
        value["version"] == version
            && value["formatVersion"] == 4
            && value["positionIndex"]["layout"] == "v4.1",
        "expected v{version} release"
    );
    Ok(value)
}

pub fn release(source: &Path, out: &Path) -> Result<()> {
    let start = Instant::now();
    let mut manifest = manifest(source, 4)?;
    let stage = stage(out)?;
    let dir = stage.path();
    let stats = build(source, dir, None)?;
    check_counts(&stats, &manifest["positionIndex"])?;

    // Shared files are immutable and byte-identical to v4: hard-link them when
    // the release is on the same filesystem (no extra disk), else copy. Copying
    // happens only after scratch has been reclaimed, so peak disk use is the
    // larger of scratch and the final release, plus the small tree being built.
    for name in SHARED_FILES {
        if fs::hard_link(source.join(name), dir.join(name)).is_err() {
            fs::copy(source.join(name), dir.join(name))?;
        }
    }
    for name in TREE_FILES {
        manifest["files"][name] = file_info(&dir.join(name))?;
    }
    manifest["version"] = json!(5);
    manifest["sourceRelease"] = json!(4);
    manifest["layout"]["treePages"] = stats["pages"].clone();
    manifest["layout"]["pageBytes"] = json!(PAGE_BYTES);
    manifest["tree"] = stats;
    manifest["releaseBuild"] = json!({ "seconds": start.elapsed().as_secs_f64() });
    let mut file = BufWriter::new(File::create(dir.join("manifest.json"))?);
    serde_json::to_writer_pretty(&mut file, &manifest)?;
    file.flush()?;
    fs::rename(dir, out).context("publish v5 directory")?;
    println!("release_seconds={:.3}", start.elapsed().as_secs_f64());
    Ok(())
}

fn check_counts(tree: &Value, index: &Value) -> Result<()> {
    for (field, expected) in [
        ("positions", "warmPositions"),
        ("postings", "postings"),
        ("warmPostings", "warmPostings"),
        ("truncatedGames", "truncatedGames"),
    ] {
        ensure!(
            tree[field].is_u64() && tree[field] == index[expected],
            "tree {field} does not match v4 index {expected}"
        );
    }
    Ok(())
}

pub fn verify(source: &Path, out: &Path) -> Result<()> {
    let original = manifest(source, 4)?;
    let published = manifest(out, 5)?;
    ensure!(
        published["files"]
            .as_object()
            .is_some_and(|files| files.len() == SHARED_FILES.len() + TREE_FILES.len()),
        "unexpected v5 payload listing"
    );
    for name in SHARED_FILES.into_iter().chain(TREE_FILES) {
        let actual = file_info(&out.join(name))?;
        ensure!(
            actual == published["files"][name],
            "v5 digest mismatch: {name}"
        );
        if !TREE_FILES.contains(&name) {
            ensure!(
                actual == file_info(&source.join(name))?,
                "v5 changed v4 file: {name}"
            );
        }
    }
    ensure!(
        published["positionIndex"] == original["positionIndex"],
        "position index manifest changed"
    );
    check_counts(&published["tree"], &original["positionIndex"])?;
    let index = fs::read(out.join("tree.idx"))?;
    ensure!(
        index.len() >= 24
            && &index[..4] == b"XDTI"
            && index[4..8] == FORMAT.to_le_bytes()
            && index[12..16] == [0; 4],
        "invalid v5 tree header"
    );
    let pages = u32::from_le_bytes(index[8..12].try_into()?) as usize;
    ensure!(
        index.len() == 24 + pages * 16 && published["tree"]["pages"] == pages,
        "invalid v5 page count"
    );
    let mut previous = None;
    for row in index[16..index.len() - 8].chunks_exact(16) {
        let key = u64::from_le_bytes(row[..8].try_into()?);
        let offset = u64::from_le_bytes(row[8..].try_into()?);
        ensure!(
            previous.map_or(offset == 0, |(k, at)| key > k
                && offset > at
                && offset - at <= 65536),
            "invalid v5 tree page directory"
        );
        previous = Some((key, offset));
    }
    let end = u64::from_le_bytes(index[index.len() - 8..].try_into()?);
    ensure!(
        published["files"]["tree.bin"]["bytes"] == end
            && previous.map_or(end == 0, |(_, at)| end > at && end - at <= 65536),
        "invalid v5 tree end offset"
    );
    println!("verified v5 tree directory and byte identity of all shared payload files");
    Ok(())
}

pub fn sample(source: &Path, out: &Path, count: usize) -> Result<()> {
    let stage = stage(out)?;
    build(source, stage.path(), Some(count))?;
    fs::rename(stage.path(), out)?;
    Ok(())
}
