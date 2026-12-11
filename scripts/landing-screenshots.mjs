#!/usr/bin/env node
// SIG-1771 (manual): regenerate the landing product screenshots in
// `public/landing/` from the production site (anonymous session, dark
// scheme), plus the 1200×630 home og:image built from the Studio shot.
//
//   npm run screenshots:landing
//   npm run screenshots:landing -- --base-url=http://localhost:3000
//   npm run screenshots:landing -- --only=studio,live
//
// Production is the default target (`LANDING_SCREENSHOTS_BASE_URL` or
// `SITE_URL` override it) because local `next dev`/`vite dev` cannot run
// the engine workers under COEP. Every shot waits on DOM state (engine
// depth, explorer totals, puzzle/course copy), never on fixed sleeps
// alone, so a slow machine still captures a settled UI. Raw PNG masters
// land in a temp dir (`$TMPDIR/landing-shots-*`, logged at the end of a
// run) and are deleted on success; the committed artifacts are the
// AVIF/WebP variants (640/1280/1920 + the master width when it falls
// between sizes, never upscaled) and `og-image.jpg`.
//
// The states reproduce the approved SIG-1770 reference shots:
// - studio: FIDE World Championship 2026, Game 13 (Sindarov–Gukesh) at
//   5.d4 via the `?broadcast=` deep link, "Análise completa" dock preset
//   with the dividers dragged to the reference proportions, Base Xadrez
//   Digital explorer + games, Stockfish lines and human moves (Pinokio)
//   at the 2600+ band.
//   Anonymous guests get Stockfish 19 lite (1 core) instead of the full
//   99 MB engine — the lines/human-move/explorer content is the same.
// - live: 92º Campeonato Brasileiro Absoluto final, round 8, three
//   boards in grid mode via the `?view=live` deep link.
// - puzzles: a rated mate-in-2 as a fresh guest (Rating 1.200, Nível 1).
// - course: first lesson of the published Alapin course in Learn mode.
// Puzzle/course masters are cropped below the site header (no avatar,
// streak or admin chrome) to the board+panel grid. No signed-in/personal
// data appears in any shot.
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { chromium } from "@playwright/test";

export const LANDING_SHOT_NAMES = ["studio", "live", "puzzles", "course"];

/** Responsive variant widths (px) offered per shot; never upscaled. */
export const LANDING_VARIANT_WIDTHS = [640, 1280, 1920];

/** SIG-1771 og:image size for the home page. */
export const LANDING_OG_WIDTH = 1200;
export const LANDING_OG_HEIGHT = 630;
export const LANDING_OG_PATH = "/landing/og-image.jpg";

/** Studio deep link: FIDE World Championship 2026 Game 13 at ply 9 (5.d4). */
export const STUDIO_BROADCAST_PATH =
  "/studio?broadcast=S4C6oJ1k:KZhwFyVX&ply=9";

/** Live deep link: Brasileiro Absoluto 2026 final, round 8, first 3 boards. */
export const LIVE_ROUND_PATH =
  "/studio?view=live&live=RvP9A9q0" +
  "&games=RvP9A9q0:z1OBRWM7,RvP9A9q0:qA6vjEgq,RvP9A9q0:cJXMy9LW" +
  "&focus=RvP9A9q0:z1OBRWM7";

// Rated + mateIn2 theme: the reference shot is a rated mate-in-2 with the
// rating panel (a bare `mode=rated` picks any theme near 1200).
export const PUZZLES_PATH = "/puzzles/play?mode=rated&theme=mateIn2";
export const COURSE_SLUG = "siciliana-alapin-surpreenda-seu-adversario-de-brancas";

const VIEWPORT = { width: 1872, height: 1036 };
const AVIF_OPTIONS = { quality: 55, effort: 4 };
const WEBP_OPTIONS = { quality: 82 };

