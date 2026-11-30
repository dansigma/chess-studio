use std::{
    cmp::Reverse,
    fs::{self, File},
    io::{BufWriter, Read, Write},
    ops::Range,
    path::Path,
    time::Instant,
};

use anyhow::{Context, Result, ensure};
use flate2::read::DeflateDecoder;
use rayon::prelude::*;
use serde::{
    Deserializer,
    de::{IgnoredAny, SeqAccess, Visitor},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::{
    games::{BLOCK, Store, write_blocks},
    large,
    layout::read_varint,
    write_index,
};

const BLACK: u32 = 1 << 31;
const ID_MASK: u32 = BLACK - 1;
const COPIED_FILES: [&str; 4] = ["players.bin", "players.idx", "tree.bin", "tree.idx"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Meta {
    white: u16,
    black: u16,
    year: u16,
    pub(crate) result: u8,
}

impl Meta {
    pub(crate) fn average(self) -> u16 {
        match (self.white, self.black) {
            (0, other) | (other, 0) => other,
            (white, black) => white.midpoint(black) + ((white ^ black) & 1),
        }
    }

    fn bytes(self) -> [u8; 8] {
        let [w0, w1] = self.white.to_le_bytes();
        let [b0, b1] = self.black.to_le_bytes();
        let [y0, y1] = self.year.to_le_bytes();
        [w0, w1, b0, b1, y0, y1, self.result, 0]
    }

    pub(crate) fn decode(bytes: &[u8]) -> Result<Self> {
        ensure!(bytes[6] <= 2 && bytes[7] == 0, "invalid game metadata");
        Ok(Self {
            white: u16::from_le_bytes([bytes[0], bytes[1]]),
            black: u16::from_le_bytes([bytes[2], bytes[3]]),
            year: u16::from_le_bytes([bytes[4], bytes[5]]),
            result: bytes[6],
        })
    }

    fn warm(self) -> u16 {
        large::pack(self.year, self.result)
    }
}

#[derive(Clone, Copy)]
struct Game {
    meta: Meta,
    date: u32,
}

fn date_number(date: &str) -> u32 {
    fn digits(bytes: &[u8]) -> Option<u32> {
        bytes.iter().try_fold(0, |n, &digit| {
            digit
                .is_ascii_digit()
                .then(|| n * 10 + u32::from(digit - b'0'))
        })
    }
    let bytes = date.as_bytes();
    let Some(year) = bytes.get(..4).and_then(digits) else {
        return 0;
    };
    let mut date = year;
    let mut rest = &bytes[4..];
    for _ in 0..2 {
        let value = match rest {
            [b'.' | b'-' | b'/', a, b, tail @ ..] if [*a, *b] == *b"??" => {
                rest = tail;
                0
            }
            [b'.' | b'-' | b'/', a, b, tail @ ..] if a.is_ascii_digit() && b.is_ascii_digit() => {
                rest = tail;
                digits(&[*a, *b]).unwrap()
            }
            _ => 0,
        };
        date = date * 100 + value;
    }
    date
}

struct GameFields;

impl<'de> Visitor<'de> for GameFields {
    type Value = Game;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("an XD game array with ratings, result and date")
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Game, A::Error> {
        fn field<'de, A: SeqAccess<'de>, T: serde::Deserialize<'de>>(
            seq: &mut A,
        ) -> Result<T, A::Error> {
            seq.next_element()?
                .ok_or_else(|| serde::de::Error::custom("missing game field"))
        }
        field::<_, IgnoredAny>(&mut seq)?;
        field::<_, IgnoredAny>(&mut seq)?;
        let white = field::<_, Option<u16>>(&mut seq)?.unwrap_or(0);
        let black = field::<_, Option<u16>>(&mut seq)?.unwrap_or(0);
        let result = match field::<_, &str>(&mut seq)? {
            "1-0" => 0,
            "1/2-1/2" => 1,
            "0-1" => 2,
            result => return Err(serde::de::Error::custom(format!("invalid result {result}"))),
        };
        let date = field::<_, Option<String>>(&mut seq)?
            .as_deref()
            .map_or(0, date_number);
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        Ok(Game {
            meta: Meta {
                white,
                black,
                year: (date / 10_000) as u16,
                result,
            },
            date,
        })
    }
}

fn parse_game(line: &str) -> Result<Game> {
    serde_json::Deserializer::from_str(line)
        .deserialize_seq(GameFields)
        .context("decode game metadata")
}

fn strength_order(games: &[Game]) -> Vec<u32> {
    let mut ids: Vec<_> = (0..games.len() as u32).collect();
    ids.par_sort_unstable_by_key(|&id| {
        let game = games[id as usize];
        (Reverse(game.meta.average()), Reverse(game.date), id)
    });
    ids
}

fn invert(ids: &[u32]) -> Vec<u32> {
    let mut inverse = vec![0; ids.len()];
    for (new, &old) in ids.iter().enumerate() {
        inverse[old as usize] = new as u32;
    }
    inverse
}

fn rating_cuts(ratings: impl IntoIterator<Item = u16>) -> Vec<u32> {
    let mut counts = vec![0; 3001];
    for rating in ratings.into_iter().filter(|&rating| rating > 0) {
        counts[usize::from(rating).min(3000)] += 1;
    }
    for threshold in (0..3000).rev() {
        counts[threshold] += counts[threshold + 1];
    }
    counts
}

struct RawBlock {
    text: String,
    starts: Vec<usize>,
}

impl RawBlock {
    fn read(store: &Store, block: usize) -> Result<Self> {
        let text = store.raw_block(block)?;
        let mut starts = vec![0];
        for line in text.lines() {
            let end = starts.last().unwrap() + line.len();
            ensure!(
                end == text.len() || text.as_bytes()[end] == b'\n',
                "expected LF game records"
            );
            starts.push((end + 1).min(text.len()));
        }
        ensure!(
            starts.len() - 1 == BLOCK.min(store.games - block * BLOCK),
            "wrong line count in game block {block}"
        );
        Ok(Self { text, starts })
    }

    fn line(&self, index: usize) -> &str {
        self.text[self.starts[index]..self.starts[index + 1]].trim_end_matches('\n')
    }

    fn games(&self) -> Result<Vec<Game>> {
        self.text.lines().map(parse_game).collect()
    }
}

fn take<'a>(bytes: &mut &'a [u8], size: usize) -> Result<&'a [u8]> {
    bytes.split_off(..size).context("truncated player data")
}

