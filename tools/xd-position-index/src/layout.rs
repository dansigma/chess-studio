use std::{
    fs::{self, File},
    io::{BufWriter, Write},
    os::unix::fs::FileExt,
    path::Path,
};

use anyhow::{Result, ensure};

pub const COLD_BUCKETS: usize = 1 << 16;
const PAGE_BYTES: usize = 16 * 1024;

fn varint(mut n: u64, out: &mut Vec<u8>) {
    while n >= 128 {
        out.push(n as u8 | 128);
        n >>= 7;
    }
    out.push(n as u8);
}

pub(crate) fn read_varint(input: &mut &[u8]) -> Result<u64> {
    let mut n = 0;
    for shift in (0..64).step_by(7) {
        let b = input
            .split_off_first()
            .ok_or_else(|| anyhow::anyhow!("truncated varint"))?;
        ensure!(shift != 63 || *b <= 1, "varint overflow");
        n |= u64::from(b & 127) << shift;
        if b & 128 == 0 {
            return Ok(n);
        }
    }
    unreachable!()
}

pub struct Pages {
    file: BufWriter<File>,
    index: BufWriter<File>,
    offset: u64,
    last_key: u64,
    page: Vec<u8>,
    record: Vec<u8>,
    pub max_page: usize,
}

impl Pages {
    pub fn create(dir: &Path, name: &str) -> Result<Self> {
        Ok(Self {
            file: BufWriter::new(File::create(dir.join(format!("{name}.bin")))?),
            index: BufWriter::new(File::create(dir.join(format!("{name}.idx")))?),
            offset: 0,
            last_key: 0,
            page: Vec::new(),
            record: Vec::new(),
            max_page: 0,
        })
    }

    pub fn write(
        &mut self,
        key: u64,
        postings: &[(u64, u32)],
        metadata: Option<&[u16]>,
    ) -> Result<()> {
        self.record.clear();
        varint(postings.len() as u64, &mut self.record);
        let mut prev_id = 0;
        for &(_, id) in postings {
            varint(u64::from(id - prev_id), &mut self.record);
            prev_id = id;
            if let Some(metadata) = metadata {
                self.record
                    .extend_from_slice(&metadata[id as usize].to_le_bytes());
            }
        }
        let delta = key - self.last_key;
        if !self.page.is_empty()
            && self.page.len() + self.record.len() + delta.max(1).ilog2().div_euclid(7) as usize + 1
                > PAGE_BYTES
        {
            self.flush_page()?;
        }
        if self.page.is_empty() {
            self.index.write_all(&key.to_le_bytes())?;
            self.index.write_all(&self.offset.to_le_bytes())?;
        }
        varint(if self.page.is_empty() { 0 } else { delta }, &mut self.page);
        self.page.extend_from_slice(&self.record);
        self.last_key = key;
        Ok(())
    }

    fn flush_page(&mut self) -> Result<()> {
        self.file.write_all(&self.page)?;
        self.offset += self.page.len() as u64;
        self.max_page = self.max_page.max(self.page.len());
        self.page.clear();
        Ok(())
    }

    pub fn finish(&mut self) -> Result<()> {
        self.flush_page()?;
        self.file.flush()?;
        self.index.flush()?;
        Ok(())
    }
}

pub struct PageReader {
    file: File,
    index: Vec<(u64, u64)>,
    end: u64,
}

impl PageReader {
    pub fn open(dir: &Path, name: &str) -> Result<Self> {
        let file = File::open(dir.join(format!("{name}.bin")))?;
        let end = file.metadata()?.len();
        let bytes = fs::read(dir.join(format!("{name}.idx")))?;
        ensure!(bytes.len().is_multiple_of(16), "invalid page index");
        let index = bytes
            .chunks_exact(16)
            .map(|b| {
                (
                    u64::from_le_bytes(b[..8].try_into().unwrap()),
                    u64::from_le_bytes(b[8..].try_into().unwrap()),
                )
            })
            .collect();
        Ok(Self { file, index, end })
    }

