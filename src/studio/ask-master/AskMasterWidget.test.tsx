import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test, type TestContext } from "node:test";
import { teardownDom } from "@/src/test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Chess } from "chess.js";
import { useStudioStore } from "@/src/store/studio-store.ts";
import { bookKey } from "@/src/chess/opening-book";
import { XD_DATABASE_VERSION } from "@/src/lib/xd-database/manifest";
import { AskMasterLauncher, AskMasterPanel, AskMasterProvider, AskMasterWidget } from "./AskMasterWidget.tsx";

const initial = useStudioStore.getState();

beforeEach(() => {
  useStudioStore.setState({ user: null, settings: { ...initial.settings, locale: "pt-br" }, boards: initial.boards });
});
afterEach(cleanup);
after(teardownDom);

function open({ signedIn = true, isMobile = false } = {}) {
  if (signedIn) useStudioStore.setState({ user: { id: "user", email: null, displayName: null } });
  const view = render(<AskMasterWidget visible isMobile={isMobile} />);
  fireEvent.click(screen.getByRole("button", { name: "Pergunte ao Mestre" }));
  return view;
}

function ask(question = "Qual é o plano?") {
  fireEvent.change(screen.getByRole("textbox", { name: "Sua pergunta" }), { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
}

function mockApi(t: TestContext, post: (init: RequestInit) => Response, remaining = 3) {
  return t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/ask-master/quota") return Response.json({ questionsLeft: remaining });
    if (url.startsWith("/api/explorer?") || url.startsWith("/api/xd-database/")) return new Response(null, { status: 503 });
    if (url === "/api/ask-master/conversations") return Response.json({ conversations: [] });
    assert.equal(url, "/api/ask-master");
    return post(init);
  });
}

test("shows a mobile sign-in prompt with a Studio return link and closes on Escape", () => {
  open({ signedIn: false, isMobile: true });
  assert.equal(screen.getByRole("dialog", { name: "Pergunte ao Mestre" }).getAttribute("aria-modal"), "true");
  assert.ok(screen.getByText("Entre para perguntar ao Mestre"));
  assert.equal(screen.getByRole("link", { name: "Entrar" }).getAttribute("href"), "/login?next=%2Fstudio");
  assert.equal(screen.queryByRole("textbox"), null);
  assert.equal(screen.queryByRole("button", { name: "Histórico" }), null);
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog"), null);
});

test("streams plain paragraphs and bold, sends the active line, and keeps the conversation on close", async (t) => {
  const chess = new Chess();
  const move = chess.move("d4");
  const fen = chess.fen();
  const board = initial.active();
  useStudioStore.setState({
    boards: [{ ...board, path: [1], tree: { ...board.tree, children: [
      { id: "other", san: "e4", uci: "e2e4", fen: "", from: "e2", to: "e4", children: [] },
      { id: "active", san: move.san, uci: "d2d4", fen, from: move.from, to: move.to, children: [] },
    ] } }],
  });
  const bodies: Record<string, unknown>[] = [];
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const fetch = mockApi(t, (init) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } }));
  });
  open();
  await screen.findByText("3 perguntas restantes hoje");
  assert.ok(screen.getByText("As respostas vêm de uma IA e podem conter erros. Não escreva dados pessoais."));
  const level = screen.getByRole("button", { name: "Nível: 1600–2000" });
  fireEvent.click(level);
  const menu = screen.getByRole("menu", { name: "Nível do jogador" });
  assert.deepEqual(within(menu).getAllByRole("menuitemradio").map((option) => option.textContent),
    ["Até 1600", "1600–2000", "2000+"]);
  assert.ok(within(menu).getByRole("menuitemradio", { name: "1600–2000", checked: true }));
  fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Até 1600" }));
  assert.equal(screen.queryByRole("menu"), null);
  assert.ok(document.activeElement === level, "focus returns to the level chip");
  assert.equal(useStudioStore.getState().settings.askMasterLevel, "u1600");
  ask();
  assert.ok((screen.getByRole("button", { name: "Enviar" }) as HTMLButtonElement).disabled);
  assert.ok(screen.getByText("Analisando a posição…"));
  assert.equal(bodies.length, 0);
  await screen.findByText("Escrevendo…");
  const pack = bodies[0].context as { fen: string; moves: string[]; opening: { name: string }; facts: unknown; level: string };
  assert.equal(pack.fen, fen);
  assert.equal(bodies[0].level, "u1600");
  assert.equal(pack.level, "u1600");
  assert.deepEqual(pack.moves, ["d4"]);
  assert.match(pack.opening.name, /Queen's Pawn/);
  assert.ok(pack.facts);
  assert.equal(bodies[0].locale, "pt-br");
  assert.equal(bodies[0].intent, "free");

  const encoder = new TextEncoder();
  await act(async () => stream.enqueue(encoder.encode("\0status:analyzing\n\0stat")));
  assert.ok(screen.getByText("Analisando a posição…"));
  await act(async () => stream.enqueue(encoder.encode("us:checking\n")));
  assert.ok(screen.getByText("Conferindo a resposta…"));
  assert.ok((screen.getByRole("button", { name: "Enviar" }) as HTMLButtonElement).disabled);
  assert.doesNotMatch(screen.getByRole("log").textContent ?? "", /status:/);
  const bytes = encoder.encode("Jogue **no centro**.\n\n<a>Peão</a>");
  const split = bytes.indexOf(0xc3) + 1;
  await act(async () => stream.enqueue(bytes.subarray(0, split)));
  assert.equal(screen.getByText("no centro").tagName, "STRONG");
  await act(async () => {
    stream.enqueue(bytes.subarray(split));
    stream.close();
  });
  assert.equal(screen.getByText("<a>Peão</a>").tagName, "P");
  assert.equal(screen.queryByRole("link"), null);
  assert.equal(fetch.mock.calls.filter((call) => call.arguments[0] === "/api/ask-master/quota").length, 2);

  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog"), null);
  fireEvent.click(screen.getByRole("button", { name: "Pergunte ao Mestre" }));
  assert.ok(screen.getByText("Qual é o plano?"));
  await screen.findByText("3 perguntas restantes hoje");
  ask("E depois?");
  await screen.findByText("Escrevendo…");
  assert.equal(bodies[1].conversationId, bodies[0].conversationId);
  assert.deepEqual(bodies[1].history, [
    { role: "user", text: "Qual é o plano?" },
    { role: "assistant", text: "Jogue **no centro**.\n\n<a>Peão</a>" },
  ]);
  await act(async () => stream.close());
});

