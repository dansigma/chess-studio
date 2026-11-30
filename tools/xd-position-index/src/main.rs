mod games;
mod large;
mod layout;
mod release;
mod tree;
mod verify;

use std::{
    fs::{self, File},
    io::{BufWriter, Write},
    path::Path,
    time::Instant,
};

use anyhow::{Context, Result, ensure};
use games::{BLOCK, Store, replay};
use layout::{Cold, Pages};
use rayon::prelude::*;

const SHARDS: usize = 256;
const BATCH_BLOCKS: usize = 256;
const SCRATCH_LIMIT: u64 = 12_000_000_000;
const SCRATCH_RECORD: usize = 11;

fn build(store: &Store, out: &Path, count: usize) -> Result<()> {
    ensure!(
        !out.exists(),
        "output directory already exists: {}",
        out.display()
    );
    let parent = out
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let stage = tempfile::Builder::new()
        .prefix(".xd-index-")
        .tempdir_in(parent)?;
    let start = Instant::now();
    write_index(store, stage.path(), count, true, None)?;
    fs::rename(stage.path(), out)?;
    println!("build_seconds={:.3}", start.elapsed().as_secs_f64());
    Ok(())
}

fn write_index(
    store: &Store,
    out: &Path,
    count: usize,
    prototype: bool,
    warm_meta: Option<&[u16]>,
) -> Result<serde_json::Value> {
    let selection = store.selection(count)?;
    let scratch = tempfile::tempdir_in(out)?;
    let start = Instant::now();
    let mut piles = (0..SHARDS)
        .map(|i| {
            File::create(scratch.path().join(i.to_string()))
                .map(|f| BufWriter::with_capacity(128 * 1024, f))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut pairs = 0;
    let mut truncated = 0;
    for batch in selection.chunks(BATCH_BLOCKS) {
        let blocks: Vec<_> = batch
            .par_iter()
            .map(|&(block, take)| {
                let mut records = Vec::new();
                let mut keys = Vec::new();
                let mut stopped = 0;
                for (line, moves) in store.block(block)?.into_iter().take(take).enumerate() {
                    let id = (block * BLOCK + line) as u32;
                    if !replay(&moves, |_, _, _, key| keys.push(key)) {
                        stopped += 1;
                    }
                    keys.sort_unstable();
                    keys.dedup();
                    records.extend(keys.drain(..).map(|key| (key, id)));
                }
                Ok((records, stopped))
            })
            .collect::<Result<_>>()?;
        for (records, stopped) in blocks {
            pairs += records.len() as u64;
            truncated += stopped;
            ensure!(
                pairs * SCRATCH_RECORD as u64 <= SCRATCH_LIMIT,
                "12 GB scratch limit exceeded"
            );
            for (key, id) in records {
                let mut row = [0; SCRATCH_RECORD];
                row[..7].copy_from_slice(&key.to_le_bytes()[..7]);
                row[7..].copy_from_slice(&id.to_le_bytes());
                piles[(key >> 56) as usize].write_all(&row)?;
            }
        }
    }
    for mut pile in piles {
        pile.flush()?;
    }
    println!(
        "games={count} truncated={truncated} pairs={pairs} scratch_bytes={} replay_seconds={:.3}",
        pairs * SCRATCH_RECORD as u64,
        start.elapsed().as_secs_f64()
    );

    let mut all = prototype.then(|| Pages::create(out, "all")).transpose()?;
    let mut warm = Pages::create(out, "warm")?;
    if !prototype {
        warm.large = Some(large::Writer::create(out)?);
    }
    let mut cold = Cold::create(out, if store.games <= 1 << 24 { 3 } else { 4 })?;
    let mut warm_keys = 0u64;
    let mut warm_pairs = 0u64;
    let mut cold_keys = 0u64;
    for shard in 0..SHARDS {
        let path = scratch.path().join(shard.to_string());
        let bytes = fs::read(&path)?;
        fs::remove_file(path)?;
        ensure!(
            bytes.len().is_multiple_of(SCRATCH_RECORD),
            "partial scratch record"
        );
        let mut records: Vec<_> = bytes
            .par_chunks_exact(SCRATCH_RECORD)
            .map(|b| {
                let mut key = [shard as u8; 8];
                key[..7].copy_from_slice(&b[..7]);
                (
                    u64::from_le_bytes(key),
                    u32::from_le_bytes(b[7..].try_into().unwrap()),
                )
            })
            .collect();
        drop(bytes);
        records.par_sort_unstable();
        let mut groups = records.chunk_by(|a, b| a.0 == b.0).peekable();
        for sub in 0..256 {
            let bucket = shard * 256 + sub;
            while let Some(group) = groups.next_if(|g| (g[0].0 >> 48) as usize == bucket) {
                let (key, id) = group[0];
                if let Some(all) = &mut all {
                    all.write(key, group, None)?;
                }
                if group.len() == 1 {
                    cold.write(key, id);
                    cold_keys += 1;
                } else {
                    warm.write(key, group, warm_meta)?;
                    warm_keys += 1;
                    warm_pairs += group.len() as u64;
                }
            }
            cold.finish_bucket()?;
        }
    }
    scratch.close()?;
    if let Some(all) = &mut all {
        all.finish()?;
    }
    warm.finish()?;
    cold.finish()?;
    ensure!(
        warm_pairs + cold_keys == pairs,
        "inconsistent record counts"
    );
    println!(
        "positions={} warm_positions={warm_keys} warm_pairs={warm_pairs} cold_positions={cold_keys}",
        warm_keys + cold_keys
    );
    println!(
        "all_max_page={} warm_max_page={} cold_max_bucket={}",
        all.as_ref().map_or(0, |all| all.max_page),
        warm.max_page,
        cold.max_bucket
    );
    for name in ["all", "warm", "cold"]
        .into_iter()
        .filter(|&name| prototype || name != "all")
    {
        for ext in ["bin", "idx"] {
            let file = format!("{name}.{ext}");
            println!("{file}={}", fs::metadata(out.join(&file))?.len());
        }
    }
    let max_large_read = warm.large.as_ref().map_or(0, |large| large.max_read);
    let large_lists = warm.large.as_ref().map_or(0, |large| large.lists);
    if !prototype {
        println!(
            "warm-large.bin={} large_lists={large_lists} max_large_read={max_large_read}",
            fs::metadata(out.join("warm-large.bin"))?.len()
        );
    }
    Ok(serde_json::json!({
        "positions": warm_keys + cold_keys,
        "warmPositions": warm_keys,
        "warmPostings": warm_pairs,
        "coldPositions": cold_keys,
        "postings": pairs,
        "truncatedGames": truncated,
        "scratchBytes": pairs * SCRATCH_RECORD as u64,
        "maxWarmPageBytes": warm.max_page,
        "largeLists": large_lists,
        "maxLargeReadBytes": max_large_read,
        "maxPositionReadBytes": warm.max_page.max(max_large_read).max(cold.max_bucket.min(256 * 5)).max(16),
        "maxColdBucketBytes": cold.max_bucket,
        "seconds": start.elapsed().as_secs_f64(),
    }))
}

fn main() -> Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    match args.as_slice() {
        [cmd, source, out] if cmd == "release" => {
            release::build(Path::new(source), Path::new(out), true)?;
        }
        [cmd, source, out, flag] if cmd == "release" && flag == "--no-warm-meta" => {
            release::build(Path::new(source), Path::new(out), false)?;
        }
        [cmd, source, out] if cmd == "verify" => {
            release::verify(Path::new(source), Path::new(out))?;
        }
        [cmd, source, out] if cmd == "release-v5" => {
            tree::release(Path::new(source), Path::new(out))?;
        }
        [cmd, source, out] if cmd == "verify-v5" => {
            tree::verify(Path::new(source), Path::new(out))?;
        }
        [cmd, source, out, count] if cmd == "sample-tree" => {
            tree::sample(Path::new(source), Path::new(out), count.parse()?)?;
        }
        [cmd, file] if cmd == "check-fixture" => {
            println!(
                "fixture_positions={}",
                games::check_fixture(Path::new(file))?
            );
        }
        [cmd, source, out, count] if cmd == "build" || cmd == "verify" => {
            let store = Store::open(Path::new(source)).with_context(|| format!("open {source}"))?;
            let count = if count == "all" {
                store.games
            } else {
                count.parse()?
            };
            if cmd == "build" {
                build(&store, Path::new(out), count)?;
            } else {
                verify::verify(&store, Path::new(out), count)?;
            }
        }
        _ => anyhow::bail!(
            "usage: xd-position-index release-v5|verify-v5 <v4 dir> <v5 dir>\n       xd-position-index sample-tree <v4 dir> <sample dir> <game count>\n       xd-position-index release <v3 dir> <v4 dir> [--no-warm-meta]\n       xd-position-index verify <v3 dir> <v4 dir>\n       xd-position-index build|verify <v3 dir> <index dir> <game count|all>\n       xd-position-index check-fixture <fixture.jsonl>"
        ),
    }
    Ok(())
}
