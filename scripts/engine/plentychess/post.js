/* global ENVIRONMENT_IS_PTHREAD, ENVIRONMENT_IS_WORKER, ENVIRONMENT_IS_NODE, Module, addOnPostRun */
// Worker glue for PlentyChess WASM.
// Appended via --post-js so that on the main worker (never inside pthread
// workers) UCI commands arrive via postMessage and stdout lines are posted back.

(function () {
  if (typeof ENVIRONMENT_IS_PTHREAD !== "undefined" && ENVIRONMENT_IS_PTHREAD) {
    return;
  }

  let sendLine = null;
  let attachOnMessage = null;

  if (
    typeof ENVIRONMENT_IS_NODE !== "undefined" &&
    ENVIRONMENT_IS_NODE &&
    typeof require === "function"
  ) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const wt = require("worker_threads");
      if (!wt.isMainThread && wt.parentPort) {
        const port = wt.parentPort;
        sendLine = function (line) {
          port.postMessage(String(line));
        };
        attachOnMessage = function (handler) {
          port.on("message", function (data) {
            handler(String(data));
          });
        };
      }
    } catch {
      // Running on Node main thread without worker_threads; leave stdout/CLI as-is.
    }
  } else if (typeof ENVIRONMENT_IS_WORKER !== "undefined" && ENVIRONMENT_IS_WORKER) {
    sendLine = function (line) {
      postMessage(String(line));
    };
    attachOnMessage = function (handler) {
      self.onmessage = function (event) {
        handler(String(event.data));
      };
    };
  }

  if (!sendLine || !attachOnMessage) {
    return;
  }

  out = sendLine;
  Module["print"] = sendLine;

  const pendingCommands = [];
  let uciCommand = null;

  function dispatchCommand(cmd) {
    if (!uciCommand) {
      pendingCommands.push(cmd);
      return;
    }
    uciCommand(cmd);
    if (cmd === "quit" && typeof self !== "undefined" && typeof self.close === "function") {
      try {
        self.close();
      } catch {
        // Ignore close errors in non-WebWorker environments.
      }
    }
  }

  attachOnMessage(dispatchCommand);

  function onReady() {
    uciCommand = Module.cwrap("uci_command", null, ["string"]);
    while (pendingCommands.length > 0) {
      const cmd = pendingCommands.shift();
      dispatchCommand(cmd);
    }
  }

  if (typeof addOnPostRun === "function") {
    addOnPostRun(onReady);
  } else {
    const prev = Module["postRun"];
    Module["postRun"] = prev ? (Array.isArray(prev) ? prev.concat([onReady]) : [prev, onReady]) : [onReady];
  }
})();
