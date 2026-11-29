"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { importPgn } from "@/src/chess/pgn";
import { writeCourseStudyImport } from "@/src/chess/share-board";
import { StudyBoard } from "@/src/courses/ui/StudyBoard";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { Button } from "./ui/Button";

type Snapshot = {
  title: string;
  pgn: string;
  orientation: "white" | "black";
};

export function SharedBoardView({ token }: { token: string }) {
  const router = useRouter();
  const locale = useStudioStore((state) => state.settings.locale);
  const [snapshot, setSnapshot] = useState<Snapshot | "unavailable" | "failed" | null>(null);
  const [openFailed, setOpenFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/shared-boards/view/${encodeURIComponent(token)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.status === 404) {
          setSnapshot("unavailable");
        } else if (response.ok) {
          setSnapshot(await response.json());
        } else {
          setSnapshot("failed");
        }
      } catch {
        if (!controller.signal.aborted) setSnapshot("failed");
      }
    }
    void load();
    return () => controller.abort();
  }, [token]);

  const board = useMemo(() => {
    if (!snapshot || typeof snapshot === "string") return null;
    const { tree } = importPgn(snapshot.pgn);
    // The snapshot includes its PGN tags. Display the movetext, including all
    // variations and comments, beside the board.
    const movetext = snapshot.pgn.replace(/^(?:\[[^\r\n]*\][ \t]*\r?\n)+/, "").trim();
    return { ...snapshot, tree, movetext };
  }, [snapshot]);

  if (!board) {
    const key = snapshot === "unavailable" ? "chrome.shared.unavailable"
      : snapshot === "failed" ? "chrome.shared.viewFailed" : "chrome.shared.loading";
    return <main className="mx-auto max-w-5xl p-6"><p role="status">{tStudioChrome(locale, key)}</p></main>;
  }

  function openInStudio(snapshot: Snapshot) {
    const { title, pgn, orientation } = snapshot;
    if (!writeCourseStudyImport({ title, pgn, orientation, kind: "shared" })) {
      setOpenFailed(true);
      return;
    }
    router.push("/studio");
  }

  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-6">
      <header className="mb-5 flex flex-wrap items-center gap-4">
        <h1 className="min-w-0 grow break-words text-2xl font-semibold">{board.title}</h1>
        <Button variant="primary" onClick={() => openInStudio(board)}>
          {tStudioChrome(locale, "chrome.shared.open")}
        </Button>
      </header>
      {openFailed ? <p role="alert" className="mb-4 text-studio-danger">{tStudioChrome(locale, "chrome.shared.openFailed")}</p> : null}
      <div className="grid gap-5 md:grid-cols-2">
        <div className="aspect-square">
          <StudyBoard id="shared-board" fen={board.tree.startFen} orientation={board.orientation} marks={board.tree.startMarks} />
        </div>
        <div className="whitespace-pre-wrap break-words rounded-lg border border-studio-border bg-studio-panel p-4 leading-relaxed">
          {board.movetext}
        </div>
      </div>
    </main>
  );
}