test("replaces the provisionally streamed draft with the verified answer", async (t) => {
  const chess = new Chess();
  const move = chess.move("d4");
  const fen = chess.fen();
  const board = initial.active();
  useStudioStore.setState({
    boards: [{ ...board, path: [1], tree: { ...board.tree, children: [
      { id: "active", san: move.san, uci: "d2d4", fen, from: move.from, to: move.to, children: [] },
    ] } }],
  });
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  mockApi(t, () => new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } })));
  open();
  await screen.findByText("3 perguntas restantes hoje");
  ask();
  await screen.findByText("Escrevendo…");

  const encoder = new TextEncoder();
  await act(async () => stream.enqueue(encoder.encode("\0status:analyzing\nRascunho provisório.")));
  assert.ok(screen.getByText("Rascunho provisório."));
  await act(async () => {
    stream.enqueue(encoder.encode("\0status:checking\n\0replace\nResposta verificada."));
    stream.close();
  });
  await screen.findByText("Resposta verificada.");
  assert.equal(screen.queryByText(/Rascunho/), null);
  assert.doesNotMatch(screen.getByRole("log").textContent ?? "", /status:|replace/);
});

test("discards the provisional draft and shows the error state when the stream fails", async (t) => {
  const chess = new Chess();
  const move = chess.move("d4");
  const fen = chess.fen();
  const board = initial.active();
  useStudioStore.setState({
    boards: [{ ...board, path: [1], tree: { ...board.tree, children: [
      { id: "active", san: move.san, uci: "d2d4", fen, from: move.from, to: move.to, children: [] },
    ] } }],
  });
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  mockApi(t, () => new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } })));
  open();
  await screen.findByText("3 perguntas restantes hoje");
  ask();
  await screen.findByText("Escrevendo…");

  const encoder = new TextEncoder();
  await act(async () => stream.enqueue(encoder.encode("\0status:analyzing\nRascunho parcial.")));
  assert.ok(screen.getByText("Rascunho parcial."));
  await act(async () => {
    stream.error(new Error("stream failed"));
  });
  await screen.findByText("O Mestre está indisponível agora. Tente novamente mais tarde.");
  assert.equal(screen.queryByText(/Rascunho parcial/), null);
});