fn player_ranges(dir: &Path, postings: usize) -> Result<Vec<Range<usize>>> {
    let index = fs::read(dir.join("players.idx"))?;
    let mut index = index.as_slice();
    ensure!(
        take(&mut index, 8)? == b"XDPI\x03\0\0\0",
        "invalid players.idx header"
    );
    let pages = u32::from_le_bytes(take(&mut index, 4)?.try_into()?) as usize;
    let players = u32::from_le_bytes(take(&mut index, 4)?.try_into()?) as usize;
    let mut offsets = Vec::new();
    for _ in 0..pages {
        let length = u16::from_le_bytes(take(&mut index, 2)?.try_into()?) as usize;
        take(&mut index, length)?;
        offsets.push(usize::try_from(u64::from_le_bytes(
            take(&mut index, 8)?.try_into()?,
        ))?);
    }
    offsets.push(usize::try_from(u64::from_le_bytes(
        take(&mut index, 8)?.try_into()?,
    ))?);
    let data = fs::read(dir.join("players.bin"))?;
    ensure!(
        index.is_empty() && offsets[0] == 0 && offsets[pages] == data.len(),
        "invalid player index size"
    );
    let mut ranges = Vec::new();
    for span in offsets.windows(2) {
        let compressed = data
            .get(span[0]..span[1])
            .context("invalid player page offsets")?;
        let mut page = Vec::new();
        DeflateDecoder::new(compressed).read_to_end(&mut page)?;
        let mut input = page.as_slice();
        while !input.is_empty() {
            for _ in 0..2 {
                let size = usize::try_from(read_varint(&mut input)?)?;
                take(&mut input, size)?;
            }
            read_varint(&mut input)?; // FIDE id
            let start = usize::try_from(read_varint(&mut input)?)?;
            let count = usize::try_from(read_varint(&mut input)?)?;
            ensure!(
                count > 0 && start <= postings && count <= postings - start,
                "invalid player posting range"
            );
            ranges.push(start..start + count);
            read_varint(&mut input)?; // First year
            read_varint(&mut input)?; // Last year
        }
    }
    ranges.sort_unstable_by_key(|range| range.start);
    let mut end = 0;
    for range in &ranges {
        ensure!(
            end == range.start,
            "player posting ranges overlap or leave a gap"
        );
        end = range.end;
    }
    ensure!(
        ranges.len() == players && end == postings,
        "player posting count mismatch"
    );
    Ok(ranges)
}

