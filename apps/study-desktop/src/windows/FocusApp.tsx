import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import * as api from "../api";
import { ActiveTimerBanner } from "../components/ActiveTimerBanner";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { ThemeController } from "../components/ThemeController";
import {
  categoryBadgeClass,
  categoryLabel,
  formatHoursMinutes,
} from "../format";
import { useRevisionGuard } from "../hooks/useRevisionGuard";
import { useTheme } from "../hooks/useTheme";
import {
  EVENT_BACKLOG_CHANGED,
  EVENT_FOCUS_CHANGED,
  EVENT_SESSION_CHANGED,
  type BacklogChangedPayload,
  type FocusBucket,
  type FocusChangedPayload,
  type FocusEntryDto,
  type FocusQueueView,
  type SessionChangedPayload,
  type SubtopicDto,
} from "../types";

export function FocusApp() {
  const { shouldApply, isNewerEvent } = useRevisionGuard();
  const { rootSurfaceClass, autoArchiveCompleted } = useTheme();

  const [queue, setQueue] = useState<FocusQueueView | null>(null);
  const [expandedItemSubtopics, setExpandedItemSubtopics] = useState<
    Record<number, SubtopicDto[]>
  >({});
  const [errorText, setErrorText] = useState<string | null>(null);

  const showError = useCallback((err: unknown) => {
    const parsed = api.parseApiError(err);
    setErrorText(`${parsed.code}: ${parsed.message}`);
  }, []);

  const fetchFocus = useCallback(async () => {
    try {
      const res = await api.getFocusQueue();
      if (shouldApply(res.revision)) {
        setQueue(res.data);
      }
    } catch (err) {
      showError(err);
    }
  }, [shouldApply, showError]);

  const refreshExpandedItems = useCallback(
    async (itemIds: number[]) => {
      if (itemIds.length === 0) return;
      await Promise.all(
        itemIds.map(async (itemId) => {
          try {
            const res = await api.getItemDetail(itemId);
            if (shouldApply(res.revision)) {
              setExpandedItemSubtopics((prev) => ({
                ...prev,
                [itemId]: res.data.subtopics,
              }));
            }
          } catch {
            // Item may have been deleted; ignore
          }
        }),
      );
    },
    [shouldApply],
  );

  useEffect(() => {
    void fetchFocus();
  }, [fetchFocus]);

  useEffect(() => {
    const unlistenPromises = [
      listen<FocusChangedPayload>(EVENT_FOCUS_CHANGED, (event) => {
        if (!isNewerEvent(event.payload.revision)) return;
        void fetchFocus();
      }),
      listen<BacklogChangedPayload>(EVENT_BACKLOG_CHANGED, (event) => {
        if (!isNewerEvent(event.payload.revision)) return;
        void fetchFocus();
        const expandedIds = Object.keys(expandedItemSubtopics).map(Number);
        if (
          event.payload.item_id !== null &&
          expandedIds.includes(event.payload.item_id)
        ) {
          void refreshExpandedItems([event.payload.item_id]);
        } else if (expandedIds.length > 0) {
          void refreshExpandedItems(expandedIds);
        }
      }),
      listen<SessionChangedPayload>(EVENT_SESSION_CHANGED, (event) => {
        if (!isNewerEvent(event.payload.revision)) return;
        void fetchFocus();
      }),
    ];

    return () => {
      for (const promise of unlistenPromises) {
        void promise.then((unlisten) => unlisten());
      }
    };
  }, [
    expandedItemSubtopics,
    fetchFocus,
    isNewerEvent,
    refreshExpandedItems,
  ]);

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

  const handleToggleExpand = async (itemId: number) => {
    if (itemId in expandedItemSubtopics) {
      setExpandedItemSubtopics((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
      return;
    }

    try {
      const res = await api.getItemDetail(itemId);
      if (shouldApply(res.revision)) {
        setExpandedItemSubtopics((prev) => ({
          ...prev,
          [itemId]: res.data.subtopics,
        }));
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleCheckoffEntry = async (entry: FocusEntryDto) => {
    try {
      if (entry.subtopic) {
        const nextCompleted = !entry.subtopic.is_completed;
        const res = await api.toggleSubtopic(
          entry.subtopic.id,
          nextCompleted,
          nextCompleted && autoArchiveCompleted,
        );
        shouldApply(res.revision);
      } else {
        const nextCompleted = !entry.item.effective_completed;
        const res = await api.toggleItemManual(
          entry.item.id,
          nextCompleted,
          nextCompleted && autoArchiveCompleted,
        );
        shouldApply(res.revision);
      }
      await fetchFocus();
    } catch (err) {
      showError(err);
    }
  };

  const handleToggleExpandedSubtopic = async (
    itemId: number,
    sub: SubtopicDto,
  ) => {
    try {
      const nextCompleted = !sub.is_completed;
      const res = await api.toggleSubtopic(
        sub.id,
        nextCompleted,
        nextCompleted && autoArchiveCompleted,
      );
      shouldApply(res.revision);
      await fetchFocus();
      await refreshExpandedItems([itemId]);
    } catch (err) {
      showError(err);
    }
  };

  const handleMoveBucket = async (entry: FocusEntryDto) => {
    const target: FocusBucket = entry.bucket === "now" ? "today" : "now";
    try {
      const res = await api.setFocusBucket(entry.focus_id, target);
      if (shouldApply(res.revision)) {
        setQueue(res.data);
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleReorder = async (
    bucket: FocusBucket,
    entries: FocusEntryDto[],
    index: number,
    delta: -1 | 1,
  ) => {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= entries.length) return;

    const nextIds = entries.map((e) => e.focus_id);
    const [moved] = nextIds.splice(index, 1);
    nextIds.splice(targetIndex, 0, moved);

    try {
      const res = await api.reorderFocusQueue(bucket, nextIds);
      if (shouldApply(res.revision)) {
        setQueue(res.data);
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleRemove = async (focusId: number) => {
    try {
      const res = await api.removeFromFocus(focusId);
      if (shouldApply(res.revision)) {
        setQueue(res.data);
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleClearQueue = async () => {
    try {
      const res = await api.clearFocusQueue();
      shouldApply(res.revision);
      await fetchFocus();
    } catch (err) {
      showError(err);
    }
  };

  const handleStartTimer = async (itemId: number, subtopicId: number | null) => {
    try {
      const res = await api.startSession(itemId, subtopicId);
      shouldApply(res.revision);
      await fetchFocus();
    } catch (err) {
      showError(err);
    }
  };

  const handleStopTimer = async (sessionId: number, notes: string | null) => {
    try {
      const res = await api.stopSession(sessionId, notes);
      shouldApply(res.revision);
      await fetchFocus();
    } catch (err) {
      showError(err);
    }
  };

  const handleTrimTimer = async (
    sessionId: number,
    endedAtIsoUtc: string,
    notes: string | null,
  ) => {
    try {
      const res = await api.trimActiveSession(sessionId, endedAtIsoUtc, notes);
      shouldApply(res.revision);
      await fetchFocus();
    } catch (err) {
      showError(err);
    }
  };

  const handleDiscardTimer = async (sessionId: number) => {
    try {
      const res = await api.discardActiveSession(sessionId);
      shouldApply(res.revision);
      await fetchFocus();
    } catch (err) {
      showError(err);
    }
  };

  const renderBucketSection = (
    title: string,
    bucket: FocusBucket,
    entries: FocusEntryDto[],
    isNow: boolean,
  ) => (
    <section className="space-y-gutter-sm">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-label-md uppercase text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {isNow ? (
            <span className="inline-flex items-center justify-center rounded-full bg-stage-now px-1.5 py-0.5 text-on-stage-now">
              <MaterialSymbol
                name="local_fire_department"
                className="text-[14px]"
              />
            </span>
          ) : (
            <span className="inline-flex items-center justify-center rounded-full bg-stage-today px-1.5 py-0.5 text-on-stage-today">
              <MaterialSymbol name="today" className="text-[14px]" />
            </span>
          )}
          <span>
            {title} ({entries.length})
          </span>
        </h2>
      </div>

      {entries.length === 0 ? (
        <div className="rounded-lg border border-dashed border-light-outline-variant bg-light-surface-container-low/60 px-gutter-md py-gutter-md text-center text-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low/60 dark:text-dark-on-surface-variant">
          Nothing staged in {title}.
        </div>
      ) : (
        <ul className="space-y-gutter-sm">
          {entries.map((entry, idx) => {
            const isWholeWithSubtopics =
              entry.subtopic === null && entry.item.total_subtopics > 0;
            const isChecked = entry.subtopic
              ? entry.subtopic.is_completed
              : entry.item.effective_completed;
            const expanded = entry.item.id in expandedItemSubtopics;
            const inlineSubtopics = expandedItemSubtopics[entry.item.id] ?? [];

            return (
              <li
                key={entry.focus_id}
                className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md transition-state-change dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
              >
                <div className="flex items-start gap-gutter-sm">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    disabled={isWholeWithSubtopics}
                    title={
                      isWholeWithSubtopics
                        ? "Expand subtopics to check off items"
                        : "Toggle completion"
                    }
                    onChange={() => {
                      void handleCheckoffEntry(entry);
                    }}
                    className="mt-1 shrink-0"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-label-sm ${categoryBadgeClass(
                          entry.item.category,
                        )}`}
                      >
                        {categoryLabel(entry.item.category)}
                      </span>
                      <span
                        className={`truncate text-title-md ${
                          isChecked
                            ? "text-light-outline line-through dark:text-dark-outline"
                            : "text-light-on-surface dark:text-dark-on-surface"
                        }`}
                      >
                        {entry.item.title}
                      </span>
                    </div>

                    {entry.subtopic ? (
                      <div
                        className={`mt-1 text-body-sm ${
                          entry.subtopic.is_completed
                            ? "text-light-outline line-through dark:text-dark-outline"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        }`}
                      >
                        ↳ {entry.subtopic.title}
                      </div>
                    ) : entry.item.total_subtopics > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          void handleToggleExpand(entry.item.id);
                        }}
                        className="mt-1 inline-flex items-center gap-1 font-mono text-mono-sm tabular-nums text-light-on-surface-variant transition-state-change hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
                      >
                        <MaterialSymbol
                          name={expanded ? "expand_more" : "chevron_right"}
                          className="text-[15px]"
                        />
                        {entry.item.completed_subtopics}/
                        {entry.item.total_subtopics} subtopics
                      </button>
                    ) : null}
                  </div>
                </div>

                {expanded && isWholeWithSubtopics ? (
                  <ul className="mt-gutter-sm space-y-1 border-t border-light-outline-variant/60 pt-gutter-sm pl-5 dark:border-dark-outline-variant/60">
                    {inlineSubtopics.map((sub) => (
                      <li
                        key={sub.id}
                        className="flex items-center gap-gutter-sm text-body-sm"
                      >
                        <input
                          type="checkbox"
                          checked={sub.is_completed}
                          onChange={() => {
                            void handleToggleExpandedSubtopic(
                              entry.item.id,
                              sub,
                            );
                          }}
                        />
                        <span
                          className={`truncate ${
                            sub.is_completed
                              ? "text-light-outline line-through dark:text-dark-outline"
                              : "text-light-on-surface dark:text-dark-on-surface"
                          }`}
                        >
                          {sub.title}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                <div className="mt-gutter-sm flex items-center justify-between border-t border-light-outline-variant/50 pt-gutter-sm dark:border-dark-outline-variant/50">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        void handleStartTimer(
                          entry.item.id,
                          entry.subtopic ? entry.subtopic.id : null,
                        );
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-success-container px-2.5 py-0.5 text-label-sm text-on-success-container transition-state-change hover:opacity-85"
                    >
                      <MaterialSymbol name="play_arrow" className="text-[14px]" />
                      Start Timer
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        void handleMoveBucket(entry);
                      }}
                      title={
                        entry.bucket === "now"
                          ? "Move to Today"
                          : "Move to Right Now"
                      }
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-label-sm transition-state-change hover:opacity-85 ${
                        entry.bucket === "now"
                          ? "bg-stage-today text-on-stage-today"
                          : "bg-stage-now text-on-stage-now"
                      }`}
                    >
                      <MaterialSymbol name="swap_horiz" className="text-[14px]" />
                      {entry.bucket === "now" ? "To Today" : "To Now"}
                    </button>
                  </div>

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => {
                        void handleReorder(bucket, entries, idx, -1);
                      }}
                      aria-label="Move up"
                      className="rounded-full p-1 text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high disabled:opacity-30 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
                    >
                      <MaterialSymbol
                        name="arrow_upward"
                        className="text-[14px]"
                      />
                    </button>
                    <button
                      type="button"
                      disabled={idx === entries.length - 1}
                      onClick={() => {
                        void handleReorder(bucket, entries, idx, 1);
                      }}
                      aria-label="Move down"
                      className="rounded-full p-1 text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high disabled:opacity-30 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
                    >
                      <MaterialSymbol
                        name="arrow_downward"
                        className="text-[14px]"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void handleRemove(entry.focus_id);
                      }}
                      title="Remove from Focus"
                      aria-label="Remove from Focus"
                      className="rounded-full p-1 text-light-error transition-state-change hover:bg-light-error-container dark:text-dark-error dark:hover:bg-dark-error-container"
                    >
                      <MaterialSymbol name="delete" className="text-[14px]" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  const isQueueEmpty =
    queue !== null && queue.now.length === 0 && queue.today.length === 0;

  return (
    <div
      className={`min-h-screen flex flex-col font-body antialiased transition-state-change ${rootSurfaceClass}`}
    >
      {/* Compact Header */}
      <header className="sticky top-0 z-10 border-b border-light-outline-variant bg-light-surface-container-lowest/90 backdrop-blur-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low/90">
        <div className="max-w-7xl w-full mx-auto px-page-margin py-gutter-md flex items-center justify-between gap-gutter-sm">
          <div>
            <div className="font-mono text-mono-sm font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {queue?.selected_date ?? "Today"}
            </div>
            <div className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Logged today:{" "}
              <span className="font-semibold text-light-on-surface dark:text-dark-on-surface">
                {formatHoursMinutes(queue?.today_logged_secs ?? 0)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-gutter-xs">
            <ThemeController compact />
            <button
              type="button"
              onClick={() => {
                void handleClearQueue();
              }}
              className="rounded-full border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1 text-label-sm text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
            >
              Clear Queue
            </button>
            <button
              type="button"
              onClick={() => {
                void handleRaiseMain();
              }}
              className="inline-flex items-center gap-1 rounded-full bg-light-primary px-2.5 py-1 text-label-sm text-light-on-primary transition-state-change hover:opacity-90 dark:bg-dark-primary dark:text-dark-on-primary"
            >
              <MaterialSymbol name="grid_view" className="text-[14px]" />
              Main
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-page-margin pt-gutter-xl pb-24 flex flex-col gap-gutter-lg flex-1">
        {/* Independent Active Timer Banner */}
        <ActiveTimerBanner
          compact
          activeSession={queue?.active_session ?? null}
          onStop={handleStopTimer}
          onTrim={handleTrimTimer}
          onDiscard={handleDiscardTimer}
          onError={(msg) => setErrorText(msg)}
        />

        {errorText ? (
          <div
            role="status"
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

        {isQueueEmpty ? (
          <div className="rounded-lg border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-gutter-xl text-center text-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
            <p className="text-title-md text-light-on-surface dark:text-dark-on-surface">
              Your focus queue is empty.
            </p>
            <p className="mt-1.5">
              Stage items or subtopics from the Main window for Right Now or
              Today. Press{" "}
              <kbd className="rounded-sm border border-light-outline-variant bg-light-surface-container px-1.5 py-0.5 font-mono text-mono-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
                Cmd+Shift+F
              </kbd>{" "}
              to hide this window.
            </p>
          </div>
        ) : (
          <>
            {renderBucketSection("Right Now", "now", queue?.now ?? [], true)}
            {renderBucketSection("Today", "today", queue?.today ?? [], false)}
          </>
        )}
      </main>
    </div>
  );
}