test("loading a conversation mid-answer is not overwritten when the aborted stream rejects", async (t) => {
  const chess = new Chess();
  const startFen = chess.fen();
  const { from, to, san } = chess.move("Nf3");
  const fen = chess.fen();
  const board = initial.active();
  useStudioStore.setState({ boards: [{
    ...board, title: "Minha partida", path: [0],
    tree: { startFen, children: [{ id: "move", from, to, san, uci: from + to, fen, children: [] }] },
  }] });
  const rows = [{
    id: crypto.randomUUID(), positionKey: bookKey(fen).toString(), updatedAt: "2026-11-23T19:15:00Z",
    gameTitle: "Partida de ontem", firstQuestion: "Por que Nf3?", messageCount: 2, model: "modelo",
  }];
  const messages = [
    { role: "user", text: "Por que Nf3?" },
    { role: "assistant", text: "Para desenvolver o cavalo." },
  ];
  let firstSignal: AbortSignal | null | undefined;
  let firstStream!: ReadableStreamDefaultController<Uint8Array>;
  const endpoint = "/api/ask-master/conversations";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/ask-master/quota") return Response.json({ questionsLeft: 3 });
    if (url === endpoint) return Response.json({ conversations: rows });
    if (url === `${endpoint}?id=${rows[0].id}`) return Response.json({ ...rows[0], messages });
    assert.equal(url, "/api/ask-master");
    firstSignal = init.signal;
    return new Response(new ReadableStream<Uint8Array>({ start(controller) { firstStream = controller; } }));
  });
  open({ isMobile: true });
  await screen.findByText("3 perguntas restantes hoje");
  ask("Pergunta em andamento");
  await waitFor(() => assert.ok(firstStream));
  const encoder = new TextEncoder();
  await act(async () => firstStream.enqueue(encoder.encode("\0status:analyzing\nRascunho em andamento.")));
  assert.ok(screen.getByText("Rascunho em andamento."));

  fireEvent.click(screen.getByRole("button", { name: /^Histórico/ }));
  const panel = screen.getByRole("tabpanel", { name: "Nesta partida" });
  fireEvent.click(await within(panel).findByRole("button", { name: "Abrir" }));
  await within(await screen.findByRole("log")).findByText("Para desenvolver o cavalo.");
  assert.ok(firstSignal?.aborted);

  // The aborted fetch rejects its pending read; the catch must not restore
  // the previous conversation's submitted messages over the loaded one.
  await act(async () => {
    firstStream.error(new Error("aborted"));
    await Promise.resolve();
  });
  assert.ok(screen.getByText("Para desenvolver o cavalo."));
  assert.ok(screen.getByText("Por que Nf3?"));
  assert.equal(screen.queryByText("Pergunta em andamento"), null);
  assert.equal(screen.queryByText(/Rascunho em andamento/), null);
  assert.equal(screen.queryByText(/indisponível/), null);
});

for (const [body, message] of [
  [{ error: "rate_limit" }, "Muitas perguntas seguidas. Aguarde um minuto."],
  [{ error: "quota", reason: "site_limit" }, "O Mestre atingiu o limite de hoje. Volte amanhã."],
  [{ error: "quota", reason: "user_limit" }, "Você usou suas perguntas de hoje. Volte amanhã."],
  [{ error: "quota", reason: "conversation_limit" }, "Você atingiu o limite de conversas salvas. Exclua uma conversa antiga para começar uma nova."],
] as const) {
  test(`shows the localized message for ${"reason" in body ? body.reason : body.error}`, async (t) => {
    mockApi(t, () => Response.json(body, { status: 429 }));
    open();
    await screen.findByText("3 perguntas restantes hoje");
    ask();
    const notice = await screen.findByText(message);
    assert.ok(within(screen.getByRole("log")).getByText(message));
    assert.equal(notice.getAttribute("role"), "reason" in body && body.reason === "user_limit" ? "status" : "alert");
    if ("reason" in body && body.reason === "user_limit") {
      await screen.findByText("0 perguntas restantes hoje");
      ask("Outra pergunta");
      assert.ok((screen.getByRole("button", { name: "Enviar" }) as HTMLButtonElement).disabled);
    }
  });
}

test("new question aborts and clears the chat, and Escape aborts the next answer", async (t) => {
  const requests: { signal: AbortSignal; conversationId: string; history: unknown[] }[] = [];
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  mockApi(t, (init) => {
    requests.push({ ...JSON.parse(String(init.body)), signal: init.signal });
    return new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } }));
  });
  open();
  await screen.findByText("3 perguntas restantes hoje");
  ask();
  await screen.findByText("Escrevendo…");
  const firstStream = stream;
  await act(async () => firstStream.enqueue(new TextEncoder().encode("Resposta parcial")));
  assert.ok(screen.getByText("Resposta parcial"));
  fireEvent.click(screen.getByRole("button", { name: "Nova pergunta" }));
  assert.ok(requests[0].signal.aborted);
  assert.equal(screen.queryByText("Resposta parcial"), null);
  assert.equal(screen.queryByText("Qual é o plano?"), null);
  await act(async () => {
    firstStream.enqueue(new TextEncoder().encode("Resposta antiga"));
    firstStream.close();
  });
  assert.equal(screen.queryByText("Resposta antiga"), null);

  ask("Outra pergunta");
  await screen.findByText("Escrevendo…");
  assert.notEqual(requests[0].conversationId, requests[1].conversationId);
  assert.deepEqual(requests[1].history, []);
  fireEvent.keyDown(window, { key: "Escape" });
  assert.ok(requests[1].signal.aborted);
  assert.equal(screen.queryByRole("dialog"), null);
  await act(async () => stream.close());
});

test("SIG-1747: the desktop launcher is docked in chrome, not a fixed corner FAB", () => {
  render(<AskMasterWidget visible isMobile={false} />);
  const launcher = screen.getByRole("button", { name: "Pergunte ao Mestre" });
  assert.ok(launcher.hasAttribute("data-ask-master-launcher"));
  // Menu-bar sizing (h-[26px] like the other menubar buttons) with the
  // visible label; no fixed-position ancestor floats it over the dock.
  assert.ok(launcher.className.includes("h-[26px]"));
  assert.match(launcher.textContent ?? "", /Pergunte ao Mestre/);
  for (let node: HTMLElement | null = launcher; node; node = node.parentElement) {
    assert.equal(node.classList.contains("fixed"), false);
  }
});