fn remap_player(postings: &mut [u32], old_to_new: &[u32], date: impl Fn(u32) -> u32) -> Result<()> {
    for posting in postings.iter_mut() {
        let new = old_to_new
            .get((*posting & ID_MASK) as usize)
            .context("invalid player game id")?;
        *posting = (*posting & BLACK) | new;
    }
    // Stable sorting preserves White before Black if a player filled both roles.
    postings.sort_by_key(|posting| {
        let id = posting & ID_MASK;
        Reverse((date(id), id))
    });
    Ok(())
}

fn player_postings(
    source: &Path,
    games: &[Game],
    new_to_old: &[u32],
    old_to_new: &[u32],
) -> Result<Vec<u32>> {
    let mut postings = read_words(source.join("player-games.bin"))?;
    for range in player_ranges(source, postings.len())? {
        remap_player(&mut postings[range], old_to_new, |id| {
            games[new_to_old[id as usize] as usize].date
        })?;
    }
    Ok(postings)
}

fn read_words(path: impl AsRef<Path>) -> Result<Vec<u32>> {
    let bytes = fs::read(path)?;
    ensure!(bytes.len().is_multiple_of(4), "partial u32 entry");
    Ok(bytes
        .chunks_exact(4)
        .map(|b| u32::from_le_bytes(b.try_into().unwrap()))
        .collect())
}

fn write_words(mut file: impl Write, words: &[u32]) -> Result<()> {
    for &word in words {
        file.write_all(&word.to_le_bytes())?;
    }
    file.flush()?;
    Ok(())
}

