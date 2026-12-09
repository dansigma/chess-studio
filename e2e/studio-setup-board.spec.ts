import { expect, test } from "@playwright/test";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const EMPTY_FEN = "8/8/8/8/8/8/8/8 w - - 0 1";

/**
 * SIG-1748: the Studio setup panel exposes castling checkboxes, an en passant
 * selector and side-to-move toggle (advanced PositionEditor controls), plus
 * empty-board / starting-position presets — all kept in sync with the FEN
 * field, with the existing validation error gating Apply.
 */
test("setup board: castling, en passant, side to move and preset buttons sync with the FEN", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("studio-clone-settings", JSON.stringify({ locale: "en" }));
  });

  await page.goto("/studio");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: /Setup board/ }).click();

  const fen = page.getByRole("textbox", { name: "Paste a FEN" });
  const apply = page.getByRole("button", { name: "Apply", exact: true });
  await expect(fen).toHaveValue(START_FEN);

  // Castling checkboxes -> FEN.
  const whiteOO = page.getByLabel("White O-O", { exact: true });
  await expect(whiteOO).toBeChecked();
  await whiteOO.click();
  await expect(fen).toHaveValue("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w Qkq - 0 1");
  await expect(whiteOO).not.toBeChecked();

  // Side to move -> FEN.
  await page.getByRole("button", { name: "White to play" }).click();
  await expect(fen).toHaveValue("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b Qkq - 0 1");

  // Empty board preset -> kingless FEN is rejected by the existing error UI.
  await page.getByRole("button", { name: "Empty board", exact: true }).click();
  await expect(fen).toHaveValue(EMPTY_FEN);
  await expect(apply).toBeDisabled();
  await expect(page.getByText("Invalid FEN: missing white king")).toBeVisible();
  await expect(whiteOO).toBeDisabled();

  // Starting position preset recovers a valid, fully-checked position.
  await page.getByRole("button", { name: "Starting position", exact: true }).click();
  await expect(fen).toHaveValue(START_FEN);
  await expect(apply).toBeEnabled();
  await expect(whiteOO).toBeChecked();

  // En passant: typing FEN -> selector sync, selector -> FEN sync, then Apply persists.
  await fen.fill("4k3/8/8/3pP3/8/8/8/4K3 w - - 0 1");
  await fen.press("Enter");
  const enPassant = page.getByLabel("En passant");
  await expect(enPassant).toBeEnabled();
  await enPassant.selectOption("d6");
  await expect(fen).toHaveValue("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1");

  await apply.click();
  await expect(fen).toHaveCount(0);

  // Reopening setup reads the applied board position back, en passant included.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: /Setup board/ }).click();
  await expect(page.getByRole("textbox", { name: "Paste a FEN" })).toHaveValue("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1");
});