test("SIG-1747: the mobile launcher is a 44px icon button for the top header", () => {
  render(<AskMasterWidget visible isMobile />);
  const launcher = screen.getByRole("button", { name: "Pergunte ao Mestre" });
  assert.ok(launcher.hasAttribute("data-ask-master-launcher"));
  assert.ok(launcher.className.includes("!size-11"));
  assert.equal(launcher.textContent?.trim(), "");
});

test("SIG-1747: the split provider/launcher/panel composition opens anchored under the menu bar", async (t) => {
  useStudioStore.setState({ user: { id: "user", email: null, displayName: null } });
  mockApi(t, () => new Response("Answer"));
  render(
    <AskMasterProvider visible isMobile={false}>
      <header><AskMasterLauncher /></header>
      <AskMasterPanel />
    </AskMasterProvider>,
  );
  const launcher = screen.getByRole("button", { name: "Pergunte ao Mestre" });
  assert.equal(launcher.closest("header"), launcher.parentElement);
  fireEvent.click(launcher);
  const dialog = await screen.findByRole("dialog", { name: "Pergunte ao Mestre" });
  assert.ok(dialog.classList.contains("top-[calc(2.25rem+0.5rem)]"));
  assert.equal(dialog.classList.contains("bottom-20"), false);
  await screen.findByText("3 perguntas restantes hoje");
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog"), null);
  assert.ok(document.activeElement === launcher, "focus returns to the docked launcher");
});

test("SIG-1747: closing falls back to the mounted launcher when the opening one unmounted", async (t) => {
  useStudioStore.setState({ user: { id: "user", email: null, displayName: null } });
  mockApi(t, () => new Response("Answer"));
  const ui = (withLauncher: boolean) => (
    <AskMasterProvider visible isMobile={false}>
      {withLauncher
        ? <AskMasterLauncher />
        : <button type="button" data-ask-master-launcher="">Remounted launcher</button>}
      <AskMasterPanel />
    </AskMasterProvider>
  );
  const { rerender } = render(ui(true));
  fireEvent.click(screen.getByRole("button", { name: "Pergunte ao Mestre" }));
  await screen.findByText("3 perguntas restantes hoje");
  // Simulate a breakpoint switch: the opening launcher unmounts and the
  // remounted chrome provides a different [data-ask-master-launcher].
  rerender(ui(false));
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog"), null);
  assert.ok(
    document.activeElement === screen.getByRole("button", { name: "Remounted launcher" }),
    "focus lands on the currently mounted launcher",
  );
});

test("SIG-1747: closing with no launcher mounted returns focus to the body", async (t) => {
  useStudioStore.setState({ user: { id: "user", email: null, displayName: null } });
  mockApi(t, () => new Response("Answer"));
  const ui = (withLauncher: boolean) => (
    <AskMasterProvider visible isMobile={false}>
      {withLauncher ? <AskMasterLauncher /> : null}
      <AskMasterPanel />
    </AskMasterProvider>
  );
  const { rerender } = render(ui(true));
  fireEvent.click(screen.getByRole("button", { name: "Pergunte ao Mestre" }));
  const dialog = await screen.findByRole("dialog", { name: "Pergunte ao Mestre" });
  rerender(ui(false));
  fireEvent.click(within(dialog).getByRole("button", { name: "Fechar Pergunte ao Mestre" }));
  assert.equal(screen.queryByRole("dialog"), null);
  assert.ok(document.activeElement === document.body, "focus is not stranded on the closed panel");
});

test("hides the launcher and closes the window in board-covering views", async (t) => {
  mockApi(t, () => Response.json({}));
  const { rerender } = open();
  await screen.findByText("3 perguntas restantes hoje");
  rerender(<AskMasterWidget visible={false} isMobile={false} />);
  assert.equal(screen.queryByRole("dialog"), null);
  assert.equal(screen.queryByRole("button", { name: "Pergunte ao Mestre" }), null);
  rerender(<AskMasterWidget visible isMobile={false} />);
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
});