pub(crate) fn file_info(path: &Path) -> Result<Value> {
    let mut file = File::open(path)?;
    let bytes = file.metadata()?.len();
    let mut hasher = Sha256::new();
    let mut buffer = vec![0; 128 * 1024];
    loop {
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    let sha256: String = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Ok(json!({ "bytes": bytes, "sha256": sha256 }))
}

fn manifest(dir: &Path, version: u32) -> Result<Value> {
    let manifest: Value = serde_json::from_reader(File::open(dir.join("manifest.json"))?)?;
    ensure!(
        manifest["formatVersion"] == version,
        "expected v{version} manifest"
    );
    Ok(manifest)
}

fn permutation_path(out: &Path) -> Result<std::path::PathBuf> {
    let name = out
        .file_name()
        .and_then(|name| name.to_str())
        .context("expected an output directory name")?;
    let parent = out
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    Ok(parent.join(format!("{name}-old-to-new.u32")))
}

pub fn build(source: &Path, out: &Path, warm_meta: bool) -> Result<()> {
    let started = Instant::now();
    ensure!(!out.exists(), "output already exists: {}", out.display());
    let permutation = permutation_path(out)?;
    let parent = permutation.parent().unwrap();
    ensure!(
        !permutation.exists(),
        "permutation already exists: {}",
        permutation.display()
    );
    let mut manifest = manifest(source, 3)?;
    let store = Store::open(source)?;
    ensure!(
        store.games <= BLACK as usize,
        "game count exceeds the player posting id space"
    );
    let stage = tempfile::Builder::new()
        .prefix(".xd-release-")
        .tempdir_in(parent)?;
    let dir = stage.path();
    let blocks: Vec<_> = (0..store.games.div_ceil(BLOCK))
        .into_par_iter()
        .map(|block| RawBlock::read(&store, block))
        .collect::<Result<_>>()?;
    let games: Vec<_> = blocks
        .par_iter()
        .map(RawBlock::games)
        .collect::<Result<Vec<_>>>()?
        .into_iter()
        .flatten()
        .collect();
    let new_to_old = strength_order(&games);
    let old_to_new = invert(&new_to_old);
    let sorted_meta = new_to_old.iter().map(|&old| games[old as usize].meta);
    let cuts = rating_cuts(sorted_meta.clone().map(Meta::average));
    let mut metadata = BufWriter::new(File::create(dir.join("game-meta.bin"))?);
    for meta in sorted_meta.clone() {
        metadata.write_all(&meta.bytes())?;
    }
    metadata.flush()?;
    write_words(
        BufWriter::new(File::create(dir.join("rating-cuts.bin"))?),
        &cuts,
    )?;

    write_blocks(dir, store.games, |id| {
        let old = new_to_old[id] as usize;
        blocks[old / BLOCK].line(old % BLOCK)
    })?;
    drop(blocks);
    for name in COPIED_FILES {
        fs::copy(source.join(name), dir.join(name))?;
    }
    write_words(
        BufWriter::new(File::create(dir.join("player-games.bin"))?),
        &player_postings(source, &games, &new_to_old, &old_to_new)?,
    )?;

    let packed: Option<Vec<_>> = warm_meta.then(|| sorted_meta.map(Meta::warm).collect());
    drop(games);
    let mut sidecar = tempfile::NamedTempFile::new_in(parent)?;
    write_words(BufWriter::new(sidecar.as_file_mut()), &old_to_new)?;
    let moved = old_to_new
        .iter()
        .enumerate()
        .filter(|&(old, &new)| old != new as usize)
        .count();
    println!(
        "renumbered_games={} moved={moved} rated={} rewrite_seconds={:.3}",
        store.games,
        cuts[0],
        started.elapsed().as_secs_f64()
    );
    drop((new_to_old, old_to_new));
    let release = Store::open_version(dir, 4)?;
    let mut index = write_index(&release, dir, release.games, false, packed.as_deref())?;
    index["warmMeta"] = json!(warm_meta);
    index["layout"] = json!("v4.1");
    index["readLimitBytes"] = json!(large::READ_LIMIT);
    index["warmMetaBytes"] = json!(if warm_meta {
        2 * (index["warmPostings"].as_u64().unwrap()
            + index["largeLists"].as_u64().unwrap() * large::PREVIEW as u64)
    } else {
        0
    });
    let mut files = serde_json::Map::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        files.insert(
            entry.file_name().into_string().unwrap(),
            file_info(&entry.path())?,
        );
    }
    manifest["version"] = json!(4);
    manifest["formatVersion"] = json!(4);
    manifest["files"] = Value::Object(files);
    manifest["positionIndex"] = index;
    manifest["renumber"] = json!({
        "games": store.games,
        "movedGames": moved,
        "ratedGames": cuts[0],
        "unratedGames": store.games - cuts[0] as usize,
        "oldToNew": file_info(sidecar.path())?,
    });
    manifest["releaseBuild"] = json!({ "seconds": started.elapsed().as_secs_f64() });
    let mut file = BufWriter::new(File::create(dir.join("manifest.json"))?);
    serde_json::to_writer_pretty(&mut file, &manifest)?;
    writeln!(file)?;
    file.flush()?;
    sidecar.persist_noclobber(&permutation)?;
    if let Err(error) = fs::rename(dir, out) {
        fs::remove_file(&permutation).context("remove unpublished permutation")?;
        return Err(error).context("publish release directory");
    }
    println!("release_seconds={:.3}", started.elapsed().as_secs_f64());
    Ok(())
}

