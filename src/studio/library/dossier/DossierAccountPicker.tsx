"use client";

import { tLibrary } from "@/src/i18n/library-strings";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import type { PlayerHit } from "@/src/lib/player-types";
import { useStudioStore } from "@/src/store/studio-store";
import { PlayerHitRow } from "../../PlayerHitRow";
import { Button } from "../../ui/Button";
import { SearchInput } from "../../ui/Controls";
import { usePlayerSearch } from "../use-player-search";

export function DossierAccountPicker({
  joinedIds,
  onSelect,
  onClose,
}: {
  joinedIds: ReadonlySet<string>;
  onSelect: (hit: PlayerHit) => void;
  onClose: () => void;
}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const { query, setQuery, searching, hits, loading, failedSources } = usePlayerSearch({ includeXd: true });

  return (
    <div
      className="flex flex-col gap-1.5 rounded border border-studio-border-subtle bg-studio-hover/30 p-2"
      data-testid="dossier-account-picker"
    >
      <div className="flex items-center gap-1.5">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder={tLibrary(locale, "library.dossier.addAccountSearch")}
          label={tLibrary(locale, "library.dossier.addAccount")}
          clearLabel={tLibrary(locale, "library.players.clear")}
          autoFocus
          className="min-w-0 flex-1"
        />
        <Button size="sm" variant="ghost" onClick={onClose}>
          {tLibrary(locale, "library.dossier.addAccountCancel")}
        </Button>
      </div>
      {searching ? (
        <div className="max-h-56 overflow-y-auto">
          {loading ? (
            <p role="status" className="px-2 py-1 text-caption text-studio-faint">
              {tLibrary(locale, "library.players.searching")}
            </p>
          ) : null}
          {!loading && hits.length === 0 ? (
            <p className="px-2 py-1 text-caption text-studio-faint">
              {tLibrary(locale, "library.players.none")}
            </p>
          ) : null}
          {failedSources.includes("xadrez-digital") ? (
            <p role="status" className="px-2 py-1 text-caption text-studio-warning-fg">
              {tPanels(locale, "players.searchUnavailable", {
                source: tPanels(locale, "explorer.source.xadrez-digital"),
              })}
            </p>
          ) : null}
          {hits.map((hit) => {
            const alreadyJoined = joinedIds.has(hit.id);
            return (
              <PlayerHitRow
                key={hit.id}
                player={hit}
                active={alreadyJoined}
                bookmarked={false}
                hideColors
                onOpen={() => {
                  if (!alreadyJoined) {
                    onSelect(hit);
                    onClose();
                  }
                }}
              />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
