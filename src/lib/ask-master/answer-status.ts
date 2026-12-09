export const answerStatus = {
  analyzing: "\0status:analyzing\n",
  checking: "\0status:checking\n",
};

/**
 * Sent instead of (never in addition to) the already-streamed provisional
 * text when the verified answer differs from it: the client discards the
 * text received so far and renders what follows as the answer (SIG-1725).
 */
export const answerReplaceFrame = "\0replace\n";

export type AnswerFrameHandlers = {
  onStatus: (status: keyof typeof answerStatus) => void;
  onText: (text: string) => void;
  onReplace: () => void;
};

/**
 * Drains every complete `\0…\n` frame and text segment out of `pending`,
 * reporting them in order, and returns the unconsumed remainder. A frame
 * split across chunks stays in the remainder until its newline arrives;
 * text before a split frame is still reported. Unknown frames are dropped,
 * as before, so a newer server frame never renders as answer text.
 */
export function drainAnswerFrames(pending: string, handlers: AnswerFrameHandlers): string {
  while (pending) {
    const nul = pending.indexOf("\0");
    if (nul === -1) {
      handlers.onText(pending);
      return "";
    }
    if (nul > 0) {
      handlers.onText(pending.slice(0, nul));
      pending = pending.slice(nul);
      continue;
    }
    const end = pending.indexOf("\n");
    if (end === -1) return pending;
    const frame = pending.slice(0, end + 1);
    pending = pending.slice(end + 1);
    if (frame === answerStatus.analyzing) handlers.onStatus("analyzing");
    else if (frame === answerStatus.checking) handlers.onStatus("checking");
    else if (frame === answerReplaceFrame) handlers.onReplace();
  }
  return "";
}