export function parseArgs(argv = process.argv.slice(2)) {
  let baseUrl = process.env.LANDING_SCREENSHOTS_BASE_URL?.trim() || process.env.SITE_URL?.trim() || "";
  let only = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--base-url=")) {
      baseUrl = arg.slice("--base-url=".length).trim();
    } else if (arg === "--base-url") {
      baseUrl = (argv[i + 1] ?? "").trim();
      i += 1;
    } else if (arg.startsWith("--only=")) {
      only = arg.slice("--only=".length).split(",").map((s) => s.trim()).filter(Boolean);
    } else if (arg === "--only") {
      only = (argv[i + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg} (expected --base-url[=URL] or --only=name[,name])`);
    }
  }
  const shots = only ?? [...LANDING_SHOT_NAMES];
  for (const name of shots) {
    if (!LANDING_SHOT_NAMES.includes(name)) {
      throw new Error(`Unknown shot "${name}" (expected one of: ${LANDING_SHOT_NAMES.join(", ")})`);
    }
  }
  return {
    baseUrl: (baseUrl || "https://xadrez.digital").replace(/\/+$/, ""),
    shots,
  };
}

/** Widths to encode for a master of `masterWidth` px: the standard sizes
 *  that fit, plus the master width itself when it exceeds the largest
 *  fitting size by more than 8% (so a 1288px master does not also emit a
 *  near-duplicate 1280px variant, and nothing is ever upscaled). */
export function planVariantWidths(masterWidth) {
  const widths = LANDING_VARIANT_WIDTHS.filter((w) => w <= masterWidth);
  if (widths.length === 0 || masterWidth > widths[widths.length - 1] * 1.08) {
    widths.push(masterWidth);
  }
  return [...new Set(widths)].sort((a, b) => a - b);
}

async function newPage(browser) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    colorScheme: "dark",
    locale: "pt-BR",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  return { context, page };
}

/** Drag a dockview sash (`kind`: main vertical / left-column / right-column
 *  horizontal split) to an absolute viewport coordinate. */
async function dragDockSash(page, kind, toX, toY) {
  const sash = await page.evaluate((k) => {
    const all = [...document.querySelectorAll(".dv-sash")].map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
    });
    if (k === "main") return all.find((s) => s.w <= 8 && s.h > 800) ?? null;
    if (k === "left") return all.find((s) => s.w > 500 && s.h <= 6 && s.cy > 400 && s.cx < 900) ?? null;
    return all.find((s) => s.h <= 6 && s.cy > 400 && s.cx > 900) ?? null;
  }, kind);
  if (!sash) {
    throw new Error(`dock sash "${kind}" not found`);
  }
  await page.mouse.move(sash.cx, sash.cy);
  await page.mouse.down();
  await page.mouse.move(toX ?? sash.cx, toY ?? sash.cy, { steps: 20 });
  await page.mouse.up();
  await page.waitForTimeout(600);
}

/** Clip below the site header to the board+panel union (puzzle/course),
 *  with 16px of breathing room. `anchorText` identifies the side panel
 *  ("Com rating" / "Jogue no tabuleiro"); the board is the largest square
 *  element below the header. Falls back to the main content grid, then to
 *  the full width below the header. */
async function contentClip(page, anchorText, bottomPad = 16) {
  const found = await page.evaluate((anchor) => {
    const header = document.querySelector("header");
    const top = header ? header.getBoundingClientRect().bottom : 0;
    let board = null;
    document.querySelectorAll("div").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 400 && r.width < 1200 && Math.abs(r.width - r.height) < 12 && r.y >= top - 2) {
        if (!board || r.width > board.width) board = { x: r.x, y: r.y, width: r.width, height: r.height };
      }
    });
    let panel = null;
    const leaf = [...document.querySelectorAll("div,span,p")]
      .filter((e) => e.childElementCount <= 2 && (e.textContent ?? "").includes(anchor))
      .sort((a, b) => a.getBoundingClientRect().width - b.getBoundingClientRect().width)[0];
    if (leaf) {
      let el = leaf;
      for (let i = 0; i < 10 && el; i += 1) {
        el = el.parentElement;
        if (!el) break;
        const r = el.getBoundingClientRect();
        if (r.width >= 280 && r.width <= 720) {
          panel = { x: r.x, y: r.y, width: r.width, height: r.height };
          break;
        }
      }
    }
    const main = document.querySelector("main");
    const gridChild = main
      ? [...main.children].find((c) => c.tagName !== "HEADER")?.getBoundingClientRect()
      : null;
    return {
      top,
      board,
      panel,
      grid: gridChild ? { x: gridChild.x, y: gridChild.y, width: gridChild.width, height: gridChild.height } : null,
    };
  }, anchorText);
  const { width: vw, height: vh } = VIEWPORT;
  const fallback = { x: 0, y: Math.round(found.top), width: vw, height: vh - Math.round(found.top) };
  const clamp = (box, minY) => {
    const x = Math.max(0, Math.floor(box.x));
    const y = Math.max(minY, Math.floor(box.y));
    const right = Math.min(vw, Math.ceil(box.x + box.width));
    const bottom = Math.min(vh, Math.ceil(box.y + box.height));
    return right - x >= 320 && bottom - y >= 240 ? { x, y, width: right - x, height: bottom - y } : null;
  };
  if (found.board && found.panel) {
    // Start at the board/panel top (not the site header): the course
    // lesson sub-header spans the full width and would be sliced mid-title
    // by a board-column crop. `bottomPad` leaves room for the board
    // controls under the course board.
    const pad = 16;
    const union = clamp(
      {
        x: Math.min(found.board.x, found.panel.x) - pad,
        y: Math.min(found.board.y, found.panel.y) - pad,
        width:
          Math.max(found.board.x + found.board.width, found.panel.x + found.panel.width) -
          Math.min(found.board.x, found.panel.x) +
          pad * 2,
        height:
          Math.max(found.board.y + found.board.height, found.panel.y + found.panel.height) -
          Math.min(found.board.y, found.panel.y) +
          pad + bottomPad,
      },
      0,
    );
    if (union) return union;
  }
  return (found.grid && clamp(found.grid, found.top)) || fallback;
}

async function captureStudio(page, baseUrl, masterPath) {
  await page.goto(`${baseUrl}${STUDIO_BROADCAST_PATH}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.getByText("Sindarov, Javokhir vs Gukesh D").first().waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => document.body.innerText.includes("Transmissão ao vivo"), null, { timeout: 60_000 });
  await page.waitForTimeout(1500);

  const collapse = page.getByRole("button", { name: "Recolher barra lateral" }).first();
  if (await collapse.count()) {
    await collapse.click();
  }
  await page.getByRole("button", { name: "Ver" }).first().click();
  await page.waitForTimeout(700);
  await page.getByText("Layouts").first().hover();
  await page.waitForTimeout(700);
  await page.getByText("Análise completa").first().click();
  await page.waitForTimeout(2000);
  await page.getByLabel("Fonte do explorador").waitFor({ timeout: 30_000 });

  // Reference proportions: board column ~42% wide, engine below the board,
  // explorer/games split under the notation.
  await dragDockSash(page, "main", 795, null);
  await dragDockSash(page, "left", null, 695);
  await dragDockSash(page, "right", null, 545);

  await page.getByLabel("Fonte do explorador").selectOption("xadrez-digital");
  await page.waitForFunction(
    () => {
      const t = document.body.innerText;
      const sel = document.querySelector('select[aria-label="Fonte do explorador"]');
      return sel?.value === "xadrez-digital" && t.includes("Partidas · Base Xadrez Digital") && /[\d.]+\s*partidas/u.test(t);
    },
    null,
    { timeout: 60_000 },
  );

  // Engine: 3 lines + human moves (Pinokio, formerly Maia) at the 2600+
  // band. The gear
  // toggles a popover with a full-screen close overlay, so only click it
  // while closed (aria-expanded) and confirm the popover content by text.
  const gear = page.getByRole("button", { name: "Configurações do Stockfish" }).first();
  if ((await gear.getAttribute("aria-expanded")) !== "true") {
    await gear.click();
  }
  await page.waitForFunction(() => document.body.innerText.includes("Lances humanos"), null, {
    timeout: 20_000,
  });
  const maiaToggle = page.locator('label:has-text("Lances humanos") input').first();
  if (!(await maiaToggle.isChecked({ timeout: 15_000 }))) {
    await maiaToggle.click({ force: true });
  }
  const moreLines = page.getByRole("button", { name: "Mostrar mais linhas" }).first();
  if (await moreLines.count()) {
    await moreLines.click().catch(() => {});
    await page.waitForTimeout(300);
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await page.getByLabel("Rating do jogador").selectOption("2600");

  const startEngine = page.getByRole("button", { name: "Iniciar engine" }).first();
  if (await startEngine.count()) {
    await startEngine.click();
  }
  await page.waitForFunction(
    () => {
      const t = document.body.innerText;
      if (/Carregando (Pinokio|Maia)/u.test(t)) return false;
      const m = t.match(/prof\.\s*(\d+)/u);
      if (!m || Number(m[1]) < 18) return false;
      const maiaAt = t.indexOf("lances humanos");
      if (maiaAt < 0) return false;
      return /%/u.test(t.slice(maiaAt, maiaAt + 400));
    },
    null,
    { timeout: 240_000 },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: masterPath });
}

