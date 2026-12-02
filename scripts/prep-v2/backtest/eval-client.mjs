export function mapServiceResponse(r) {
  return {
    fen: r.fen,
    positionKey: r.position_key,
    budget: r.budget,
    stockfish: {
      depth: r.stockfish.depth,
      nodes: r.stockfish.nodes,
      bestMove: r.stockfish.best_move ?? null,
      lines: (r.stockfish.lines ?? []).map((l) => ({
        move: l.move,
        pv: l.pv ?? [],
        cp: l.cp ?? null,
        mate: l.mate ?? null,
        wdl: l.wdl ?? null,
        depth: l.depth,
        nodes: l.nodes,
      })),
    },
    maia: {
      elo: r.maia.elo,
      oppoElo: r.maia.oppo_elo,
      moves: (r.maia.moves ?? []).map((m) => ({
        uci: m.uci,
        prob: m.prob,
        rawProb: m.raw_prob,
      })),
      rawChances: r.maia.raw_chances ?? null,
      expectedScoreWhite: r.maia.expected_score_white ?? null,
      expectedScoreStm: r.maia.expected_score_stm ?? null,
    },
  };
}

export function createHttpEvaluator(evalUrl = "http://127.0.0.1:8765", { defaultSearchDepth = null, chunkSize = 48 } = {}) {
  const baseUrl = evalUrl.replace(/\/+$/, "");
  return {
    async evaluateBatch(requests) {
      const results = [];
      for (let i = 0; i < requests.length; i += chunkSize) {
        const chunk = requests.slice(i, i + chunkSize);
        const body = JSON.stringify({
          positions: chunk.map((req) => ({
            fen: req.fen,
            history_fens: req.historyFens ?? null,
            elo: req.elo,
            oppo_elo: req.oppoElo ?? null,
            budget: req.budget ?? "search",
            depth: req.depth ?? (req.budget === "deep_leaf" ? null : defaultSearchDepth),
            multipv: req.multipv ?? 5,
            previous_uci: req.previousUci ?? null,
            use_cache: true,
          })),
        });

        let data = null;
        let lastErr = null;
        for (let attempt = 1; attempt <= 5; attempt += 1) {
          try {
            const resp = await fetch(`${baseUrl}/eval/batch`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body,
            });
            if (!resp.ok) {
              const text = await resp.text();
              throw new Error(`Eval service error (${resp.status}): ${text}`);
            }
            data = await resp.json();
            break;
          } catch (err) {
            lastErr = err;
            if (attempt < 5) {
              const delayMs = attempt === 1 ? 2000 : 5000;
              await new Promise((r) => setTimeout(r, delayMs));
            }
          }
        }
        if (!data) throw lastErr;
        results.push(...data.results.map(mapServiceResponse));
      }
      return results;
    },
  };
}
