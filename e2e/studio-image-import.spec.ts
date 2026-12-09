import { expect, test } from "@playwright/test";

const original = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 1";
const replacement = "4k3/8/8/8/8/8/8/4K3 b - - 0 1";

for (const [boardTheme, pieceSet] of [
  ["studio", "classic"],
  ["brown", "cburnett"],
  ["green", "merida"],
  ["blue", "alpha"],
]) {
  test(`image import round-trip with ${boardTheme} / ${pieceSet}`, async ({ page }, testInfo) => {
    await page.addInitScript(({ boardTheme, pieceSet }) => {
      localStorage.setItem("studio-clone-settings", JSON.stringify({ locale: "en", boardTheme, pieceSet }));
    }, { boardTheme, pieceSet });

    const assetMethods: string[] = [];
    const writes: string[] = [];
    page.on("request", (request) => {
      if (/\.(onnx|wasm|mjs)$/.test(new URL(request.url()).pathname)) assetMethods.push(request.method());
      if (request.postData()) writes.push(new URL(request.url()).pathname);
    });

    await page.goto("/studio");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("menuitem", { name: /Setup board/ }).click();
    const fen = page.getByRole("textbox", { name: "Paste a FEN" });
    await fen.fill(original);
    await fen.press("Enter");
    await expect(fen).toHaveValue(original);

    const board = page.locator("[data-board-image]");
    if (pieceSet !== "classic") {
      const images = board.locator(`img[src*="/${pieceSet}/"]`);
      await expect(images).toHaveCount(32);
      await expect.poll(() => images.evaluateAll((elements) =>
        elements.every((element) => (element as HTMLImageElement).naturalWidth > 0),
      )).toBe(true);
    }
    const screenshot = await board.screenshot({ animations: "disabled" });

    await fen.fill(replacement);
    await fen.press("Enter");
    await expect(fen).toHaveValue(replacement);
    expect(assetMethods).toEqual([]);

    const writesBeforeImport = writes.length;
    await page.getByRole("button", { name: "Import from image", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Import a position from an image" });
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "board.png",
      mimeType: "image/png",
      buffer: screenshot,
    });

    const review = dialog.getByRole("button", { name: "Apply anyway" });
    const error = dialog.getByRole("alert");
    await expect.poll(async () => {
      if (await error.isVisible()) return await error.innerText();
      if (await review.isVisible()) return "ready for review";
      if (!(await dialog.isVisible())) return "applied automatically";
      return "reading";
    }, { timeout: 15_000 }).toMatch(/^(ready for review|applied automatically)$/);

    if (await review.isVisible()) {
      const confidence = await dialog.getByText(/^Minimum confidence/).innerText();
      testInfo.annotations.push({ type: "review", description: confidence });
      await review.click();
    }
    await expect(fen).toHaveValue(original);
    await expect(dialog).toHaveCount(0);
    await expect(board).toBeFocused();
    expect(assetMethods.length).toBeGreaterThan(0);
    expect(assetMethods.every((method) => method === "GET")).toBe(true);
    expect(writes.slice(writesBeforeImport)).toEqual([]);
  });
}
