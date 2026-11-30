use std::{
    fs::{self, File},
    io::{BufWriter, Read, Write},
    os::unix::fs::FileExt,
    path::Path,
};

use anyhow::{Context, Result, ensure};
use flate2::{Compression, read::DeflateDecoder, write::DeflateEncoder};
use rayon::prelude::*;
use serde::{
    Deserializer,
    de::{IgnoredAny, SeqAccess, Visitor},
};
use shakmaty::{
    CastlingMode, Chess, EnPassantMode, Move, Position, Role,
    fen::{Epd, Fen},
    san::San,
    uci::UciMove,
};

pub const BLOCK: usize = 256;

pub struct Store {
    file: File,
    offsets: Vec<u64>,
    pub games: usize,
}

impl Store {
    pub fn open(dir: &Path) -> Result<Self> {
        Self::open_version(dir, 3)
    }

    pub fn open_version(dir: &Path, version: usize) -> Result<Self> {
        let bytes = fs::read(dir.join("games.idx"))?;
        ensure!(
            bytes.len() >= 28 && &bytes[..4] == b"XDGI",
            "invalid games.idx header"
        );
        let field = |at| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
        ensure!(
            field(4) == version && field(8) == BLOCK,
            "expected v{version} games and {BLOCK} games per block"
        );
        let games = field(12);
        let blocks = field(16);
        ensure!(
            games > 0 && blocks == games.div_ceil(BLOCK) && bytes.len() == 20 + (blocks + 1) * 8,
            "invalid block count"
        );
        let offsets: Vec<_> = bytes[20..]
            .chunks_exact(8)
            .map(|b| u64::from_le_bytes(b.try_into().unwrap()))
            .collect();
        let file = File::open(dir.join("games.bin"))?;
        ensure!(
            offsets[0] == 0
                && offsets[blocks] == file.metadata()?.len()
                && offsets.windows(2).all(|w| w[0] < w[1]),
            "invalid games.bin offsets"
        );
        Ok(Self {
            file,
            offsets,
            games,
        })
    }

    pub fn raw_block(&self, block: usize) -> Result<String> {
        ensure!(
            block < self.offsets.len() - 1,
            "game block out of range: {block}"
        );
        let start = self.offsets[block];
        let mut bytes = vec![0; (self.offsets[block + 1] - start).try_into()?];
        self.file.read_exact_at(&mut bytes, start)?;
        let mut text = String::new();
        DeflateDecoder::new(bytes.as_slice()).read_to_string(&mut text)?;
        Ok(text)
    }

    pub fn block(&self, block: usize) -> Result<Vec<String>> {
        let text = self.raw_block(block)?;
        let moves: Vec<_> = text
            .lines()
            .map(|line| serde_json::Deserializer::from_str(line).deserialize_seq(Moves))
            .collect::<Result<_, _>>()
            .with_context(|| format!("decode game block {block}"))?;
        ensure!(
            moves.len() == BLOCK.min(self.games - block * BLOCK),
            "wrong line count in block {block}"
        );
        Ok(moves)
    }

    pub fn selection(&self, count: usize) -> Result<Vec<(usize, usize)>> {
        ensure!(
            (1..=self.games).contains(&count),
            "game count must be between 1 and {}",
            self.games
        );
        let selected = count.div_ceil(BLOCK);
        let available = self.games.div_ceil(BLOCK);
        Ok((0..selected)
            .map(|i| {
                let block = i * available / selected;
                (block, BLOCK.min(count - i * BLOCK))
            })
            .collect())
    }
}

pub fn write_blocks<'a>(
    dir: &Path,
    games: usize,
    line: impl Fn(usize) -> &'a str + Sync,
) -> Result<()> {
    let mut data = BufWriter::new(File::create(dir.join("games.bin"))?);
    let mut index = BufWriter::new(File::create(dir.join("games.idx"))?);
    let blocks = games.div_ceil(BLOCK);
    index.write_all(b"XDGI")?;
    for field in [4, BLOCK, games, blocks] {
        index.write_all(&u32::try_from(field)?.to_le_bytes())?;
    }
    let mut offset = 0u64;
    index.write_all(&offset.to_le_bytes())?;
    for first in (0..blocks).step_by(crate::BATCH_BLOCKS) {
        let compressed: Vec<_> = (first..blocks.min(first + crate::BATCH_BLOCKS))
            .into_par_iter()
            .map(|block| {
                let start = block * BLOCK;
                let mut raw = String::new();
                for id in start..games.min(start + BLOCK) {
                    if id != start {
                        raw.push('\n');
                    }
                    raw.push_str(line(id));
                }
                let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
                encoder.write_all(raw.as_bytes())?;
                encoder.finish()
            })
            .collect::<Result<_, _>>()?;
        for bytes in compressed {
            data.write_all(&bytes)?;
            offset += bytes.len() as u64;
            index.write_all(&offset.to_le_bytes())?;
        }
    }
    data.flush()?;
    index.flush()?;
    Ok(())
}

struct Moves;

impl<'de> Visitor<'de> for Moves {
    type Value = String;

    fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("a v3 game array with SAN at field 15")
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<String, A::Error> {
        for index in 0..14 {
            seq.next_element::<IgnoredAny>()?
                .ok_or_else(|| serde::de::Error::invalid_length(index, &self))?;
        }
        let moves = seq
            .next_element()?
            .ok_or_else(|| serde::de::Error::invalid_length(14, &self))?;
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        Ok(moves)
    }
}

pub fn replay(moves: &str, mut visit: impl FnMut(usize, &Chess, &[u8], u64)) -> bool {
    replay_positions(moves, |ply, board, fen, key, _| visit(ply, board, fen, key))
}

/// Visit every reached position, with its first legal continuation if any.
fn replay_positions(
    moves: &str,
    mut visit: impl FnMut(usize, &Chess, &[u8], u64, Option<Move>),
) -> bool {
    let mut board = Chess::default();
    let mut fen = Vec::with_capacity(96);
    let mut sans = moves.split_ascii_whitespace();
    let mut ply = 0;
    loop {
        let san = sans.next();
        let next = san.and_then(|san| parse_move(&board, san));
        fen.clear();
        Epd::from_position(&board, EnPassantMode::Legal).append_ascii_to(&mut fen);
        visit(ply, &board, &fen, key(&fen), next);
        match next {
            Some(mv) => board.play_unchecked(mv),
            None => return san.is_none(),
        }
        ply += 1;
    }
}

pub fn replay_tree(moves: &str, mut visit: impl FnMut(u64, u16)) -> bool {
    replay_positions(moves, |_, _, _, key, next| {
        let code = match next.map(UciMove::from_standard) {
            Some(UciMove::Normal {
                from,
                to,
                promotion,
            }) => {
                let promotion = match promotion {
                    None => 0,
                    Some(Role::Knight) => 1,
                    Some(Role::Bishop) => 2,
                    Some(Role::Rook) => 3,
                    Some(Role::Queen) => 4,
                    _ => unreachable!("invalid promotion"),
                };
                u16::from(from) | (u16::from(to) << 6) | (promotion << 12)
            }
            None => 0,
            _ => unreachable!("standard chess move expected"),
        };
        visit(key, code);
    })
}

fn parse_move(board: &Chess, san: &str) -> Option<Move> {
    san.parse::<San>().ok()?.to_move(board).ok()
}

fn play(board: &mut Chess, san: &str) -> bool {
    let Some(mv) = parse_move(board, san) else {
        return false;
    };
    board.play_unchecked(mv);
    true
}

pub fn key(epd: &[u8]) -> u64 {
    epd.iter().fold(0xcbf29ce484222325, |hash, &byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3)
    })
}

pub fn check_fixture(path: &Path) -> Result<usize> {
    use std::io::{BufRead, BufReader};
    let mut count = 0;
    for row in BufReader::new(File::open(path)?).lines() {
        let (before, san, after, expected): (String, String, String, String) =
            serde_json::from_str(&row?).with_context(|| format!("fixture row {}", count + 1))?;
        let mut board: Chess = before
            .parse::<Fen>()?
            .into_position(CastlingMode::Standard)?;
        if !san.is_empty() {
            ensure!(
                play(&mut board, &san),
                "fixture row {}: invalid SAN {san}",
                count + 1
            );
        }
        let epd = Epd::from_position(&board, EnPassantMode::Legal).to_string();
        let expected_epd = after.rsplitn(3, ' ').nth(2).context("expected full FEN")?;
        ensure!(
            epd == expected_epd && key(epd.as_bytes()) == expected.parse::<u64>()?,
            "fixture row {}: {before} [{san}] produced {epd}, expected {expected_epd} / {expected}",
            count + 1
        );
        count += 1;
    }
    ensure!(count > 0, "empty fixture");
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tree_codes_use_standard_castling_promotion_and_terminal_moves() {
        let codes = |sans| {
            let mut codes = Vec::new();
            replay_tree(sans, |_, code| codes.push(code));
            codes
        };
        let castle = codes("e4 e5 Nf3 Nc6 Bc4 Bc5 O-O");
        assert_eq!(&castle[6..], &[4 | (6 << 6), 0]); // e1g1
        let promote = codes("a4 h5 a5 h4 a6 h3 axb7 hxg2 bxa8=N");
        assert_eq!(&promote[8..], &[49 | (56 << 6) | (1 << 12), 0]); // b7a8n
        assert_eq!(codes("e4 Qh8"), [12 | (28 << 6), 0]);
    }

    #[test]
    fn reads_san_from_the_v3_moves_field() {
        let row = r#"["White","Black",2200,2201,"1-0",null,null,null,null,"B45",null,null,null,null,"e4 c5","B45","Sicilian Defense"]"#;
        let moves = serde_json::Deserializer::from_str(row)
            .deserialize_seq(Moves)
            .unwrap();
        assert_eq!(moves, "e4 c5");

        let mut positions = Vec::new();
        assert!(!replay("e4 c5 Qh8 Nf3", |_, _, fen, _| positions.push(fen.to_vec())));
        assert_eq!(positions.len(), 3);
        assert_eq!(
            positions[0],
            b"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"
        );
        assert_eq!(
            positions[2],
            b"rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -"
        );
    }
}