test("previews and plays answer variations from the question's line", async (t) => {
  const state = useStudioStore.getState();
  state.playUciSequence(["e2e4", "e7e5"]);
  const original = state.active().tree.children[0];
  const questionFen = state.fen();
  useStudioStore.setState({ settings: { ...state.settings, moveNotation: "unicode" } });
  mockApi(t, () => new Response("Jogue [[1...c5 2.Nf3 d6]]. Evite [[2.Bh8]]."));
  open();
  await screen.findByText("3 perguntas restantes hoje");
  ask();

  const knight = await screen.findByRole("button", { name: "2.♘f3" });
  assert.match(screen.getByRole("log").textContent ?? "", /Evite 2\.Bh8\./);
  assert.equal(screen.queryByRole("button", { name: /Bh8/ }), null);

  fireEvent.mouseEnter(knight);
  assert.equal(useStudioStore.getState().enginePreview?.fen, original.fen);
  assert.deepEqual(useStudioStore.getState().insightMarks?.marks.arrows, [
    { from: "c7", to: "c5", color: "G" },
  ]);
  assert.equal(state.fen(), questionFen);
  fireEvent.mouseLeave(knight);
  assert.equal(useStudioStore.getState().enginePreview, null);
  assert.equal(useStudioStore.getState().insightMarks, null);

  fireEvent.click(knight);
  const branch = state.active().tree.children[0];
  assert.deepEqual(branch.children[0], original.children[0]);
  assert.equal(branch.children[1].san, "c5");
  assert.equal(branch.children[1].children[0].children[0].san, "d6");
  assert.deepEqual(state.active().path, [0, 1, 0]);
  assert.ok(screen.getByRole("dialog"));

  const inserted = state.active().tree;
  fireEvent.click(screen.getByRole("button", { name: "1...c5" }));
  assert.deepEqual(state.active().path, [0, 1]);
  assert.equal(state.active().tree, inserted);
});

test("history tabs query the game and position, reopen a transcript, and continue its ID", async (t) => {
  const chess = new Chess();
  const startFen = chess.fen();
  const { from, to, san } = chess.move("Nf3");
  const fen = chess.fen();
  const board = initial.active();
  useStudioStore.setState({ boards: [{
    ...board, title: "Minha partida", path: [0],
    tree: { startFen, children: [{ id: "move", from, to, san, uci: from + to, fen, children: [] }] },
  }] });
  const positionKey = bookKey(fen).toString();
  const rows = [{
    id: crypto.randomUUID(), positionKey, updatedAt: "2026-11-23T19:15:00Z", gameTitle: "Partida de ontem",
    firstQuestion: "Por que Nf3?", messageCount: 2, model: "modelo",
  }];
  const messages = [
    { role: "user", text: "Por que Nf3?" },
    { role: "assistant", text: "Para desenvolver o cavalo." },
  ];
  const lists: string[][] = [];
  const sends: Record<string, unknown>[] = [];
  let firstSignal: AbortSignal | null | undefined;
  let firstStream!: ReadableStreamDefaultController<Uint8Array>;
  const endpoint = "/api/ask-master/conversations";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/ask-master/quota") return Response.json({ questionsLeft: 3 });
    if (url === endpoint) {
      lists.push(JSON.parse(String(init.body)).positionKeys);
      return Response.json({ conversations: rows });
    }
    if (url === `${endpoint}?id=${rows[0].id}`) return Response.json({ ...rows[0], messages });
    assert.equal(url, "/api/ask-master");
    sends.push(JSON.parse(String(init.body)));
    if (sends.length === 1) {
      firstSignal = init.signal;
      return new Response(new ReadableStream<Uint8Array>({ start(controller) { firstStream = controller; } }));
    }
    return new Response("Centralize as peças.");
  });
  open({ isMobile: true });
  await screen.findByText("3 perguntas restantes hoje");
  ask("Pergunta em andamento");
  fireEvent.click(screen.getByRole("button", { name: /^Histórico/ }));
  const panel = screen.getByRole("tabpanel", { name: "Nesta partida" });
  await within(panel).findByText("Por que Nf3?");
  assert.ok(within(panel).getByText("Partida de ontem"));
  assert.ok(within(panel).getByText("2 mensagens · modelo"));
  assert.equal(panel.querySelector("time")?.dateTime, rows[0].updatedAt);
  fireEvent.click(screen.getByRole("tab", { name: "Nesta posição" }));
  const position = screen.getByRole("tabpanel", { name: "Nesta posição" });
  fireEvent.click(await within(position).findByRole("button", { name: "Abrir" }));
  await within(await screen.findByRole("log")).findByText("Para desenvolver o cavalo.");
  assert.equal(screen.getByRole("log").querySelector("time"), null);
  assert.ok(firstSignal?.aborted);
  await act(async () => firstStream.close());
  assert.equal(screen.queryByText("Pergunta em andamento"), null);
  ask("E agora?");
  await screen.findByText("Centralize as peças.");
  assert.deepEqual(lists.slice(0, 2), [[bookKey(startFen).toString(), positionKey], [positionKey]]);
  assert.equal(sends[1].conversationId, rows[0].id);
  assert.equal(sends[1].gameTitle, "Minha partida");
  assert.deepEqual(sends[1].history, messages);
});

