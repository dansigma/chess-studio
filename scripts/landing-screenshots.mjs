#!/usr/bin/env node
// SIG-1771 (manual): regenerate the landing product screenshots in
// `public/landing/` from the production site (anonymous session, dark
// scheme), plus the 1200×630 home og:image built from the Studio shot.
//
//   npm run screenshots:landing
//   npm run screenshots:landing -- --base-url=http://localhost:3000
//   npm run screenshots:landing -- --only=studio,live
//   npm run screenshots:landing -- --from-existing
//     Regenerate only the mobile crops + og:image from the checked-in
//     `public/landing/{studio,live}-w1872.webp` masters (no browser).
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
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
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

/** SIG-1784: mobile art-direction crops of the 1872×1036 masters. The
 *  studio crop starts below the Studio top menu bar (top: 46) so the
 *  "Xadrez" wordmark is never sliced mid-word, and covers the board plus
 *  the Stockfish/Pinokio column. The live crop frames the first board
 *  card cleanly. Aspect ratios must match app/globals.css
 *  (`.landing-studio-window` 740/990, `.landing-live-window` 440/506). */
export const STUDIO_MOBILE_CROP = Object.freeze({ left: 52, top: 46, width: 740, height: 990 });
export const LIVE_MOBILE_CROP = Object.freeze({ left: 56, top: 166, width: 440, height: 506 });

export const MOBILE_CROPS = Object.freeze({
  "studio-mobile": STUDIO_MOBILE_CROP,
  "live-mobile": LIVE_MOBILE_CROP,
});

