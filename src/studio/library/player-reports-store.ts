import { create } from "zustand";
import type { SiteLocale } from "@/src/i18n/locale";
import {
  defaultReportName,
  deleteRemoteReport,
  loadLocalReports,
  loadRemoteReports,
  mergeReports,
  persistRemoteReport,
  readPlayerReport,
  saveLocalReports,
  type PlayerReport,
} from "@/src/lib/player-reports";

export type PlayerReportSettings = Pick<PlayerReport, "accounts" | "myColor" | "filters" | "gameLimit">;
export type CreatePlayerReport = PlayerReportSettings & { name?: string; locale: SiteLocale };

type PlayerReportsState = {
  reports: PlayerReport[];
  ownerId: string | null;
  gameCounts: Record<string, number>;
  rememberGameCount: (id: string, count: number) => void;
  hydrating: boolean;
  hydrate: (userId: string | null) => Promise<void>;
  create: (input: CreatePlayerReport) => PlayerReport | null;
  rename: (id: string, name: string) => void;
  delete: (id: string) => void;
  touch: (id: string) => void;
  update: (id: string, settings: Partial<PlayerReportSettings>) => void;
};

export const usePlayerReportsStore = create<PlayerReportsState>((set, get) => {
  let userId: string | null = null;
  let hydration = 0;
  // Ids deleted while the current hydration's remote list is in flight.
  let deletedDuringHydration = new Set<string>();
  let remoteQueue = Promise.resolve();

  // Keep writes in local edit order, including a delete following an upsert.
  function enqueueRemote(operation: () => Promise<void>): Promise<void> {
    remoteQueue = remoteQueue.then(operation).catch((error: unknown) => {
      // Local storage keeps the report changes if the remote request fails.
      console.warn("Saved report sync failed", error);
    });
    return remoteQueue;
  }

  function storeReports(reports: PlayerReport[]) {
    if (userId) saveLocalReports(reports, userId);
    set((state) => ({
      reports,
      gameCounts: Object.fromEntries(reports.flatMap(({ id }) =>
        state.gameCounts[id] === undefined ? [] : [[id, state.gameCounts[id]]],
      )),
    }));
  }

  function saveReport(report: PlayerReport) {
    const owner = userId;
    if (!owner) return;
    const reports = get().reports.filter((item) => item.id !== report.id);
    storeReports(mergeReports([report], reports));
    void enqueueRemote(() => persistRemoteReport(report, owner));
  }

  function editReport(id: string, changes: Partial<PlayerReportSettings & { name: string }>) {
    const current = get().reports.find((report) => report.id === id);
    if (!current) {
      return;
    }
    const report = readPlayerReport({
      ...current,
      ...changes,
      updatedAt: Math.max(Date.now(), current.updatedAt + 1),
    });
    if (report) {
      saveReport(report);
    }
  }

  return {
    reports: [],
    ownerId: null,
    gameCounts: {},
    rememberGameCount: (id, count) => set((state) =>
      state.reports.some((report) => report.id === id) && state.gameCounts[id] !== count
        ? { gameCounts: { ...state.gameCounts, [id]: count } }
        : state,
    ),
    hydrating: false,
    hydrate: async (owner) => {
      userId = owner;
      const request = ++hydration;
      // Reports need an account; a guest sees none.
      if (!owner) {
        set({ reports: [], ownerId: null, hydrating: false, gameCounts: {} });
        return;
      }
      const local = loadLocalReports(owner);
      set({ reports: local, ownerId: owner, hydrating: true, gameCounts: {} });
      deletedDuringHydration = new Set();
      const deleted = deletedDuringHydration;
      const cached = new Map(local.map((report) => [report.id, report.updatedAt]));
      await enqueueRemote(async () => {
        if (request !== hydration) {
          return;
        }
        const remote = await loadRemoteReports(owner);
        if (request !== hydration) {
          return;
        }
        // The account is the source of truth: the cached copy only survives
        // for reports created or edited while the list was in flight, and a
        // report deleted meanwhile stays deleted.
        const edited = get().reports.filter((report) => cached.get(report.id) !== report.updatedAt);
        const surviving = remote.filter((report) => !deleted.has(report.id));
        storeReports(mergeReports(edited, surviving));
      });
      if (request === hydration) set({ hydrating: false });
    },
    create: ({ accounts, myColor, filters, gameLimit, name, locale }) => {
      const player = accounts[0];
      if (!player || !userId) {
        return null;
      }
      const now = Date.now();
      const report = readPlayerReport({
        id: crypto.randomUUID(),
        name: name ?? defaultReportName(player, myColor, locale),
        accounts, myColor, filters, gameLimit,
        createdAt: now,
        updatedAt: now,
      });
      if (report) {
        saveReport(report);
      }
      return report;
    },
    rename: (id, name) => editReport(id, { name }),
    delete: (id) => {
      const current = get().reports;
      const remaining = current.filter((report) => report.id !== id);
      if (remaining.length === current.length) {
        return;
      }
      const owner = userId;
      if (!owner) return;
      deletedDuringHydration.add(id);
      storeReports(remaining);
      void enqueueRemote(() => deleteRemoteReport(id, owner));
    },
    touch: (id) => editReport(id, {}),
    update: editReport,
  };
});