    pub fn lookup(&self, key: u64) -> Result<Vec<u32>> {
        Ok(self.lookup_record(key, false)?.0)
    }

    pub fn lookup_record(&self, key: u64, warm_meta: bool) -> Result<(Vec<u32>, Vec<u16>)> {
        let next = self.index.partition_point(|(first, _)| *first <= key);
        if next == 0 {
            return Ok((Vec::new(), Vec::new()));
        }
        let (mut current, start) = self.index[next - 1];
        let end = self.index.get(next).map_or(self.end, |&(_, offset)| offset);
        let mut bytes = vec![0; (end - start).try_into()?];
        self.file.read_exact_at(&mut bytes, start)?;
        let mut input = bytes.as_slice();
        while !input.is_empty() {
            current += read_varint(&mut input)?;
            if current > key {
                break;
            }
            let count = read_varint(&mut input)?;
            let mut ids = Vec::new();
            let mut metadata = Vec::new();
            let mut id = 0u32;
            for _ in 0..count {
                let delta = u32::try_from(read_varint(&mut input)?)?;
                id = id
                    .checked_add(delta)
                    .ok_or_else(|| anyhow::anyhow!("game ID overflow"))?;
                let packed = if warm_meta {
                    let bytes = input
                        .split_off(..2)
                        .ok_or_else(|| anyhow::anyhow!("truncated warm metadata"))?;
                    Some(u16::from_le_bytes([bytes[0], bytes[1]]))
                } else {
                    None
                };
                if current == key {
                    ids.push(id);
                    metadata.extend(packed);
                }
            }
            if current == key {
                return Ok((ids, metadata));
            }
        }
        Ok((Vec::new(), Vec::new()))
    }
}

pub struct Cold {
    file: BufWriter<File>,
    index: BufWriter<File>,
    offset: u64,
    id_bytes: usize,
    counts: [u32; 256],
    records: Vec<u8>,
    header: Vec<u8>,
    pub max_bucket: usize,
}

impl Cold {
    pub fn create(dir: &Path, id_bytes: usize) -> Result<Self> {
        let mut index = BufWriter::new(File::create(dir.join("cold.idx"))?);
        index.write_all(&[id_bytes as u8])?;
        Ok(Self {
            file: BufWriter::new(File::create(dir.join("cold.bin"))?),
            index,
            offset: 0,
            id_bytes,
            counts: [0; 256],
            records: Vec::new(),
            header: Vec::new(),
            max_bucket: 0,
        })
    }

    pub fn write(&mut self, key: u64, id: u32) {
        self.counts[(key >> 40) as u8 as usize] += 1;
        let prefix = (key >> 16).to_le_bytes();
        self.records.extend_from_slice(&prefix[..3]);
        self.records
            .extend_from_slice(&id.to_le_bytes()[..self.id_bytes]);
    }

    pub fn finish_bucket(&mut self) -> Result<()> {
        self.index.write_all(&self.offset.to_le_bytes())?;
        if self.records.is_empty() {
            return Ok(());
        }
        self.header.clear();
        for n in self.counts {
            varint(u64::from(n), &mut self.header);
        }
        self.file.write_all(&self.header)?;
        self.file.write_all(&self.records)?;
        let size = self.header.len() + self.records.len();
        self.max_bucket = self.max_bucket.max(size);
        self.offset += size as u64;
        self.counts.fill(0);
        self.records.clear();
        Ok(())
    }

    pub fn finish(&mut self) -> Result<()> {
        self.index.write_all(&self.offset.to_le_bytes())?;
        self.file.flush()?;
        self.index.flush()?;
        Ok(())
    }
}

pub struct ColdReader {
    file: File,
    offsets: Vec<u64>,
    id_bytes: usize,
}

impl ColdReader {
    pub fn open(dir: &Path) -> Result<Self> {
        let bytes = fs::read(dir.join("cold.idx"))?;
        ensure!(
            bytes.len() == 1 + (COLD_BUCKETS + 1) * 8 && matches!(bytes[0], 3 | 4),
            "invalid cold index"
        );
        let offsets = bytes[1..]
            .chunks_exact(8)
            .map(|b| u64::from_le_bytes(b.try_into().unwrap()))
            .collect();
        Ok(Self {
            file: File::open(dir.join("cold.bin"))?,
            offsets,
            id_bytes: usize::from(bytes[0]),
        })
    }

