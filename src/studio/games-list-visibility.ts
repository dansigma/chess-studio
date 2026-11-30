// SIG-1582: the games prefetch only runs while a games list that follows the
// board is on screen. Dockview keeps hidden tabs mounted, so ask the DOM.
const lists = new Set<Element>();

/** Ref callback of a games list that follows the board. */
export function trackGamesList(element: Element | null) {
  if (!element) return;
  lists.add(element);
  return () => {
    lists.delete(element);
  };
}

export function gamesListVisible(): boolean {
  return [...lists].some((element) => element.checkVisibility?.({ visibilityProperty: true }) ?? element.isConnected);
}