/** CSS aspect-ratio string for a crop, e.g. "740 / 990". */
export function mobileCropAspectRatio(crop) {
  return `${crop.width} / ${crop.height}`;
}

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
  let fromExisting = false;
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
    } else if (arg === "--from-existing") {
      fromExisting = true;
    } else {
      throw new Error(
        `Unknown argument: ${arg} (expected --base-url[=URL], --only=name[,name] or --from-existing)`,
      );
    }
  }
  // `--from-existing` only needs the studio/live masters; without an
  // explicit `--only` it regenerates just those derivatives.
  const shots = only ?? (fromExisting ? ["studio", "live"] : [...LANDING_SHOT_NAMES]);
  for (const name of shots) {
    if (!LANDING_SHOT_NAMES.includes(name)) {
      throw new Error(`Unknown shot "${name}" (expected one of: ${LANDING_SHOT_NAMES.join(", ")})`);
    }
  }
  return {
    baseUrl: (baseUrl || "https://xadrez.digital").replace(/\/+$/, ""),
    shots,
    fromExisting,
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
  // SIG-1784: the round is finished, so at the latest ply every board shows
  // its terminal position (sparse endgame + a flat eval bar). Step back
  // ~8 plies on each board (its "Lance anterior" button) so the shot shows
  // active mid-game positions with pieces and live-looking eval bars.
  const prevButtons = page.getByRole("button", { name: "Lance anterior" });
  const boardCount = await prevButtons.count().catch(() => 0);
  for (let board = 0; board < boardCount; board += 1) {
    const prev = prevButtons.nth(board);
    for (let ply = 0; ply < 8; ply += 1) {
      try {
        if (await prev.isDisabled()) break;
        await prev.click({ timeout: 2_000 });
      } catch {
        break;
      }
      await page.waitForTimeout(150);
    }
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

function assertCropInBounds(cropBox, masterWidth, masterHeight, label) {
  if (!masterWidth || !masterHeight) {
    throw new Error(`could not read master dimensions for ${label}`);
  }
  if (
    cropBox.left < 0 ||
    cropBox.top < 0 ||
    cropBox.left + cropBox.width > masterWidth ||
    cropBox.top + cropBox.height > masterHeight
  ) {
    throw new Error(
      `crop bounds for "${label}" (${cropBox.left},${cropBox.top} ${cropBox.width}×${cropBox.height}) exceed master (${masterWidth}×${masterHeight})`,
    );
  }
}

/** SIG-1784: encode one mobile art-direction crop (`studio-mobile` /
 *  `live-mobile`) from a master (PNG capture or the checked-in WebP) into
 *  AVIF/WebP variants at `planVariantWidths(crop.width)` — never upscaled.
 *  `mobileName` is the file prefix, `crop` a `{left,top,width,height}`. */
export async function encodeMobileVariants(sourcePath, mobileName, crop, outDir) {
  const cropBox = crop ?? MOBILE_CROPS[mobileName];
  if (!cropBox) {
    throw new Error(`unknown mobile crop "${mobileName}" (expected: ${Object.keys(MOBILE_CROPS).join(", ")})`);
  }
  const prefix = mobileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stale = (await readdir(outDir).catch(() => [])).filter((f) =>
    new RegExp(`^${prefix}-w\\d+\\.(avif|webp)$`).test(f),
  );
  for (const f of stale) {
    await rm(path.join(outDir, f), { force: true });
  }
  const bytes = await readFile(sourcePath);
  const { width: masterW, height: masterH } = await sharp(bytes).metadata();
  assertCropInBounds(cropBox, masterW, masterH, mobileName);
  const extracted = await sharp(bytes)
    .extract({ left: cropBox.left, top: cropBox.top, width: cropBox.width, height: cropBox.height })
    .png()
    .toBuffer();
  const written = [];
  for (const variantWidth of planVariantWidths(cropBox.width)) {
    const avifPath = path.join(outDir, `${mobileName}-w${variantWidth}.avif`);
    const webpPath = path.join(outDir, `${mobileName}-w${variantWidth}.webp`);
    await sharp(extracted).resize(variantWidth).avif(AVIF_OPTIONS).toFile(avifPath);
    await sharp(extracted).resize(variantWidth).webp(WEBP_OPTIONS).toFile(webpPath);
    written.push(avifPath, webpPath);
  }
  return written;
}

/** SIG-1784 `--from-existing`: regenerate the mobile crops + og:image from
 *  the checked-in masters (`studio-w1872.webp` / `live-w1872.webp`) without
 *  a browser. `shots` limits which derivatives are rebuilt. */
export async function buildFromExisting({ outDir, shots = ["studio", "live"] }) {
  const written = [];
  const requireMaster = async (shot) => {
    const masterPath = path.join(outDir, `${shot}-w1872.webp`);
    try {
      await access(masterPath);
    } catch {
      throw new Error(`missing checked-in master "${masterPath}" (expected ${shot}-w1872.webp in ${outDir})`);
    }
    return masterPath;
  };
  if (shots.includes("studio")) {
    const studioMaster = await requireMaster("studio");
    written.push(...(await encodeMobileVariants(studioMaster, "studio-mobile", STUDIO_MOBILE_CROP, outDir)));
    const ogPath = path.join(outDir, path.basename(LANDING_OG_PATH));
    await buildOgImage(studioMaster, ogPath);
    written.push(ogPath);
  }
  if (shots.includes("live")) {
    const liveMaster = await requireMaster("live");
    written.push(...(await encodeMobileVariants(liveMaster, "live-mobile", LIVE_MOBILE_CROP, outDir)));
  }
  return written;
}

/** Editorial og:image left column + canvas (SIG-1784): dark #080a10 canvas
 *  with a radial blue glow, the official 2×2 blue-grid BrandLockup mark
 *  (#3b82f6 + #3b82f6 at 0.22 opacity, matching
 *  src/studio/ui/BrandLockup.tsx), wordmark, pill, headline and subline.
 *  System fonts only (DejaVu/Liberation) so librsvg renders offline. */
export function ogImageSvg() {
  const font = "DejaVu Sans, Liberation Sans, sans-serif";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${LANDING_OG_WIDTH}" height="${LANDING_OG_HEIGHT}" viewBox="0 0 ${LANDING_OG_WIDTH} ${LANDING_OG_HEIGHT}">
  <defs>
    <radialGradient id="glow" cx="78%" cy="18%" r="75%">
      <stop offset="0%" stop-color="#2563eb" stop-opacity="0.38"/>
      <stop offset="45%" stop-color="#2563eb" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#2563eb" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="mark"><rect x="48" y="52" width="48" height="48" rx="11"/></clipPath>
  </defs>
  <rect width="${LANDING_OG_WIDTH}" height="${LANDING_OG_HEIGHT}" fill="#080a10"/>
  <rect width="${LANDING_OG_WIDTH}" height="${LANDING_OG_HEIGHT}" fill="url(#glow)"/>
  <g clip-path="url(#mark)">
    <rect x="48" y="52" width="24" height="24" fill="#3b82f6"/>
    <rect x="72" y="52" width="24" height="24" fill="#3b82f6" fill-opacity="0.22"/>
    <rect x="48" y="76" width="24" height="24" fill="#3b82f6" fill-opacity="0.22"/>
    <rect x="72" y="76" width="24" height="24" fill="#3b82f6"/>
  </g>
  <text x="112" y="86" font-family="${font}" font-size="30" font-weight="bold" fill="#ffffff">Xadrez <tspan fill="#93c5fd" font-weight="normal">Digital</tspan></text>
  <rect x="48" y="128" width="470" height="44" rx="22" fill="#3b82f6" fill-opacity="0.16" stroke="#93c5fd" stroke-opacity="0.45" stroke-width="1.5"/>
  <text x="72" y="157" font-family="${font}" font-size="21" fill="#dbeafe">Acesso antecipado · 100% no navegador</text>
  <text x="48" y="252" font-family="${font}" font-size="54" font-weight="bold" fill="#ffffff">Estude xadrez</text>
  <text x="48" y="318" font-family="${font}" font-size="41" font-weight="bold" fill="#93c5fd" textLength="560" lengthAdjust="spacingAndGlyphs">a partir das suas partidas.</text>
  <text x="48" y="392" font-family="${font}" font-size="23" fill="#cbd5e1">Revisão ilimitada com Stockfish e Pinokio ·</text>
  <text x="48" y="426" font-family="${font}" font-size="23" fill="#cbd5e1">Base 11M+ partidas · Exercícios</text>
  <text x="48" y="486" font-family="${font}" font-size="19" fill="#94a3b8">xadrez.digital</text>
</svg>`;
}

/** SIG-1784: 1200×630 editorial og:image — left copy column (BrandLockup
 *  grid mark, pill, headline, subline) beside a framed, rounded crop of
 *  the Studio board + Stockfish/Pinokio column on a #080a10 canvas with a
 *  radial blue glow. */
export async function buildOgImage(studioMasterPath, outPath) {
  if (!outPath) {
    throw new Error("buildOgImage: missing output path");
  }
  const frameW = 400;
  const frameH = 535;
  const border = 2;
  const masterBytes = await readFile(studioMasterPath);
  const { width: masterW, height: masterH } = await sharp(masterBytes).metadata();
  assertCropInBounds(STUDIO_MOBILE_CROP, masterW, masterH, "og-image");
  const cropped = await sharp(masterBytes)
    .extract({
      left: STUDIO_MOBILE_CROP.left,
      top: STUDIO_MOBILE_CROP.top,
      width: STUDIO_MOBILE_CROP.width,
      height: STUDIO_MOBILE_CROP.height,
    })
    .resize(frameW, frameH)
    .png()
    .toBuffer();
  const framed = await sharp(cropped)
    .extend({
      top: border,
      bottom: border,
      left: border,
      right: border,
      background: { r: 255, g: 255, b: 255, alpha: 0.13 },
    })
    .png()
    .toBuffer();
  const w = frameW + border * 2;
  const h = frameH + border * 2;
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="18" fill="#ffffff"/></svg>`,
  );
  const rounded = await sharp(framed).composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
  const margin = 48;
  await sharp(Buffer.from(ogImageSvg()))
    .composite([{ input: rounded, left: LANDING_OG_WIDTH - margin - w, top: margin }])
    .jpeg({ quality: 88 })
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
  const { baseUrl, shots, fromExisting } = parseArgs();
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const outDir = path.join(repoRoot, "public", "landing");
  await mkdir(outDir, { recursive: true });

  // SIG-1784: regenerate mobile crops + og:image from the checked-in
  // masters without launching a browser.
  if (fromExisting) {
    const written = await buildFromExisting({ outDir, shots });
    for (const { file, kb } of await fileSizes(written)) {
      console.log(`${path.relative(repoRoot, file)}  ${kb} KB`);
    }
    console.log(`done: ${written.length} file(s) in public/landing/`);
    return;
  }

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
    // SIG-1784: mobile art-direction variant from the same master.
    const mobileName = `${shot}-mobile`;
    if (MOBILE_CROPS[mobileName]) {
      written.push(...(await encodeMobileVariants(masters[shot], mobileName, MOBILE_CROPS[mobileName], outDir)));
    }
  }
  if (masters.studio) {
    const ogPath = path.join(outDir, path.basename(LANDING_OG_PATH));
    await buildOgImage(masters.studio, ogPath);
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
