use std::{
    fs::File,
    io::{BufWriter, Write},
    os::unix::fs::FileExt,
    path::Path,
};

use anyhow::{Context, Result, ensure};

use crate::layout::{decode_postings, encode_postings};

pub const INLINE_LIMIT: usize = 512;
pub const PREVIEW: usize = 20;
pub const BLOCK: usize = 256;
// With at most 2^31 games, the root has at most 4096 entries (53,248 bytes).
const GROUP: usize = 2048;
const ENTRY: usize = 13;
pub const READ_LIMIT: usize = 64 * 1024;

pub fn pack(year: u16, result: u8) -> u16 {
    let year = if year == 0 {
        0
    } else {
        year.clamp(1401, 2423) - 1400
    };
    year | (u16::from(result) << 10)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Zone {
    min: u16,
    max: u16,
    results: u8,
}

impl Zone {
    const EMPTY: Self = Self {
        min: u16::MAX,
        max: 0,
        results: 0,
    };

    fn merge(self, other: Self) -> Self {
        Self {
            min: self.min.min(other.min),
            max: self.max.max(other.max),
            results: self.results | other.results,
        }
    }

    fn posting(self, packed: u16) -> Self {
        let year = packed & 1023;
        self.merge(Self {
            min: year,
            max: year,
            results: 1 << ((packed >> 10) & 3),
        })
    }
}

#[derive(Clone, Copy)]
struct Entry {
    first: u32,
    offset: u32,
    zone: Zone,
}

impl Entry {
    fn bytes(self) -> [u8; ENTRY] {
        let mut bytes = [0; ENTRY];
        bytes[..4].copy_from_slice(&self.first.to_le_bytes());
        bytes[4..8].copy_from_slice(&self.offset.to_le_bytes());
        bytes[8..10].copy_from_slice(&self.zone.min.to_le_bytes());
        bytes[10..12].copy_from_slice(&self.zone.max.to_le_bytes());
        bytes[12] = self.zone.results;
        bytes
    }

    fn decode(bytes: &[u8]) -> Self {
        Self {
            first: u32::from_le_bytes(bytes[..4].try_into().unwrap()),
            offset: u32::from_le_bytes(bytes[4..8].try_into().unwrap()),
            zone: Zone {
                min: u16::from_le_bytes(bytes[8..10].try_into().unwrap()),
                max: u16::from_le_bytes(bytes[10..12].try_into().unwrap()),
                results: bytes[12],
            },
        }
    }
}

pub struct Writer {
    file: BufWriter<File>,
    offset: u64,
    pub max_read: usize,
    pub lists: usize,
}

impl Writer {
    pub fn create(dir: &Path) -> Result<Self> {
        Ok(Self {
            file: BufWriter::new(File::create(dir.join("warm-large.bin"))?),
            offset: 0,
            max_read: 0,
            lists: 0,
        })
    }

    pub fn write(&mut self, postings: &[(u64, u32)], meta: Option<&[u16]>) -> Result<(u64, u32)> {
        let groups = postings.len().div_ceil(BLOCK * GROUP);
        let root_bytes = if groups > 1 { groups * ENTRY } else { 0 };
        let mut region = vec![0; root_bytes];
        self.max_read = self.max_read.max(root_bytes);
        for (group_index, group) in postings.chunks(BLOCK * GROUP).enumerate() {
            let leaf_start = region.len();
            let leaf_bytes = group.len().div_ceil(BLOCK) * ENTRY;
            region.resize(leaf_start + leaf_bytes, 0);
            self.max_read = self.max_read.max(leaf_bytes);
            let mut group_zone = Zone::EMPTY;
            for (block_index, block) in group.chunks(BLOCK).enumerate() {
                let zone = if let Some(meta) = meta {
                    block.iter().fold(Zone::EMPTY, |zone, &(_, id)| {
                        zone.posting(meta[id as usize])
                    })
                } else {
                    Zone::EMPTY
                };
                let entry = Entry {
                    first: block[0].1,
                    offset: region.len().try_into()?,
                    zone,
                };
                let slot = leaf_start + block_index * ENTRY;
                region[slot..slot + ENTRY].copy_from_slice(&entry.bytes());
                encode_postings(block, meta, &mut region);
                self.max_read = self.max_read.max(region.len() - entry.offset as usize);
                group_zone = group_zone.merge(zone);
            }
            if groups > 1 {
                let entry = Entry {
                    first: group[0].1,
                    offset: leaf_start.try_into()?,
                    zone: group_zone,
                };
                let slot = group_index * ENTRY;
                region[slot..slot + ENTRY].copy_from_slice(&entry.bytes());
            }
        }
        ensure!(
            self.max_read <= READ_LIMIT,
            "large posting read exceeds limit"
        );
        let length = u32::try_from(region.len())?;
        let start = self.offset;
        self.file.write_all(&region)?;
        self.offset += u64::from(length);
        self.lists += 1;
        Ok((start, length))
    }

    pub fn finish(&mut self) -> Result<()> {
        Ok(self.file.flush()?)
    }
}

pub struct Reader {
    file: File,
    end: u64,
}

impl Reader {
    pub fn open(dir: &Path) -> Result<Self> {
        let file = File::open(dir.join("warm-large.bin"))?;
        let end = file.metadata()?.len();
        Ok(Self { file, end })
    }

    fn read(&self, base: u64, start: u32, end: u32, limit: u32) -> Result<Vec<u8>> {
        ensure!(
            start < end && end <= limit && end - start <= READ_LIMIT as u32,
            "invalid warm-large range"
        );
        let mut bytes = vec![0; (end - start) as usize];
        self.file
            .read_exact_at(&mut bytes, base + u64::from(start))?;
        Ok(bytes)
    }

    fn table(&self, base: u64, start: u32, entries: usize, limit: u32) -> Result<Vec<Entry>> {
        let end = start
            .checked_add((entries * ENTRY).try_into()?)
            .context("skip table overflow")?;
        let bytes = self.read(base, start, end, limit)?;
        let table: Vec<_> = bytes.chunks_exact(ENTRY).map(Entry::decode).collect();
        ensure!(
            table[0].offset == end
                && table.windows(2).all(|pair| {
                    pair[0].first < pair[1].first && pair[0].offset < pair[1].offset
                }),
            "invalid skip table order"
        );
        Ok(table)
    }

    pub fn postings(
        &self,
        base: u64,
        length: u32,
        count: usize,
        meta: bool,
    ) -> Result<(Vec<u32>, Vec<u16>)> {
        ensure!(
            count > INLINE_LIMIT
                && count <= 1 << 31
                && base
                    .checked_add(u64::from(length))
                    .is_some_and(|end| end <= self.end),
            "invalid warm-large pointer"
        );
        let groups = count.div_ceil(BLOCK * GROUP);
        let root = if groups > 1 {
            self.table(base, 0, groups, length)?
        } else {
            Vec::new()
        };
        let mut ids = Vec::with_capacity(count);
        let mut packed = Vec::new();
        for group in 0..groups {
            let start = root.get(group).map_or(0, |entry| entry.offset);
            let end = root.get(group + 1).map_or(length, |entry| entry.offset);
            let postings = (count - group * BLOCK * GROUP).min(BLOCK * GROUP);
            let leaf = self.table(base, start, postings.div_ceil(BLOCK), end)?;
            let mut group_zone = Zone::EMPTY;
            for (block, entry) in leaf.iter().enumerate() {
                let block_end = leaf.get(block + 1).map_or(end, |next| next.offset);
                let bytes = self.read(base, entry.offset, block_end, end)?;
                let mut input = bytes.as_slice();
                let (block_ids, block_meta) =
                    decode_postings(&mut input, (postings - block * BLOCK).min(BLOCK), meta)?;
                let zone = block_meta
                    .iter()
                    .fold(Zone::EMPTY, |zone, &meta| zone.posting(meta));
                ensure!(
                    input.is_empty()
                        && block_ids[0] == entry.first
                        && zone == entry.zone
                        && ids.last().is_none_or(|id| *id < entry.first),
                    "invalid warm-large block"
                );
                ids.extend(block_ids);
                packed.extend(block_meta);
                group_zone = group_zone.merge(zone);
            }
            if let Some(entry) = root.get(group) {
                ensure!(
                    entry.first == leaf[0].first && entry.zone == group_zone,
                    "invalid warm-large group"
                );
            }
        }
        Ok((ids, packed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::layout::{PageReader, Pages};

    #[test]
    fn inline_limit_preview_and_partial_block() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut pages = Pages::create(dir.path(), "warm")?;
        pages.large = Some(Writer::create(dir.path())?);
        let rows: Vec<_> = (0..769).map(|id| (0, id * 130)).collect();
        let meta: Vec<_> = (0..=rows.last().unwrap().1)
            .map(|id| pack(2000 + (id % 30) as u16, (id % 3) as u8))
            .collect();
        let counts = [511, 512, 513, 768, 769];
        for (key, count) in counts.into_iter().enumerate() {
            pages.write(key as u64, &rows[..count], Some(&meta))?;
        }
        pages.finish()?;
        assert_eq!(pages.large.as_ref().unwrap().lists, 3);
        let reader = PageReader::open_release(dir.path(), pages.max_page)?;
        for (key, count) in counts.into_iter().enumerate() {
            let (ids, packed) = reader.lookup_record(key as u64, true)?;
            assert_eq!(
                ids,
                rows[..count].iter().map(|row| row.1).collect::<Vec<_>>()
            );
            assert_eq!(
                packed,
                ids.iter().map(|&id| meta[id as usize]).collect::<Vec<_>>()
            );
        }
        // The large record's inline preview can be decoded without opening the spill file.
        let bytes = std::fs::read(dir.path().join("warm.bin"))?;
        let mut input = bytes.as_slice();
        for count in [511, 512, 513] {
            crate::layout::read_varint(&mut input)?;
            assert_eq!(crate::layout::read_varint(&mut input)?, count);
            let inline = if count > 512 { PREVIEW } else { count as usize };
            let (ids, packed) = decode_postings(&mut input, inline, true)?;
            assert_eq!(
                ids,
                rows[..inline].iter().map(|row| row.1).collect::<Vec<_>>()
            );
            assert_eq!(
                packed,
                ids.iter().map(|&id| meta[id as usize]).collect::<Vec<_>>()
            );
        }
        Ok(())
    }

    #[test]
    fn large_list_without_metadata() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut writer = Writer::create(dir.path())?;
        let rows: Vec<_> = (0..513).map(|id| (0, id * 500)).collect();
        let (base, length) = writer.write(&rows, None)?;
        writer.finish()?;
        let reader = Reader::open(dir.path())?;
        let leaf = reader.table(base, 0, 3, length)?;
        assert!(leaf.iter().all(|entry| entry.zone == Zone::EMPTY));
        let (ids, packed) = reader.postings(base, length, rows.len(), false)?;
        assert_eq!(ids, rows.iter().map(|row| row.1).collect::<Vec<_>>());
        assert!(packed.is_empty());
        Ok(())
    }

    #[test]
    fn two_levels_support_id_jumps_and_prune_years_and_results() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut writer = Writer::create(dir.path())?;
        let split = GROUP * BLOCK;
        let rows: Vec<_> = (0..split as u32 + BLOCK as u32 + 1)
            .map(|id| (0, id * 2))
            .collect();
        let meta: Vec<_> = (0..2 * rows.len())
            .map(|id| match id / 2 {
                id if id < split => pack(1999, 0),
                id if id < split + BLOCK => pack(2024, 1),
                _ => pack(2020, 2),
            })
            .collect();
        let (base, length) = writer.write(&rows, Some(&meta))?;
        writer.finish()?;
        assert_eq!(writer.max_read, GROUP * ENTRY);
        let reader = Reader::open(dir.path())?;
        let root = reader.table(base, 0, 2, length)?;
        let (ids, _) = reader.postings(base, length, rows.len(), true)?;
        for cursor in [0, 1, (split * 2 - 1) as u32, (split * 2) as u32, u32::MAX] {
            let group = root
                .partition_point(|entry| entry.first <= cursor)
                .saturating_sub(1);
            let end = root.get(group + 1).map_or(length, |next| next.offset);
            let leaf = reader.table(
                base,
                root[group].offset,
                if group == 0 { GROUP } else { 2 },
                end,
            )?;
            let block = leaf
                .partition_point(|entry| entry.first <= cursor)
                .saturating_sub(1);
            let expected = ids.partition_point(|&id| id <= cursor).saturating_sub(1);
            assert_eq!(leaf[block].first, ids[expected / BLOCK * BLOCK]);
        }
        for (min, max, mask) in [(624, 624, 2), (620, 624, 4), (0, 1023, 1), (610, 611, 7)] {
            let could_match =
                |zone: Zone| zone.min <= max && zone.max >= min && zone.results & mask != 0;
            let matches = |packed: u16| {
                (min..=max).contains(&(packed & 1023)) && (mask & (1 << (packed >> 10))) != 0
            };
            let mut result = Vec::new();
            for (group, entry) in root
                .iter()
                .enumerate()
                .filter(|(_, entry)| could_match(entry.zone))
            {
                let end = root.get(group + 1).map_or(length, |next| next.offset);
                let leaf =
                    reader.table(base, entry.offset, if group == 0 { GROUP } else { 2 }, end)?;
                for (block, entry) in leaf
                    .iter()
                    .enumerate()
                    .filter(|(_, entry)| could_match(entry.zone))
                {
                    let block_end = leaf.get(block + 1).map_or(end, |next| next.offset);
                    let bytes = reader.read(base, entry.offset, block_end, end)?;
                    let count = (rows.len() - (group * GROUP + block) * BLOCK).min(BLOCK);
                    let (ids, packed) = decode_postings(&mut bytes.as_slice(), count, true)?;
                    result.extend(
                        ids.into_iter()
                            .zip(packed)
                            .filter(|&(_, p)| matches(p))
                            .map(|(id, _)| id),
                    );
                }
            }
            let expected: Vec<_> = ids
                .iter()
                .copied()
                .filter(|&id| matches(meta[id as usize]))
                .collect();
            assert_eq!(result, expected);
        }
        Ok(())
    }
}
