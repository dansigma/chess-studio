// SIG-1698: the shared move bar (Studio + Courses) disables each button from its own flag.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MoveNavBar } from "./MoveNavBar.tsx";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const labels = { start: "Start", back: "Back", forward: "Forward", end: "End" };
const noop = () => {};
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

function renderBar(props: { atStart: boolean; canBack?: boolean; canForward: boolean; canEnd: boolean }) {
  return render(
    <MoveNavBar {...props} labels={labels} onStart={noop} onBack={noop} onForward={noop} onEnd={noop} />,
  );
}

test("at the start, start and back are disabled; forward and end follow their flags", () => {
  renderBar({ atStart: true, canForward: true, canEnd: true });
  assert.equal(button("Start").disabled, true);
  assert.equal(button("Back").disabled, true);
  assert.equal(button("Forward").disabled, false);
  assert.equal(button("End").disabled, false);
});

test("at the end, forward and end are disabled while start and back stay enabled", () => {
  renderBar({ atStart: false, canForward: false, canEnd: false });
  assert.equal(button("Start").disabled, false);
  assert.equal(button("Back").disabled, false);
  assert.equal(button("Forward").disabled, true);
  assert.equal(button("End").disabled, true);
});

test("forward and end are independent (a lesson waiting for the student's move)", () => {
  renderBar({ atStart: false, canForward: false, canEnd: true });
  assert.equal(button("Forward").disabled, true);
  assert.equal(button("End").disabled, false);
});

test("canBack overrides the default derived from atStart", () => {
  renderBar({ atStart: false, canBack: false, canForward: true, canEnd: true });
  assert.equal(button("Start").disabled, false);
  assert.equal(button("Back").disabled, true);
});

test("each button calls its handler and shows its shortcut in the title", () => {
  const calls: string[] = [];
  render(
    <MoveNavBar
      atStart={false}
      canForward
      canEnd
      labels={labels}
      onStart={() => calls.push("start")}
      onBack={() => calls.push("back")}
      onForward={() => calls.push("forward")}
      onEnd={() => calls.push("end")}
    />,
  );
  for (const name of ["Start", "Back", "Forward", "End"]) fireEvent.click(button(name));
  assert.deepEqual(calls, ["start", "back", "forward", "end"]);
  assert.equal(button("Start").getAttribute("title"), "Start (Home)");
  assert.equal(button("Back").getAttribute("title"), "Back (←)");
  assert.equal(button("Forward").getAttribute("title"), "Forward (→)");
  assert.equal(button("End").getAttribute("title"), "End (End)");
});
