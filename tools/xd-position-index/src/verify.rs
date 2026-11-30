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
pub(crate) fn mix(mut n: u64) -> u64 {
    n = (n ^ (n >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    n = (n ^ (n >> 27)).wrapping_mul(0x94d049bb133111eb);
    n ^ (n >> 31)
}

pub fn verify(store: &Store, index: &Path, count: usize) -> Result<()> {
    verify_positions(store, store, index, count, None, None, 0)
}

pub fn verify_release(
    old: &Store,
    new: &Store,
    index: &Path,
    old_to_new: &[u32],
    warm_meta: Option<&[u16]>,
    max_warm_page: usize,
) -> Result<()> {
    verify_positions(
        old,
        new,
        index,
        old.games,
        Some(old_to_new),
        warm_meta,
        max_warm_page,
    )
}

fn verify_positions(
    store: &Store,
    indexed: &Store,
    index: &Path,
    count: usize,
    old_to_new: Option<&[u32]>,
    warm_meta: Option<&[u16]>,
    max_warm_page: usize,
) -> Result<()> {
    let selection = store.selection(count)?;
    let all = old_to_new
        .is_none()
        .then(|| PageReader::open(index, "all"))
        .transpose()?;
    let release = old_to_new.is_some();
    let warm = if release {
        PageReader::open_release(index, max_warm_page)?
    } else {
        PageReader::open(index, "warm")?
    };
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
    let sample_count = pool.len();
    if release {
        for (moves, ply) in [("", 0), ("e4", 1), ("d4", 1), ("e4 c5", 2)] {
            replay(moves, |depth, _, epd, key| {
                if depth == ply {
                    pool.push(Target {
                        key,
                        epd: epd.to_vec(),
                        group: 0,
                        order: 0,
                        expected: Vec::new(),
                    });
                }
            });
        }
    }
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
            pool[i]
                .expected
                .push(old_to_new.map_or(id, |map| map[id as usize]));
        }
    }

    let mut checked = [0; 4];
    let mut seen = HashSet::new();
    let mut selected = Vec::new();
    for (i, target) in pool[..sample_count].iter().enumerate() {
        if checked[target.group] < PER_GROUP
            && (target.group != 3 || target.expected.len() == 1)
            && seen.insert(target.epd.as_slice())
        {
            selected.push(i);
            checked[target.group] += 1;
        }
    }
    if old_to_new.is_some() {
        // Small releases may run out of positions in one or more strata.
        for (i, target) in pool[..sample_count].iter().enumerate() {
            if selected.len() == 4 * PER_GROUP {
                break;
            }
            if seen.insert(target.epd.as_slice()) {
                selected.push(i);
            }
        }
    } else {
        ensure!(
            checked == [PER_GROUP; 4],
            "insufficient distinct targets by group: {checked:?}"
        );
    }

    let popular = pool.len() - sample_count;
    selected.extend(sample_count..pool.len());
    let mut cold_lookups = 0;
    let mut rejected = 0;
    let verified = selected.len();
    for i in selected {
        let target = &mut pool[i];
        target.expected.sort_unstable();
        let expected = &target.expected;
        if let Some(all) = &all {
            ensure!(
                &all.lookup(target.key)? == expected,
                "layout A mismatch at {}",
                String::from_utf8_lossy(&target.epd)
            );
        }
        if expected.is_empty() && i >= sample_count {
            continue;
        }
        if i >= sample_count {
            println!(
                "popular_position={} postings={}",
                String::from_utf8_lossy(&target.epd),
                expected.len()
            );
        }
        let mut found = if let Some(warm_meta) = warm_meta {
            let (ids, packed) = warm.lookup_record(target.key, true)?;
            ensure!(
                ids.iter()
                    .zip(&packed)
                    .all(|(&id, &meta)| warm_meta.get(id as usize) == Some(&meta)),
                "warm posting metadata mismatch"
            );
            ids
        } else {
            warm.lookup(target.key)?
        };
        ensure!(
            found.is_empty() == (expected.len() == 1),
            "position is in the wrong tier at {}",
            String::from_utf8_lossy(&target.epd)
        );
        if found.is_empty() {
            cold_lookups += 1;
            for id in cold.candidates(target.key)? {
                let id_index = id as usize;
                ensure!(id_index < indexed.games, "cold game id out of range: {id}");
                let moves = indexed.block(id_index / BLOCK)?;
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
    }
    println!(
        "verified={verified} popular={popular} opening={} middlegame={} endgame={} late_singletons={} cold_lookups={cold_lookups} rejected_candidates={rejected}",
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
