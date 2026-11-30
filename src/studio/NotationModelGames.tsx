import { XD_LEGACY_RELEASE } from "@/src/lib/xd-database/manifest";
import type { ModelGame } from "@/src/chess/model-games";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import { openXdGame } from "./open-xd-game";
import { Button } from "./ui/Button";
import { PlayerCell } from "./ui/PlayerCell";

export function NotationModelGames({ games, fen, locale }: {
  games: readonly ModelGame[];
  fen: string;
  locale: SiteLocale;
}) {
  const title = tPanels(locale, "notation.modelGames.title");
  return (
    <section aria-label={title} className="max-h-[40%] shrink-0 overflow-auto border-b border-studio-border-subtle px-3 py-2 text-dense">
      {games.length ? (
        <>
          <h3 className="font-semibold text-studio-muted">{title}</h3>
          <ul className="mt-1 divide-y divide-studio-border-subtle">
            {games.map(game => (
              <li key={game.id} className="flex flex-wrap items-center justify-between gap-x-3 py-1">
                <div className="min-w-0">
                  <PlayerCell name={game.white} rating={game.whiteElo} />
                  <PlayerCell name={game.black} rating={game.blackElo} />
                </div>
                <span className="tabular-nums text-studio-muted">{game.year ?? "—"} · {game.result}</span>
                <Button size="sm" variant="ghost" onClick={() => void openXdGame({
                  id: String(game.id),
                  xdRelease: game.xdRelease ?? XD_LEGACY_RELEASE,
                  title: `${game.white} vs ${game.black}`,
                  atFen: fen,
                  openInNewBoard: true,
                }, locale)}>
                  {tPanels(locale, "notation.modelGames.open")}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-studio-muted">{tPanels(locale, "notation.modelGames.empty")}</p>
      )}
    </section>
  );
}