test("deletion requires confirmation and removes the saved row without another list request", async (t) => {
  const row = {
    id: crypto.randomUUID(), updatedAt: "2026-11-23T19:15:00Z", firstQuestion: "Pergunta salva",
    messageCount: 2, model: "modelo",
  };
  const fetch = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/ask-master/quota") return Response.json({ questionsLeft: 3 });
    if (init.method === "POST") return Response.json({ conversations: [row] });
    assert.equal(url, `/api/ask-master/conversations?id=${row.id}`);
    assert.equal(init.method, "DELETE");
    return new Response(null, { status: 204 });
  });
  const deletes = () => fetch.mock.calls.filter(({ arguments: [, init] }) => init?.method === "DELETE").length;
  open({ isMobile: true });
  fireEvent.click(screen.getByRole("button", { name: "Histórico" }));
  const remove = await screen.findByRole("button", { name: "Excluir" });
  fireEvent.click(remove);
  let dialog = screen.getByRole("dialog", { name: "Excluir esta conversa?" });
  const dialogButtons = within(dialog).getAllByRole("button");
  // Happy DOM has no layout, so mark the confirmation buttons as visible to the focus trap.
  const sheet = screen.getByRole("dialog", { name: "Pergunte ao Mestre" });
  const sheetClose = within(sheet).getByRole("button", { name: "Fechar Pergunte ao Mestre" });
  Object.defineProperty(sheetClose, "offsetParent", { value: sheet });
  for (const button of dialogButtons) Object.defineProperty(button, "offsetParent", { value: dialog });
  const last = dialogButtons.at(-1)!;
  last.focus();
  fireEvent.keyDown(last, { key: "Tab" });
  assert.equal(document.activeElement, dialogButtons[0]);
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog", { name: "Excluir esta conversa?" }), null);
  assert.ok(screen.getByRole("dialog", { name: "Pergunte ao Mestre" }));
  assert.equal(deletes(), 0);
  fireEvent.click(remove);
  dialog = screen.getByRole("dialog", { name: "Excluir esta conversa?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Excluir" }));
  await screen.findByText("Nenhuma conversa salva.");
  assert.equal(deletes(), 1);
  assert.equal(screen.queryByText("Pergunta salva"), null);
  assert.equal(fetch.mock.calls.filter(({ arguments: [, init] }) => init?.method === "POST").length, 1);
});

test("checks the position dot only while open, debounces navigation and aborts stale lookups", async (t) => {
  const board = initial.active();
  const chess = new Chess(board.tree.startFen);
  const { from, to, san } = chess.move("Nf3");
  const fen = chess.fen();
  const tree = { ...board.tree, children: [{ id: "move", from, to, san, uci: from + to, fen, children: [] }] };
  useStudioStore.setState({ user: { id: "user", email: null, displayName: null }, boards: [{ ...board, tree }] });
  const requests: { keys: string[]; signal: AbortSignal | null | undefined }[] = [];
  const stale = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/ask-master/quota") return Response.json({ questionsLeft: 3 });
    assert.equal(url, "/api/ask-master/conversations");
    const keys = JSON.parse(String(init.body)).positionKeys;
    requests.push({ keys, signal: init.signal });
    return requests.length === 2 ? stale.promise : Response.json({ conversations: [{}] });
  });
  render(<AskMasterWidget visible isMobile={false} />);
  const launcher = screen.getByRole("button", { name: "Pergunte ao Mestre" });
  const dot = "Conversas salvas nesta posição";
  assert.equal(requests.length, 0);
  fireEvent.click(launcher);
  assert.equal(requests.length, 0);
  await screen.findByRole("img", { name: dot }, { timeout: 2000 });
  assert.deepEqual(requests[0].keys, [bookKey(tree.startFen).toString()]);
  act(() => useStudioStore.setState({ boards: [{ ...board, tree, path: [0] }] }));
  assert.equal(screen.queryByRole("img", { name: dot }), null);
  assert.equal(requests.length, 1);
  await waitFor(() => assert.equal(requests.length, 2), { timeout: 2000 });
  assert.deepEqual(requests[1].keys, [bookKey(fen).toString()]);
  fireEvent.click(launcher);
  assert.equal(requests[1].signal?.aborted, true);
  await act(async () => stale.resolve(Response.json({ conversations: [{}] })));
  assert.equal(screen.queryByRole("img", { name: dot }), null);
});

test("shows two starters at the starting position and updates them when Black is to move in a known opening", async (t) => {
  mockApi(t, () => new Response("Answer"));
  const chess = new Chess();
  const board = initial.active();
  open();
  await screen.findByText("3 perguntas restantes hoje");
  assert.ok(within(screen.getByRole("log")).getByText(/^Olá! Eu explico a posição do tabuleiro/));
  assert.ok(screen.getByRole("button", { name: "Explique esta posição e o plano das brancas" }));
  assert.ok(screen.getByRole("button", { name: "Quais são as partidas modelo desta linha?" }));
  assert.equal(screen.queryByRole("button", { name: /^Por onde começo a estudar/ }), null);

  const move = chess.move("d4");
  await act(async () => {
    useStudioStore.setState({
      boards: [{ ...board, path: [0], tree: { ...board.tree, children: [
        { id: "d4", san: move.san, uci: "d2d4", fen: chess.fen(), from: move.from, to: move.to, children: [] },
      ] } }],
    });
  });
  assert.ok(screen.getByRole("button", { name: "Explique esta posição e o plano das pretas" }));
  assert.match((await screen.findByRole("button", { name: /^Por onde começo a estudar/ })).textContent ?? "", /Peão/);
});

