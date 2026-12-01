import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, render } from "@testing-library/react";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { ColorLabel, ColorSwatch, LegendSwatch } from "./ColorSwatch";

before(() => setupDom());
after(() => teardownDom());
afterEach(cleanup);

test("ColorSwatch maps each tone to its studio token and stays aria-hidden", () => {
  const { container } = render(
    <div>
      <ColorSwatch tone="white" />
      <ColorSwatch tone="draw" />
      <ColorSwatch tone="black" />
    </div>,
  );
  const swatches = container.querySelectorAll("[aria-hidden='true']");
  assert.equal(swatches.length, 3);
  assert.match(swatches[0]!.className, /\bbg-studio-win\b/);
  assert.match(swatches[1]!.className, /\bbg-studio-draw\b/);
  assert.match(swatches[2]!.className, /\bbg-studio-result-black\b/);
});

test("ColorLabel renders swatch + label without changing the accessible name", () => {
  const { getByRole } = render(
    <button type="button">
      <ColorLabel tone="black" label="Pretas" />
    </button>,
  );
  const button = getByRole("button", { name: "Pretas" });
  const swatch = button.querySelector("[aria-hidden='true']");
  assert.ok(swatch);
  assert.match(swatch.className, /\bbg-studio-result-black\b/);
  assert.equal(LegendSwatch, ColorLabel);
});