    pub fn candidates(&self, key: u64) -> Result<Vec<u32>> {
        let bucket = (key >> 48) as usize;
        let sub = (key >> 40) as u8 as usize;
        let (start, end) = (self.offsets[bucket], self.offsets[bucket + 1]);
        if start == end {
            return Ok(Vec::new());
        }
        let mut bytes = vec![0; (end - start).try_into()?];
        self.file.read_exact_at(&mut bytes, start)?;
        let mut input = bytes.as_slice();
        let mut skip = 0;
        let mut count = 0;
        for i in 0..256 {
            let n = usize::try_from(read_varint(&mut input)?)?;
            if i < sub {
                skip += n;
            } else if i == sub {
                count = n;
            }
        }
        let width = 3 + self.id_bytes;
        let suffix = (key >> 16).to_le_bytes();
        let records = input
            .get(skip * width..(skip + count) * width)
            .ok_or_else(|| anyhow::anyhow!("truncated cold bucket"))?;
        let mut candidates = Vec::new();
        for record in records.chunks_exact(width) {
            if record[..3] == suffix[..3] {
                let mut id = [0; 4];
                id[..self.id_bytes].copy_from_slice(&record[3..]);
                candidates.push(u32::from_le_bytes(id));
            }
        }
        candidates.sort_unstable();
        candidates.dedup();
        Ok(candidates)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{games::replay, verify::reaches};

    #[test]
    fn delta_pages_round_trip_keys_ids_and_oversized_postings() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut writer = Pages::create(dir.path(), "all")?;
        let large: Vec<_> = (0..20_000).map(|id| (1_000, id)).collect();
        writer.write(0, &[(0, 4), (0, 4000)], None)?;
        writer.write(254, &[(254, 0), (254, 555)], None)?;
        writer.write(1_000, &large, None)?;
        writer.write(u64::MAX, &[(u64::MAX, u32::MAX)], None)?;
        writer.finish()?;
        assert!(writer.max_page > PAGE_BYTES);
        let reader = PageReader::open(dir.path(), "all")?;
        assert_eq!(reader.lookup(0)?, [4, 4000]);
        assert_eq!(reader.lookup(254)?, [0, 555]);
        assert_eq!(reader.lookup(1_000)?, (0..20_000).collect::<Vec<_>>());
        assert!(reader.lookup(2)?.is_empty());
        assert_eq!(reader.lookup(u64::MAX)?, [u32::MAX]);
        Ok(())
    }

    #[test]
    fn cold_range_exposes_collisions_for_replay_to_remove() -> Result<()> {
        let mut position = None;
        replay("e4", |ply, _, epd, key| {
            if ply == 1 {
                position = Some((epd.to_vec(), key));
            }
        });
        let (epd, key) = position.unwrap();
        for (width, id) in [(3, 0xabcdef), (4, u32::MAX)] {
            let dir = tempfile::tempdir()?;
            let mut writer = Cold::create(dir.path(), width)?;
            for bucket in 0..COLD_BUCKETS {
                if bucket == (key >> 48) as usize {
                    // Both records have the same 48 stored bits.
                    writer.write(key, id);
                    writer.write(key ^ 1, 1);
                }
                writer.finish_bucket()?;
            }
            writer.finish()?;
            let reader = ColdReader::open(dir.path())?;
            let candidates = reader.candidates(key)?;
            assert_eq!(candidates, [1, id]);
            let verified: Vec<_> = candidates
                .into_iter()
                .filter(|&candidate| reaches(if candidate == id { "e4" } else { "d4" }, key, &epd))
                .collect();
            assert_eq!(verified, [id]);
            assert!(reader.candidates(key ^ (1 << 16))?.is_empty());
            assert!(reader.candidates(key ^ (1 << 48))?.is_empty());
        }
        Ok(())
    }
}
