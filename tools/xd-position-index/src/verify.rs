use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

use anyhow::{Result, ensure};
use rayon::prelude::*;
use shakmaty::Position;

use crate::{
    BATCH_BLOCKS,
    games::{BLOCK, Store, replay},
    layout::{ColdReader, PageReader},
};

const PER_GROUP: usize = 250;

struct Target {
    key: u64,
    epd: Vec<u8>,
    group: usize,
    order: u64,
    expected: Vec<u32>,
}

// SplitMix64 finalizer for reproducible sampling, independent of FNV key distribution.
fn mix(mut n: u64) -> u64 {
    n = (n ^ (n >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    n = (n ^ (n >> 27)).wrapping_mul(0x94d049bb133111eb);
    n ^ (n >> 31)
}

pub fn verify(store: &Store, index: &Path, count: usize) -> Result<()> {
    let selection = store.selection(count)?;
    let all = PageReader::open(index, "all")?;
    let warm = PageReader::open(index, "warm")?;
    let cold = ColdReader::open(index)?;

    let mut pool = Vec::new();
    for &(block, take) in &selection {
        let first = block * BLOCK;
        let selected: Vec<_> = (0..take)
            .filter(|&line| mix((first + line) as u64 ^ 0x6b8b4567) % (count as u64) < 4_000)
            .collect();
        if selected.is_empty() {
            continue;
        }
        let games = store.block(block)?;
        for line in selected {
            let mut picks: [Option<Target>; 4] = [None, None, None, None];
            replay(&games[line], |ply, board, epd, key| {
                let group = if ply <= 20 {
                    0
                } else if ply > 50 && board.board().occupied().count() <= 12 {
                    2
                } else {
                    1
                };
                for group in [group, 3] {
                    if group == 3 && ply <= 50 {
                        continue;
                    }
                    let order =
                        mix((((first + line) as u64) << 32) ^ ply as u64 ^ ((group as u64) << 29));
                    if picks[group]
                        .as_ref()
                        .is_none_or(|target| order < target.order)
                    {
                        picks[group] = Some(Target {
                            key,
                            epd: epd.to_vec(),
                            group,
                            order,
                            expected: Vec::new(),
                        });
                    }
                }
            });
            pool.extend(picks.into_iter().flatten());
        }
    }
    pool.sort_unstable_by_key(|target| target.order);
    let mut seen = HashSet::new();
    pool.retain(|target| seen.insert((target.group, target.epd.clone())));
    let mut by_key: HashMap<u64, Vec<usize>> = HashMap::new();
    for (i, target) in pool.iter().enumerate() {
        by_key.entry(target.key).or_default().push(i);
    }

    // Exhaustive ground truth over the original game store. The hash is only
    // a prefilter and each match is compared against all four canonical fields.
    for batch in selection.chunks(BATCH_BLOCKS) {
        let matches: Vec<_> = batch
            .par_iter()
            .map(|&(block, take)| {
                let mut matches = Vec::new();
                let mut hits = Vec::new();
                for (line, moves) in store.block(block)?.into_iter().take(take).enumerate() {
                    replay(&moves, |_, _, epd, key| {
                        if let Some(indices) = by_key.get(&key) {
                            hits.extend(indices.iter().copied().filter(|&i| pool[i].epd == epd));
                        }
                    });
                    hits.sort_unstable();
                    hits.dedup();
                    matches.extend(hits.drain(..).map(|i| (i, (block * BLOCK + line) as u32)));
                }
                Ok(matches)
            })
            .collect::<Result<_>>()?;
        for (i, id) in matches.into_iter().flatten() {
            pool[i].expected.push(id);
        }
    }

    let mut checked = [0; 4];
    let mut selected = HashSet::new();
    let mut cold_lookups = 0;
    let mut rejected = 0;
    for target in pool {
        if checked[target.group] == PER_GROUP
            || (target.group == 3 && target.expected.len() != 1)
            || !selected.insert(target.epd.clone())
        {
            continue;
        }
        let expected = &target.expected;
        ensure!(
            &all.lookup(target.key)? == expected,
            "layout A mismatch at {}",
            String::from_utf8_lossy(&target.epd)
        );
        let mut found = warm.lookup(target.key)?;
        if found.is_empty() {
            cold_lookups += 1;
            for id in cold.candidates(target.key)? {
                let id_index = id as usize;
                let moves = store.block(id_index / BLOCK)?;
                if reaches(&moves[id_index % BLOCK], target.key, &target.epd) {
                    found.push(id);
                } else {
                    rejected += 1;
                }
            }
        }
        ensure!(
            &found == expected,
            "layout B mismatch at {}",
            String::from_utf8_lossy(&target.epd)
        );
        checked[target.group] += 1;
    }
    ensure!(
        checked == [PER_GROUP; 4],
        "insufficient distinct targets by group: {checked:?}"
    );
    println!(
        "verified=1000 opening={} middlegame={} endgame={} late_singletons={} cold_lookups={cold_lookups} rejected_candidates={rejected}",
        checked[0], checked[1], checked[2], checked[3]
    );
    Ok(())
}

pub(crate) fn reaches(moves: &str, target_key: u64, target_epd: &[u8]) -> bool {
    let mut matched = false;
    replay(moves, |_, _, epd, key| {
        matched |= key == target_key && epd == target_epd
    });
    matched
}
