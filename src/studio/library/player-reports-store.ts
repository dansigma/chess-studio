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
    saveLocalReports(reports, userId);
    set({ reports });
  }

  function saveReport(report: PlayerReport) {
    const reports = get().reports.filter((item) => item.id !== report.id);
    const owner = userId;
    storeReports(mergeReports([report], reports));
    if (owner) {
      void enqueueRemote(() => persistRemoteReport(report, owner));
    }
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
    hydrate: async (owner) => {
      userId = owner;
      const request = ++hydration;
      const local = loadLocalReports(owner);
      set({ reports: local });
      if (!owner) {
        return;
      }
      const initialIds = new Set(local.map((report) => report.id));
      await enqueueRemote(async () => {
        if (request !== hydration) {
          return;
        }
        const remote = await loadRemoteReports(owner);
        if (request !== hydration) {
          return;
        }
        const current = get().reports;
        const currentIds = new Set(current.map((report) => report.id));
        // A report deleted while the list was in flight must stay deleted.
        const surviving = remote.filter((report) => !initialIds.has(report.id) || currentIds.has(report.id));
        storeReports(mergeReports(current, surviving));
      });
    },
    create: ({ accounts, myColor, filters, gameLimit, name, locale }) => {
      const player = accounts[0];
      if (!player) {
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
      storeReports(remaining);
      if (owner) {
        void enqueueRemote(() => deleteRemoteReport(id, owner));
      }
    },
    touch: (id) => editReport(id, {}),
    update: editReport,
  };
});
