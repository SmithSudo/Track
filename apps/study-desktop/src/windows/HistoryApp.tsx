import { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import * as api from "../api";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { ThemeController } from "../components/ThemeController";
import {
  categoryBadgeClass,
  categoryLabel,
  formatClockSeconds,
  formatHoursMinutes,
  formatLocalDateTime,
} from "../format";
import { useRevisionGuard } from "../hooks/useRevisionGuard";
import { useTheme } from "../hooks/useTheme";
import {
  EVENT_BACKLOG_CHANGED,
  EVENT_FOCUS_CHANGED,
  EVENT_SESSION_CHANGED,
  type BacklogChangedPayload,
  type FocusChangedPayload,
  type ItemCategory,
  type SessionChangedPayload,
  type StudyHistoryView,
} from "../types";

const CATEGORY_TABS: Array<{ value: ItemCategory | null; label: string }> = [
  { value: null, label: "All" },
  { value: "project", label: "Projects" },
  { value: "skill", label: "Skills" },
  { value: "topic", label: "Topics" },
];

export function HistoryApp() {
  const { shouldApply, isNewerEvent } = useRevisionGuard();
  const { rootSurfaceClass } = useTheme();

  const [categoryFilter, setCategoryFilter] = useState<ItemCategory | null>(
    null,
  );
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [history, setHistory] = useState<StudyHistoryView | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const showError = useCallback((err: unknown) => {
    const parsed = api.parseApiError(err);
    setErrorText(`${parsed.code}: ${parsed.message}`);
  }, []);

  const fetchHistory = useCallback(async () => {
    try {
      const trimmedSearch = searchQuery.trim();
      const res = await api.listSessionHistory({
        category: categoryFilter,
        search: trimmedSearch.length > 0 ? trimmedSearch : null,
      });
      if (shouldApply(res.revision)) {
        setHistory(res.data);
      }
    } catch (err) {
      showError(err);
    }
  }, [categoryFilter, searchQuery, shouldApply, showError]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  useEffect(() => {
    const unlistenPromises = [
      listen<SessionChangedPayload>(EVENT_SESSION_CHANGED, (event) => {
        if (!isNewerEvent(event.payload.revision)) return;
        void fetchHistory();
      }),
      listen<BacklogChangedPayload>(EVENT_BACKLOG_CHANGED, (event) => {
        if (!isNewerEvent(event.payload.revision)) return;
        void fetchHistory();
      }),
      listen<FocusChangedPayload>(EVENT_FOCUS_CHANGED, (event) => {
        if (!isNewerEvent(event.payload.revision)) return;
        void fetchHistory();
      }),
    ];

    return () => {
      for (const promise of unlistenPromises) {
        void promise.then((unlisten) => unlisten());
      }
    };
  }, [fetchHistory, isNewerEvent]);

  const hasActiveSession = useMemo(
    () => Boolean(history?.sessions.some((s) => s.ended_at === null)),
    [history],
  );

  useEffect(() => {
    if (!hasActiveSession) {
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasActiveSession]);

  const handleRaiseMain = async () => {
    try {
      const mainWin = await WebviewWindow.getByLabel("main");
      if (mainWin) {
        await mainWin.show();
        await mainWin.setFocus();
      }
    } catch (err) {
      showError(err);
    }
  };

  const sessions = history?.sessions ?? [];

  return (
    <div
      className={`min-h-screen flex flex-col font-body antialiased transition-state-change ${rootSurfaceClass}`}
    >
      <header className="sticky top-0 z-10 border-b border-light-outline-variant bg-light-surface-container-lowest/90 backdrop-blur-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low/90">
        <div className="max-w-7xl w-full mx-auto px-page-margin py-gutter-md flex items-center justify-between gap-gutter-sm flex-wrap">
          <div className="flex items-center gap-gutter-sm">
            <div className="inline-flex h-8 w-8 items-center justify-center rounded bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container">
              <MaterialSymbol name="history" className="text-[18px]" />
            </div>
            <div>
              <h1 className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface">
                Study History
              </h1>
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Recorded study sessions kept independently of task deletion
              </p>
            </div>
          </div>

          <div className="flex items-center gap-gutter-xs">
            <ThemeController compact />
            <button
              type="button"
              onClick={() => {
                void fetchHistory();
              }}
              aria-label="Refresh study history"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
            >
              <MaterialSymbol name="refresh" className="text-[16px]" />
            </button>
            <button
              type="button"
              onClick={() => {
                void handleRaiseMain();
              }}
              className="inline-flex items-center gap-1 rounded-full bg-light-primary px-3 py-1.5 text-label-sm text-light-on-primary transition-state-change hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary"
            >
              <MaterialSymbol name="grid_view" className="text-[14px]" />
              Main
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-page-margin pt-gutter-xl pb-24 flex flex-col gap-gutter-lg flex-1">
        {errorText ? (
          <div
            role="alert"
            className="flex items-center justify-between rounded-md border border-light-error/30 bg-light-error-container px-gutter-md py-gutter-sm text-body-sm text-light-on-error-container dark:border-dark-error/30 dark:bg-dark-error-container dark:text-dark-on-error-container"
          >
            <span>{errorText}</span>
            <button
              type="button"
              onClick={() => setErrorText(null)}
              aria-label="Dismiss error"
              className="rounded-full p-0.5 transition-state-change hover:bg-black/10 dark:hover:bg-white/10"
            >
              <MaterialSymbol name="close" className="text-[15px]" />
            </button>
          </div>
        ) : null}

        {/* Summary Cards */}
        <section
          aria-label="Study history summary"
          className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md"
        >
          <div className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <div className="text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Logged Today
            </div>
            <div className="mt-1 font-mono text-headline-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {formatHoursMinutes(history?.today_logged_secs ?? 0)}
            </div>
          </div>

          <div className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <div className="text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Total Logged {categoryFilter || searchQuery.trim() ? "(Filtered)" : ""}
            </div>
            <div className="mt-1 font-mono text-headline-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {formatHoursMinutes(history?.total_logged_secs ?? 0)}
            </div>
          </div>

          <div className="rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <div className="text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Sessions
            </div>
            <div className="mt-1 font-mono text-headline-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {history?.total_sessions ?? 0}
            </div>
          </div>
        </section>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-gutter-md">
          <nav
            aria-label="History category filters"
            className="h-9 inline-flex items-center p-0.5 rounded bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant"
          >
            {CATEGORY_TABS.map((tab) => {
              const active = categoryFilter === tab.value;
              return (
                <button
                  key={tab.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategoryFilter(tab.value)}
                  className={`h-7 px-3 rounded-sm text-xs font-medium whitespace-nowrap inline-flex items-center transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary ${
                    active
                      ? "bg-light-surface-container-lowest dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface shadow-sm"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-gutter-sm w-full sm:w-auto">
            <label htmlFor="history-search" className="sr-only">
              Filter sessions by task, subtopic, or notes
            </label>
            <div className="relative flex-1 sm:w-64">
              <MaterialSymbol
                name="search"
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[16px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
              />
              <input
                id="history-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search task, subtopic, or notes..."
                className="h-9 w-full rounded border border-light-outline-variant bg-light-surface-container-lowest pl-8 pr-3 text-body-sm text-light-on-surface transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
              />
            </div>
          </div>
        </div>

        {/* Sessions Table */}
        {sessions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-gutter-xl text-center text-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
            <p className="text-title-md text-light-on-surface dark:text-dark-on-surface">
              No study sessions match the current filters.
            </p>
            <p className="mt-1">
              Start a timer on any task to log study sessions here. Deleted
              tasks preserve their session history automatically.
            </p>
          </div>
        ) : (
          <div
            role="region"
            aria-labelledby="history-table-caption"
            tabIndex={0}
            className="overflow-x-auto rounded-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
          >
            <table className="w-full min-w-[640px] border-collapse text-left">
              <caption id="history-table-caption" className="sr-only">
                Recorded study sessions
              </caption>
              <thead>
                <tr className="border-b border-light-outline-variant bg-light-surface-container-low text-label-md text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                  <th scope="col" className="px-gutter-lg py-gutter-md font-medium">
                    Started
                  </th>
                  <th scope="col" className="px-gutter-lg py-gutter-md font-medium">
                    Task &amp; Subtopic
                  </th>
                  <th scope="col" className="px-gutter-lg py-gutter-md font-medium">
                    Track
                  </th>
                  <th scope="col" className="px-gutter-lg py-gutter-md font-medium">
                    Notes
                  </th>
                  <th
                    scope="col"
                    className="px-gutter-lg py-gutter-md text-right font-medium"
                  >
                    Duration
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant/60 dark:divide-dark-outline-variant/60">
                {sessions.map((session) => {
                  const isActive = session.ended_at === null;
                  const startedMs = Date.parse(session.started_at);
                  const liveSecs =
                    isActive && !Number.isNaN(startedMs)
                      ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
                      : session.duration_secs;

                  return (
                    <tr
                      key={session.id}
                      className="transition-state-change hover:bg-light-surface-container-low/60 dark:hover:bg-dark-surface-container/60"
                    >
                      <td className="px-gutter-lg py-gutter-md whitespace-nowrap">
                        <div className="flex items-center gap-gutter-sm">
                          <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                            {formatLocalDateTime(session.started_at)}
                          </span>
                          {isActive ? (
                            <span className="rounded-full bg-success-container px-2 py-0.5 text-label-sm text-on-success-container">
                              Active
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-gutter-lg py-gutter-md">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-body-md font-medium text-light-on-surface dark:text-dark-on-surface">
                            {session.item_title}
                          </span>
                          {session.item_id === null ? (
                            <span className="rounded-full border border-light-outline-variant px-2 py-0.5 text-label-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
                              Deleted task
                            </span>
                          ) : null}
                        </div>
                        {session.subtopic_title ? (
                          <div className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Subtopic: {session.subtopic_title}
                          </div>
                        ) : null}
                      </td>

                      <td className="px-gutter-lg py-gutter-md whitespace-nowrap">
                        <span
                          className={`rounded-full px-2 py-0.5 text-label-sm ${categoryBadgeClass(
                            session.item_category,
                          )}`}
                        >
                          {categoryLabel(session.item_category)}
                        </span>
                      </td>

                      <td className="px-gutter-lg py-gutter-md max-w-xs">
                        {session.notes ? (
                          <span className="block truncate text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {session.notes}
                          </span>
                        ) : (
                          <span className="text-body-sm text-light-outline dark:text-dark-outline">
                            —
                          </span>
                        )}
                      </td>

                      <td className="px-gutter-lg py-gutter-md whitespace-nowrap text-right font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                        {formatClockSeconds(liveSecs)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