pub fn verify(source: &Path, dir: &Path) -> Result<()> {
    let manifest = manifest(dir, 4)?;
    ensure!(
        !dir.join("position-games.bin").exists(),
        "v4 contains position-games.bin"
    );
    let warm_meta = manifest["positionIndex"]["warmMeta"]
        .as_bool()
        .context("missing warmMeta flag")?;
    ensure!(
        manifest["positionIndex"]["layout"] == "v4.1",
        "expected v4.1 position index"
    );
    let max_warm_page = manifest["positionIndex"]["maxWarmPageBytes"]
        .as_u64()
        .context("missing warm page maximum")?
        .try_into()?;
    let old = Store::open(source)?;
    let new = Store::open_version(dir, 4)?;
    ensure!(
        old.games == new.games && old.games <= BLACK as usize,
        "invalid release game count"
    );
    let games: Vec<_> = (0..old.games.div_ceil(BLOCK))
        .into_par_iter()
        .map(|block| RawBlock::read(&old, block)?.games())
        .collect::<Result<Vec<_>>>()?
        .into_iter()
        .flatten()
        .collect();
    let new_to_old = strength_order(&games);
    let old_to_new = invert(&new_to_old);
    let permutation = permutation_path(dir)?;
    if permutation.try_exists()? {
        ensure!(
            read_words(&permutation)? == old_to_new
                && file_info(&permutation)? == manifest["renumber"]["oldToNew"],
            "old-to-new permutation mismatch"
        );
    }
    let bytes = fs::read(dir.join("game-meta.bin"))?;
    ensure!(
        bytes.len() == new.games * 8,
        "incorrect game-meta.bin length"
    );
    let mut packed = Vec::with_capacity(new.games);
    let mut ratings = Vec::with_capacity(new.games);
    for (id, bytes) in bytes.chunks_exact(8).enumerate() {
        let meta = Meta::decode(bytes)?;
        ensure!(
            meta == games[new_to_old[id] as usize].meta,
            "game-meta mismatch for v4 id {id}"
        );
        ratings.push(meta.average());
        packed.push(meta.warm());
    }
    let rated = ratings.partition_point(|&rating| rating > 0);
    let cuts: Vec<_> = (0..=3000)
        .map(|minimum| ratings[..rated].partition_point(|&rating| rating >= minimum) as u32)
        .collect();
    ensure!(
        read_words(dir.join("rating-cuts.bin"))? == cuts,
        "rating-cuts mismatch"
    );
    for name in COPIED_FILES {
        ensure!(
            file_info(&source.join(name))? == file_info(&dir.join(name))?,
            "{name} changed"
        );
    }
    ensure!(
        read_words(dir.join("player-games.bin"))?
            == player_postings(source, &games, &new_to_old, &old_to_new)?,
        "player posting mismatch"
    );
    let samples = new.games.min(1000);
    (0..samples)
        .into_par_iter()
        .try_for_each(|sample| -> Result<()> {
            // One deterministic offset per stratum spans the full strength range.
            let start = sample * new.games / samples;
            let end = (sample + 1) * new.games / samples;
            let id = start + crate::verify::mix(sample as u64) as usize % (end - start);
            let old_id = new_to_old[id] as usize;
            let expected = RawBlock::read(&old, old_id / BLOCK)?;
            let actual = RawBlock::read(&new, id / BLOCK)?;
            ensure!(
                expected.line(old_id % BLOCK) == actual.line(id % BLOCK),
                "game line mismatch for v4 id {id}"
            );
            Ok(())
        })?;
    println!(
        "game_lines={samples} game_meta={} rating_cuts={} player_postings=all",
        new.games,
        cuts.len()
    );
    crate::verify::verify_release(
        &old,
        &new,
        dir,
        &old_to_new,
        warm_meta.then_some(&packed),
        max_warm_page,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game(white: &str, black: &str, date: &str) -> Game {
        parse_game(&format!(
            r#"["W","B",{white},{black},"1/2-1/2",{date},null,null,null,null,null,null,null,null,"e4"]"#
        ))
        .unwrap()
    }

    #[test]
    fn strength_uses_rounded_available_ratings_partial_dates_and_old_ids() {
        let games = [
            game("2200", "2201", r#""2020.??.15""#),
            game("null", "2201", r#""2020""#),
            game("null", "null", r#""2026/11/30""#),
            game("2201", "null", r#""2020.??.15""#),
            game("2200", "2200", r#""2024-12-31""#),
            game("0", "null", "null"),
            game("2201", "2202", r#""2010""#),
        ];
        let order = strength_order(&games);
        assert_eq!(order, [6, 0, 3, 1, 4, 2, 5]);
        assert_eq!(invert(&order), [1, 3, 5, 2, 4, 6, 0]);
        assert_eq!(date_number("2020-??/09 trailing"), 20200009);
        assert_eq!(date_number("2020.1.21"), 20200000);
        assert_eq!(date_number("2020.01.??"), 20200100);
        assert_eq!(date_number("????.03.22"), 0);
        assert_eq!(
            game("null", "2000", r#""2020.01.02\tannotation""#).date,
            20200102
        );
    }

    #[test]
    fn metadata_and_warm_packing() -> Result<()> {
        let meta = game("null", "2600", r#""2026.??.??""#).meta;
        assert_eq!(meta.bytes(), [0, 0, 40, 10, 234, 7, 1, 0]);
        assert_eq!(Meta::decode(&meta.bytes())?, meta);
        for result in 0..=2 {
            for (year, code) in [
                (0, 0),
                (1400, 1),
                (1401, 1),
                (2026, 626),
                (2423, 1023),
                (9999, 1023),
            ] {
                let meta = Meta {
                    result,
                    year,
                    ..meta
                };
                assert_eq!(meta.warm() & 1023, code);
                assert_eq!(meta.warm() >> 10, u16::from(result));
            }
        }
        assert_eq!(game("65535", "65534", "null").meta.average(), 65535);
        Ok(())
    }

    #[test]
    fn cuts_exclude_missing_ratings_and_include_threshold_ties() {
        let cuts = rating_cuts([3500, 3000, 2300, 2300, 1, 0, 0]);
        assert_eq!(cuts.len(), 3001);
        for (threshold, expected) in [(0, 5), (1, 5), (2, 4), (2300, 4), (2301, 2), (3000, 2)] {
            assert_eq!(cuts[threshold], expected);
        }
    }

    #[test]
    fn remaps_players_and_resorts_date_ties_preserving_color() -> Result<()> {
        let mut postings = [1, BLACK | 0, 0, BLACK | 2, 3];
        let dates = [20201100, 20201100, 20201200, 0];
        remap_player(&mut postings, &[1, 0, 2, 3], |id| dates[id as usize])?;
        assert_eq!(postings, [BLACK | 2, BLACK | 1, 1, 0, 3]);
        Ok(())
    }

    #[test]
    fn game_blocks_round_trip_with_partial_final_block() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let rows: Vec<_> = (0..BLOCK + 1)
            .map(|id| format!(r#"["W{id}","B",2200,null,"1-0","2020",null,null,null,null,null,null,null,null,"e4"]"#))
            .collect();
        write_blocks(temp.path(), rows.len(), |id| &rows[rows.len() - 1 - id])?;
        let store = Store::open_version(temp.path(), 4)?;
        assert_eq!(store.games, rows.len());
        for block in 0..2 {
            let data = RawBlock::read(&store, block)?;
            for id in block * BLOCK..rows.len().min((block + 1) * BLOCK) {
                assert_eq!(data.line(id % BLOCK), rows[rows.len() - 1 - id]);
            }
        }
        Ok(())
    }

    #[test]
    fn warm_and_cold_postings_use_new_ids_in_both_modes() -> Result<()> {
        use crate::{
            games::replay,
            layout::{ColdReader, PageReader},
        };
        let temp = tempfile::tempdir()?;
        let old_rows = [
            r#"["W","B",1800,null,"1-0","2010",null,null,null,null,null,null,null,null,"e4 e5"]"#,
            r#"["W","B",2500,null,"0-1","2020",null,null,null,null,null,null,null,null,"e4 c5"]"#,
            r#"["W","B",2000,null,"1/2-1/2","2015",null,null,null,null,null,null,null,null,"d4"]"#,
        ];
        let game_dir = temp.path().join("games");
        fs::create_dir(&game_dir)?;
        let games = old_rows
            .into_iter()
            .map(parse_game)
            .collect::<Result<Vec<_>>>()?;
        let order = strength_order(&games);
        assert_eq!(order, [1, 2, 0]);
        write_blocks(&game_dir, games.len(), |id| old_rows[order[id] as usize])?;
        let store = Store::open_version(&game_dir, 4)?;
        let keys = |line| {
            let mut keys = Vec::new();
            replay(line, |_, _, _, key| keys.push(key));
            keys
        };
        let positions = keys("e4 c5");
        let packed: Vec<_> = order
            .iter()
            .map(|&old| games[old as usize].meta.warm())
            .collect();
        for warm_meta in [false, true] {
            let out = tempfile::tempdir_in(temp.path())?;
            let stats = write_index(
                &store,
                out.path(),
                store.games,
                false,
                warm_meta.then_some(&packed),
            )?;
            let page = PageReader::open_release(
                out.path(),
                stats["maxWarmPageBytes"].as_u64().unwrap() as usize,
            )?;
            let (ids, meta) = page.lookup_record(positions[1], warm_meta)?;
            assert_eq!(ids, [0, 2]);
            if warm_meta {
                assert_eq!(meta, [packed[0], packed[2]]);
            } else {
                assert!(meta.is_empty());
            }
            let cold = ColdReader::open(out.path())?;
            assert_eq!(cold.candidates(positions[2])?, [0]);
            assert_eq!(cold.candidates(keys("d4")[1])?, [1]);
            assert_eq!(cold.candidates(keys("e4 e5")[2])?, [2]);
        }
        Ok(())
    }
}