test("each starter sends its intent and headings render safely on their own lines", async (t) => {
  const chess = new Chess();
  const move = chess.move("d4");
  const board = initial.active();
  useStudioStore.setState({
    boards: [{ ...board, path: [0], tree: { ...board.tree, children: [
      { id: "d4", san: move.san, uci: "d2d4", fen: chess.fen(), from: move.from, to: move.to, children: [] },
    ] } }],
  });
  const bodies: { question: string; intent: string }[] = [];
  mockApi(t, (init) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response("### Conclusão\r\nJogue **no centro**.\n**<a>O plano</a>**\nAvance o peão.");
  });
  open();
  await screen.findByText("3 perguntas restantes hoje");
  for (const [name, intent] of [
    [/^Explique esta posição/, "explain"],
    [/^Quais são as partidas modelo/, "model-games"],
    [/^Por onde começo a estudar/, "study-opening"],
  ] as const) {
    const starter = await screen.findByRole("button", { name });
    const question = starter.textContent;
    fireEvent.click(starter);
    await screen.findByRole("heading", { name: "Conclusão" });
    assert.equal(screen.getByRole("heading", { name: "<a>O plano</a>" }).tagName, "H3");
    assert.equal(screen.getByText("no centro").tagName, "STRONG");
    assert.equal(screen.queryByRole("link"), null);
    assert.equal(screen.queryByRole("button", { name }), null);
    assert.equal(bodies.at(-1)?.question, question);
    assert.equal(bodies.at(-1)?.intent, intent);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Nova pergunta" })));
  }
});

test("opens only games from the question's pack in a new board at the question FEN", async (t) => {
  const state = useStudioStore.getState();
  t.after(() => useStudioStore.setState({
    activeBoardId: initial.activeBoardId, boards: initial.boards, statusMessage: null,
  }));
  useStudioStore.setState({ settings: { ...state.settings, gamePreviewEnabled: true } });
  state.playUciSequence(["e2e4", "e7e5"]);
  const questionFen = state.fen();
  const sourceBoardId = state.active().id;
  const gameRequest = Promise.withResolvers<Response>();
  const fetch = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/ask-master/quota") return Response.json({ questionsLeft: 3 });
    if (url.startsWith("/api/xd-database/games?")) {
      return Response.json({
        games: [{ id: 42, white: "Short", black: "Van der Wiel", date: "2002.05.04", result: "1-0" }],
        nextCursor: null,
      });
    }
    if (url === "/api/xd-database/game/42") return gameRequest.promise;
    if (url.startsWith("/api/explorer?") || url.startsWith("/api/xd-database/tree?")) {
      return new Response(null, { status: 503 });
    }
    assert.equal(url, "/api/ask-master");
    const { context, xdRelease } = JSON.parse(String(init.body));
    assert.equal(xdRelease, XD_DATABASE_VERSION);
    assert.equal(context.xdRelease, undefined);
    assert.equal(context.fen, questionFen);
    assert.deepEqual(context.xdGames.map(({ id }: { id: string }) => id), ["42"]);
    return new Response("Veja {{game:42}}. Outro exemplo {{game:99}}.");
  });

  open();
  await screen.findByText("3 perguntas restantes hoje");
  ask();
  const chip = await screen.findByRole("button", { name: "Short – Van der Wiel, 2002" });
  assert.match(screen.getByRole("log").textContent ?? "", /Outro exemplo \./);
  assert.doesNotMatch(screen.getByRole("log").textContent ?? "", /\{\{game:/);

  await act(async () => state.playUciSequence(["g1f3"]));
  const laterFen = state.fen();
  assert.notEqual(laterFen, questionFen);
  fireEvent.click(chip);
  assert.equal(useStudioStore.getState().statusMessage, "Carregando partida…");
  assert.equal(state.active().id, sourceBoardId);
  await act(async () => gameRequest.resolve(new Response("1. e4 e5 2. Nf3 Nc6 *")));

  assert.notEqual(state.active().id, sourceBoardId);
  assert.equal(state.active().preview, false);
  assert.equal(state.active().title, "Short – Van der Wiel, 2002");
  assert.equal(state.fen(), questionFen);
  assert.deepEqual(state.active().path, [0, 0]);
  assert.equal(useStudioStore.getState().boards.length, initial.boards.length + 1);
  assert.equal(useStudioStore.getState().boards.find(({ id }) => id === sourceBoardId)?.path.length, 3);
  assert.equal(useStudioStore.getState().statusMessage, null);
  const gameUrls = fetch.mock.calls.map(({ arguments: [url] }) => String(url))
    .filter((url) => url.startsWith("/api/xd-database/game/"));
  assert.deepEqual(gameUrls, ["/api/xd-database/game/42"]);
});