async function captureLive(page, baseUrl, masterPath) {
  await page.goto(`${baseUrl}${LIVE_ROUND_PATH}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(
    () => {
      const t = document.body.innerText;
      const finished = (t.match(/Fim da partida/gu) ?? []).length;
      // The snapshot lands before the per-board notations stream in; wait
      // until they have (no empty-notation placeholder left).
      return t.includes("Rodada 8 — Encerrada") && finished >= 3 && !t.includes("Nenhum lance ainda");
    },
    null,
    { timeout: 180_000 },
  );
  const collapse = page.getByRole("button", { name: "Recolher barra lateral" }).first();
  if (await collapse.count()) {
    await collapse.click();
    await page.waitForTimeout(600);
  }
  const grade = page.getByRole("button", { name: "Grade", exact: true }).first();
  if (await grade.count()) {
    await grade.click().catch(() => {});
    await page.waitForTimeout(600);
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: masterPath });
}

async function capturePuzzles(page, baseUrl, masterPath) {
  await page.goto(`${baseUrl}${PUZZLES_PATH}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(
    () => {
      const t = document.body.innerText;
      return t.includes("Com rating") && t.includes("Mate em dois lances.") && /(Brancas|Pretas) a jogar/u.test(t);
    },
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  await page.screenshot({ path: masterPath, clip: await contentClip(page, "Com rating") });
}

async function captureCourse(page, baseUrl, masterPath) {
  await page.goto(`${baseUrl}/courses/${COURSE_SLUG}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  const lessonHref = await page.evaluate((slug) => {
    const link = [...document.querySelectorAll("a")].find((a) =>
      (a.getAttribute("href") ?? "").startsWith(`/courses/${slug}/`),
    );
    return link?.getAttribute("href") ?? null;
  }, COURSE_SLUG);
  if (!lessonHref) {
    throw new Error(`no lesson link found on /courses/${COURSE_SLUG}`);
  }
  await page.goto(`${baseUrl}${lessonHref}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(
    () => {
      const t = document.body.innerText;
      return t.includes("Aprender") && t.includes("Jogue no tabuleiro");
    },
    null,
    { timeout: 90_000 },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  await page.screenshot({ path: masterPath, clip: await contentClip(page, "Jogue no tabuleiro", 56) });
}

const CAPTURES = {
  studio: captureStudio,
  live: captureLive,
  puzzles: capturePuzzles,
  course: captureCourse,
};

/** Encode one master PNG into its AVIF/WebP responsive variants. */
async function encodeVariants(masterPath, shotName, outDir) {
  const bytes = await readFile(masterPath);
  const { width } = await sharp(bytes).metadata();
  if (!width) {
    throw new Error(`could not read master width for ${shotName}`);
  }
  const written = [];
  for (const variantWidth of planVariantWidths(width)) {
    const avifPath = path.join(outDir, `${shotName}-w${variantWidth}.avif`);
    const webpPath = path.join(outDir, `${shotName}-w${variantWidth}.webp`);
    await sharp(bytes).resize(variantWidth).avif(AVIF_OPTIONS).toFile(avifPath);
    await sharp(bytes).resize(variantWidth).webp(WEBP_OPTIONS).toFile(webpPath);
    written.push(avifPath, webpPath);
  }
  return written;
}

/** 1200×630 og:image: the full Studio master (nothing cropped away)
 *  letterboxed with a 1px light border on the landing canvas colour
 *  (#080a10), with the product logo badge in the dark margin top-left. */
export async function buildOgImage(studioMasterPath, logoPath, outPath) {
  const badgeSize = 64;
  const logo = await sharp(logoPath).resize(44, 44).png().toBuffer();
  const badge = await sharp({
    create: {
      width: badgeSize,
      height: badgeSize,
      channels: 4,
      background: { r: 13, g: 16, b: 23, alpha: 0.92 },
    },
  })
    .composite([{ input: logo, left: 10, top: 10 }])
    .png()
    .toBuffer();
  const resized = await sharp(studioMasterPath).resize(1036).jpeg({ quality: 88 }).toBuffer();
  const framed = await sharp(resized)
    .extend({ top: 2, bottom: 2, left: 2, right: 2, background: { r: 255, g: 255, b: 255, alpha: 0.16 } })
    .jpeg({ quality: 88 })
    .toBuffer();
  const framedMeta = await sharp(framed).metadata();
  await sharp({ create: { width: LANDING_OG_WIDTH, height: LANDING_OG_HEIGHT, channels: 4, background: "#080a10" } })
    .composite([
      {
        input: framed,
        left: Math.round((LANDING_OG_WIDTH - (framedMeta.width ?? 0)) / 2),
        top: Math.round((LANDING_OG_HEIGHT - (framedMeta.height ?? 0)) / 2),
      },
      { input: badge, left: 10, top: 10 },
    ])
    .jpeg({ quality: 85 })
    .toFile(outPath);
}

async function fileSizes(files) {
  const out = [];
  for (const file of files) {
    const { size } = await stat(file);
    out.push({ file, kb: Math.round(size / 1024) });
  }
  return out;
}

async function main() {
  const { baseUrl, shots } = parseArgs();
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const outDir = path.join(repoRoot, "public", "landing");
  await mkdir(outDir, { recursive: true });
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "landing-shots-"));
  console.log(`landing screenshots from ${baseUrl}`);
  console.log(`masters: ${tmpDir}`);

  const browser = await chromium.launch();
  const written = [];
  const masters = {};
  try {
    for (const shot of shots) {
      const masterPath = path.join(tmpDir, `${shot}.png`);
      const { context, page } = await newPage(browser);
      try {
        console.log(`capture ${shot}…`);
        await CAPTURES[shot](page, baseUrl, masterPath);
        masters[shot] = masterPath;
        console.log(`capture ${shot} done`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }

  for (const shot of shots) {
    // Drop stale variants from an older master width (e.g. w1872 from a
    // full-width course clip) so `public/landing/` only holds this run.
    const stale = (await readdir(outDir).catch(() => [])).filter((f) =>
      new RegExp(`^${shot}-w\\d+\\.(avif|webp)$`).test(f),
    );
    for (const f of stale) {
      await rm(path.join(outDir, f), { force: true });
    }
    written.push(...(await encodeVariants(masters[shot], shot, outDir)));
  }
  if (masters.studio) {
    const ogPath = path.join(outDir, path.basename(LANDING_OG_PATH));
    await buildOgImage(masters.studio, path.join(repoRoot, "public", "icons", "icon-512.png"), ogPath);
    written.push(ogPath);
  }

  for (const { file, kb } of await fileSizes(written)) {
    console.log(`${path.relative(repoRoot, file)}  ${kb} KB`);
  }
  await rm(tmpDir, { recursive: true, force: true });
  console.log(`done: ${written.length} file(s) in public/landing/`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((cause) => {
    console.error(cause);
    process.exit(1);
  });
}
