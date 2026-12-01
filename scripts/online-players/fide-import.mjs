export const FIDE_UPSERT_BATCH_SIZE = 1000;

export function currentMonthDate(now = new Date()) {
  return `${now.toISOString().slice(0, 7)}-01`;
}

export function parseListMonth(value) {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.trim())) {
    throw new Error(`Invalid --list-month value: ${value ?? "(missing)"}. Expected YYYY-MM.`);
  }
  return `${value.trim()}-01`;
}

export function parseFideImportArgs(argv) {
  const options = {
    filePath: null,
    listMonth: currentMonthDate(),
    dryRun: false,
    limit: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (arg === "--list-month") {
      options.listMonth = parseListMonth(argv[++i]);
      continue;
    }
    if (arg === "--limit") {
      const raw = argv[++i];
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --limit value: ${raw ?? "(missing)"}. Expected a positive integer.`);
      }
      options.limit = parsed;
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown argument: ${arg}`);
    }
    if (options.filePath !== null) {
      throw new Error(`Unexpected extra positional argument: ${arg}`);
    }
    options.filePath = arg;
  }

  return options;
}

export function decodeXmlEntities(text) {
  if (typeof text !== "string" || !text.includes("&")) {
    return text;
  }
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (full, entity) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default: {
        if (entity.startsWith("#x") || entity.startsWith("#X")) {
          const code = Number.parseInt(entity.slice(2), 16);
          return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
        }
        if (entity.startsWith("#")) {
          const code = Number.parseInt(entity.slice(1), 10);
          return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
        }
        return full;
      }
    }
  });
}

function trimNull(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parsePositiveInt(value) {
  const trimmed = trimNull(value);
  if (!trimmed || !/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseBirthYear(value) {
  const trimmed = trimNull(value);
  if (!trimmed) return null;
  const match = trimmed.match(/^(\d{4})/);
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  return Number.isFinite(year) && year > 1800 && year < 2200 ? year : null;
}

/**
 * Parses a single `<player>...</player>` XML block into a `fide_players` row.
 * Returns `null` if `fideid` or `name` is missing/invalid.
 */
export function parsePlayerXmlBlock(block, listMonth) {
  const fields = Object.create(null);
  const tagRe = /<([a-zA-Z0-9_]+)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g;
  let match;
  while ((match = tagRe.exec(block)) !== null) {
    fields[match[1].toLowerCase()] = decodeXmlEntities(match[2]);
  }

  const fideId = parsePositiveInt(fields.fideid);
  const name = trimNull(fields.name);
  if (fideId === null || name === null) {
    return null;
  }

  const primaryTitle = trimNull(fields.title);
  const womenTitle = trimNull(fields.w_title);
  const title = (primaryTitle ?? womenTitle)?.toUpperCase() ?? null;
  const federation = trimNull(fields.country ?? fields.federation)?.toUpperCase() ?? null;
  const sex = trimNull(fields.sex)?.toUpperCase() ?? null;

  return {
    fide_id: fideId,
    name,
    federation,
    title,
    sex,
    birth_year: parseBirthYear(fields.birthday ?? fields.birth_year),
    rating_standard: parsePositiveInt(fields.rating ?? fields.rating_standard),
    rating_rapid: parsePositiveInt(fields.rapid_rating ?? fields.rating_rapid),
    rating_blitz: parsePositiveInt(fields.blitz_rating ?? fields.rating_blitz),
    list_month: listMonth,
  };
}

/**
 * Streams `<player>...</player>` elements from a readable text/byte stream and
 * upserts them in batches of `batchSize`.
 */
export async function importFideStream({
  stream,
  listMonth,
  upsertBatch,
  dryRun = false,
  limit = null,
  batchSize = FIDE_UPSERT_BATCH_SIZE,
  log = console.log,
  onLimitReached = null,
}) {
  let buffer = "";
  let parsed = 0;
  let skipped = 0;
  let upserted = 0;
  let batches = 0;
  let batch = [];
  let stoppedEarly = false;

  async function flush() {
    if (batch.length === 0) return;
    const toWrite = batch;
    batch = [];
    batches += 1;
    if (!dryRun) {
      await upsertBatch(toWrite);
    }
    upserted += toWrite.length;
    if (batches % 50 === 0) {
      log(`${dryRun ? "[dry-run] " : ""}Processed ${upserted} FIDE players...`);
    }
  }

  stream.setEncoding("utf8");

  for await (const chunk of stream) {
    buffer += chunk;

    while (true) {
      const startIdx = buffer.indexOf("<player>");
      if (startIdx === -1) {
        // Keep a small tail in case `<player>` is split across chunk boundaries.
        const lastLt = buffer.lastIndexOf("<");
        buffer = lastLt === -1 ? "" : buffer.slice(lastLt);
        break;
      }

      const endIdx = buffer.indexOf("</player>", startIdx + 8);
      if (endIdx === -1) {
        buffer = buffer.slice(startIdx);
        // A real <player> block is well under 1 KB; a huge open block means a
        // corrupt or truncated file, so fail instead of buffering it all.
        if (buffer.length > 64 * 1024) {
          throw new Error("Unclosed <player> element: the FIDE XML looks corrupt or truncated");
        }
        break;
      }

      const block = buffer.slice(startIdx + 8, endIdx);
      buffer = buffer.slice(endIdx + 9);

      const row = parsePlayerXmlBlock(block, listMonth);
      if (!row) {
        skipped += 1;
        continue;
      }

      parsed += 1;
      batch.push(row);

      if (batch.length >= batchSize) {
        await flush();
      }

      if (limit !== null && parsed >= limit) {
        stoppedEarly = true;
        if (onLimitReached) {
          onLimitReached();
        }
        break;
      }
    }

    if (stoppedEarly) {
      break;
    }
  }

  await flush();

  return { parsed, skipped, upserted, batches, stoppedEarly };
}