test("expands and reduces the desktop dialog and returns focus on close", async (t) => {
  mockApi(t, () => new Response("Answer"));
  open();
  await screen.findByText("3 perguntas restantes hoje");
  const dialog = screen.getByRole("dialog", { name: "Pergunte ao Mestre" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Expandir" }));
  assert.ok(dialog.classList.contains("w-[560px]"));
  assert.ok(dialog.classList.contains("h-[720px]"));
  fireEvent.click(within(dialog).getByRole("button", { name: "Reduzir" }));
  assert.ok(dialog.classList.contains("w-[380px]"));
  fireEvent.click(within(dialog).getByRole("button", { name: "Fechar Pergunte ao Mestre" }));
  assert.equal(screen.queryByRole("dialog"), null);
  assert.ok(document.activeElement === screen.getByRole("button", { name: "Pergunte ao Mestre" }), "focus returns to the launcher");
});

test("the mobile composer keeps Shift+Enter and IME Enter available and submits on Enter", async (t) => {
  const post = mockApi(t, () => new Response("Resposta"));
  open({ isMobile: true });
  await screen.findByText("3 perguntas restantes hoje");
  const dialog = screen.getByRole("dialog");
  assert.equal(within(dialog).queryByRole("button", { name: "Expandir" }), null);
  const question = within(dialog).getByRole("textbox", { name: "Sua pergunta" });
  fireEvent.change(question, { target: { value: "Primeira linha" } });
  assert.equal(fireEvent.keyDown(question, { key: "Enter", shiftKey: true }), true);
  assert.equal(fireEvent.keyDown(question, { key: "Enter", isComposing: true }), true);
  assert.equal(post.mock.calls.filter(({ arguments: [url] }) => url === "/api/ask-master").length, 0);
  // Happy DOM does not insert the newline as a default action for keydown.
  fireEvent.change(question, { target: { value: "Primeira linha\nSegunda linha" } });
  assert.equal(fireEvent.keyDown(question, { key: "Enter" }), false);
  await screen.findByText("Resposta");
  const [, request] = post.mock.calls.find(({ arguments: [url] }) => url === "/api/ask-master")!.arguments;
  assert.ok(request);
  assert.equal(JSON.parse(String(request.body)).question, "Primeira linha\nSegunda linha");
});

test("shows a Master name and message times and copies the answer as plain text", async (t) => {
  const copy = t.mock.method(navigator.clipboard, "writeText", async () => {});
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  mockApi(t, () => new Response("### Plano\n**Jogue** [[1.e4 e5]]. {{game:42}}"));
  open();
  await screen.findByText("3 perguntas restantes hoje");
  ask();
  const copyButton = await screen.findByRole("button", { name: "Copiar" });
  const log = screen.getByRole("log");
  assert.ok(within(log).getByText("Mestre"));
  const timestamps = [...log.querySelectorAll("time")];
  assert.equal(timestamps.length, 2);
  for (const time of timestamps) {
    assert.equal(time.dateTime, new Date(now).toISOString());
    assert.equal(time.textContent, new Intl.DateTimeFormat("pt-br", { hour: "2-digit", minute: "2-digit" }).format(now));
  }
  fireEvent.click(copyButton);
  assert.ok(await screen.findByRole("button", { name: "Copiado" }));
  assert.deepEqual(copy.mock.calls[0].arguments, ["Plano\nJogue 1.e4 e5."]);
});

for (const [status, message] of [
  [503, "O Mestre está indisponível agora. Tente novamente mais tarde."],
  [401, "Entre para perguntar ao Mestre"],
] as const) {
  test(`shows a notice for an Ask the Master response with status ${status}`, async (t) => {
    mockApi(t, () => new Response(null, { status }));
    open();
    await screen.findByText("3 perguntas restantes hoje");
    ask();
    await screen.findByText(message);
    const alert = screen.getByRole("alert");
    assert.equal(alert.textContent, message);
    assert.ok(alert.parentElement?.parentElement?.querySelector("svg"));
    if (status === 401) assert.ok(screen.getByRole("link", { name: "Entrar" }));
    else assert.ok(screen.getByRole("log").contains(alert));
  });
}

test("Escape closes the level menu before the chat dialog", async (t) => {
  mockApi(t, () => new Response("Answer"));
  open({ isMobile: true });
  await screen.findByText("3 perguntas restantes hoje");
  const level = screen.getByRole("button", { name: "Nível: 1600–2000" });
  fireEvent.click(level);
  const option = screen.getByRole("menuitemradio", { name: "Até 1600" });
  await waitFor(() => assert.ok(document.activeElement === option, "menu focuses the first option"));
  fireEvent.keyDown(option, { key: "Escape" });
  assert.equal(screen.queryByRole("menu"), null);
  assert.ok(screen.getByRole("dialog"));
  assert.ok(document.activeElement === level, "focus returns to the level chip");
  fireEvent.keyDown(level, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog"), null);
  assert.ok(document.activeElement === screen.getByRole("button", { name: "Pergunte ao Mestre" }), "focus returns to the launcher");
});
