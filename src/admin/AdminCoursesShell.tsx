"use client";

import { useState } from "react";
import type { ReviewQueueRowData } from "@/app/admin/courses/actions";
import { useStudioStore } from "@/src/store/studio-store";
import { SiteHeader } from "@/src/site/SiteHeader";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { CourseReviewQueue } from "./CourseReviewQueue";
import { CoursesOverviewView } from "./CoursesOverviewView";
import { tAdminDashboard } from "./dashboard-strings";

type Tab = "queue" | "overview";

// SIG-1396: /admin/courses page shell. Holds the undecided-course count so the
// SiteHeader review badge drops as the admin approves or rejects courses,
// instead of keeping the count from the server render.
// SIG-1656: two tabs, the review queue and the courses overview. Both stay
// mounted (hidden) once opened so queue decisions and the overview's sort
// and filters survive a tab switch.
export function AdminCoursesShell({ initialRows }: { initialRows: ReviewQueueRowData[] }) {
  const locale = useStudioStore((state) => state.settings.locale);
  const [remaining, setRemaining] = useState(initialRows.length);
  const [tab, setTab] = useState<Tab>("queue");
  const [overviewOpened, setOverviewOpened] = useState(false);
  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "queue", label: tAdminDashboard(locale, "admin.overview.tab.queue") },
    { id: "overview", label: tAdminDashboard(locale, "admin.overview.tab.overview") },
  ];
  return (
    <div className="min-h-full bg-studio-bg text-studio-fg">
      <SiteHeader admin isAdmin reviewCount={remaining} />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className={`mx-auto px-4 py-6 outline-none sm:px-6 ${tab === "overview" ? "max-w-[88rem]" : "max-w-5xl"}`}>
        <div role="tablist" aria-label={tAdminDashboard(locale, "admin.overview.tabs")} className="mb-5 flex gap-1 border-b border-studio-border">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`admin-courses-tab-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls={`admin-courses-panel-${item.id}`}
              onClick={() => {
                setTab(item.id);
                if (item.id === "overview") setOverviewOpened(true);
              }}
              className={`-mb-px border-b-2 px-3 py-2 text-body font-medium ${
                tab === item.id ? "border-studio-accent text-studio-fg" : "border-transparent text-studio-muted hover:text-studio-fg"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="admin-courses-panel-queue" aria-labelledby="admin-courses-tab-queue" hidden={tab !== "queue"}>
          <CourseReviewQueue initialRows={initialRows} onRemainingChange={setRemaining} />
        </div>
        <div role="tabpanel" id="admin-courses-panel-overview" aria-labelledby="admin-courses-tab-overview" hidden={tab !== "overview"}>
          {overviewOpened ? <CoursesOverviewView /> : null}
        </div>
      </main>
    </div>
  );
}
