import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import * as api from "../api";
import { ActiveTimerBanner } from "../components/ActiveTimerBanner";
import {
  AnalyticsOverview,
  type WeekdayCompletion,
} from "../components/AnalyticsOverview";
import { ConfirmDeleteModal } from "../components/ConfirmDeleteModal";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { SettingsModal } from "../components/SettingsModal";
import {
  buildCreateItemInputFromDraft,
  StudyTable,
  type DraftNewItem,
} from "../components/StudyTable";
import { TaskDetailDrawer } from "../components/TaskDetailDrawer";
import {
  TopNavbar,
  type BacklogSortKey,
  type StageStatusFilter,
} from "../components/TopNavbar";
import { WorkspaceHeader } from "../components/WorkspaceHeader";
import { useRevisionGuard } from "../hooks/useRevisionGuard";
import { useTheme } from "../hooks/useTheme";
import {
  EVENT_BACKLOG_CHANGED,
  EVENT_FOCUS_CHANGED,
  EVENT_SESSION_CHANGED,
  type ActiveSessionDto,
  type BackupFormat,
  type BacklogChangedPayload,
  type FocusBucket,
  type FocusChangedPayload,
  type FocusQueueView,
  type ItemCategory,
  type SessionChangedPayload,
  type StudyItemDetail,
  type StudyItemSummary,
  type SubtopicDto,
  type UpdateItemPatch,
} from "../types";

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function toLocalDateKey(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function computeWeeklyCompletions(
  subtopics: SubtopicDto[],
): WeekdayCompletion[] {
  const now = new Date();
  const todayKey = toLocalDateKey(now);
  const jsDay = now.getDay();
  const mondayOffset = jsDay === 0 ? -6 : 1 - jsDay;

  const days = WEEKDAY_LABELS.map((label, index) => {
    const dayDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + mondayOffset + index,
    );
    const key = toLocalDateKey(dayDate);
    return {
      key,
      label,
      count: 0,
      isToday: key === todayKey,
    };
  });

  const indexByKey = new Map<string, number>();
  days.forEach((day, idx) => indexByKey.set(day.key, idx));

  for (const sub of subtopics) {
    if (!sub.is_completed || !sub.completed_at) {
      continue;
    }
    const parsed = new Date(sub.completed_at);
    if (Number.isNaN(parsed.getTime())) {
      continue;
    }
    const idx = indexByKey.get(toLocalDateKey(parsed));
    if (idx !== undefined) {
      days[idx].count += 1;
    }
  }

  return days.map(({ label, count, isToday }) => ({ label, count, isToday }));
}

interface ToastMessage {
  kind: "error" | "info";
  text: string;
}

export function MainApp() {
  const { shouldApply, isNewerEvent } = useRevisionGuard();
  const {
    rootSurfaceClass,
    showAnalytics,
    autoArchiveCompleted,
    setAutoArchiveCompleted,
    density,
  } = useTheme();

  const [categoryFilter, setCategoryFilter] = useState<ItemCategory | null>(
    null,
  );
  const [archivedFilter, setArchivedFilter] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<StageStatusFilter>("all");
  const [sortKey, setSortKey] = useState<BacklogSortKey>("priority");

  const [items, setItems] = useState<StudyItemSummary[]>([]);
  const [subtopicsByItem, setSubtopicsByItem] = useState<
    Record<number, SubtopicDto[]>
  >({});
  const [activeItems, setActiveItems] = useState<StudyItemSummary[]>([]);
  const [weeklyCompletions, setWeeklyCompletions] = useState<
    WeekdayCompletion[]
  >(() => computeWeeklyCompletions([]));
  const [focusQueue, setFocusQueue] = useState<FocusQueueView | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);
  const [detailOpen, setDetailOpen] = useState<boolean>(false);
  const [detail, setDetail] = useState<StudyItemDetail | null>(null);
  const [activeSession, setActiveSession] = useState<ActiveSessionDto | null>(
    null,
  );

  const [draftItem, setDraftItem] = useState<DraftNewItem | null>(null);
  const [pendingDeleteItem, setPendingDeleteItem] =
    useState<StudyItemSummary | null>(null);
  const [settingsModalOpen, setSettingsModalOpen] = useState<boolean>(false);
  const [autoArchiveNotice, setAutoArchiveNotice] = useState<string | null>(
    null,
  );
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const analyticsSeqRef = useRef<number>(0);
  const subtopicsSeqRef = useRef<number>(0);
  const toastTimerRef = useRef<number | null>(null);
  const suppressDoneToastRef = useRef<boolean>(false);
  const startupAutoArchiveRef = useRef<boolean>(false);

  const pushToast = useCallback((kind: "error" | "info", text: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    suppressDoneToastRef.current = false;
    setToast({ kind, text });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
      suppressDoneToastRef.current = false;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showError = useCallback(
    (err: unknown) => {
      const parsed = api.parseApiError(err);
      const prefix = parsed.field
        ? `${parsed.code} (${parsed.field})`
        : parsed.code;
      pushToast("error", `${prefix}: ${parsed.message}`);
    },
    [pushToast],
  );

  const showInfo = useCallback(
    (text: string) => {
      pushToast("info", text);
    },
    [pushToast],
  );

  const fetchSubtopicsForItems = useCallback(
    async (targetItems: StudyItemSummary[]) => {
      const seq = ++subtopicsSeqRef.current;
      const itemsWithSubs = targetItems.filter(
        (item) => item.total_subtopics > 0,
      );

      if (itemsWithSubs.length === 0) {
        setSubtopicsByItem({});
        return;
      }

      try {
        const entries = await Promise.all(
          itemsWithSubs.map(async (item) => {
            const res = await api.getItemDetail(item.id);
            return [item.id, res.data.subtopics] as const;
          }),
        );
        if (seq !== subtopicsSeqRef.current) {
          return;
        }
        const nextMap: Record<number, SubtopicDto[]> = {};
        for (const [id, subs] of entries) {
          nextMap[id] = subs;
        }
        setSubtopicsByItem(nextMap);
      } catch {
        // Non-fatal; individual errors surface via explicit user actions.
      }
    },
    [],
  );

  const fetchAnalytics = useCallback(async () => {
    if (!showAnalytics) {
      return;
    }
    const seq = ++analyticsSeqRef.current;
    try {
      const [activeRes, archivedRes] = await Promise.all([
        api.listItems(
          {
            category: null,
            archived: false,
            completed: null,
          },
          "priority_deadline",
        ),
        api.listItems(
          {
            category: null,
            archived: true,
            completed: null,
          },
          "priority_deadline",
        ),
      ]);
      if (seq !== analyticsSeqRef.current) {
        return;
      }
      setActiveItems(activeRes.data);

      // Keep Weekly Completion counting completed subtopics even after their parent task is archived.
      const itemsWithDone = [...activeRes.data, ...archivedRes.data].filter(
        (item) => item.completed_subtopics > 0,
      );
      if (itemsWithDone.length === 0) {
        setWeeklyCompletions(computeWeeklyCompletions([]));
        return;
      }

      const details = await Promise.all(
        itemsWithDone.map((item) => api.getItemDetail(item.id)),
      );
      if (seq !== analyticsSeqRef.current) {
        return;
      }
      const allSubtopics = details.flatMap((d) => d.data.subtopics);
      setWeeklyCompletions(computeWeeklyCompletions(allSubtopics));
    } catch {
      // Analytics refresh failures are non-fatal; keep latest valid view.
    }
  }, [showAnalytics]);

  const fetchBacklog = useCallback(async () => {
    try {
      const res = await api.listItems(
        {
          category: categoryFilter,
          archived: archivedFilter,
          completed: null,
        },
        "priority_deadline",
      );
      if (shouldApply(res.revision)) {
        setItems(res.data);
      }
      void fetchSubtopicsForItems(res.data);
      void fetchAnalytics();
    } catch (err) {
      showError(err);
    }
  }, [
    archivedFilter,
    categoryFilter,
    fetchAnalytics,
    fetchSubtopicsForItems,
    shouldApply,
    showError,
  ]);

  const fetchFocusQueue = useCallback(async () => {
    try {
      const res = await api.getFocusQueue();
      if (shouldApply(res.revision)) {
        setFocusQueue(res.data);
      }
    } catch (err) {
      showError(err);
    }
  }, [shouldApply, showError]);

  const fetchDetail = useCallback(
    async (itemId: number | null) => {
      if (itemId === null) {
        setDetail(null);
        return;
      }
      try {
        const res = await api.getItemDetail(itemId);
        if (shouldApply(res.revision)) {
          setDetail(res.data);
          setSubtopicsByItem((prev) => ({
            ...prev,
            [itemId]: res.data.subtopics,
          }));
        }
      } catch (err) {
        const parsed = api.parseApiError(err);
        if (parsed.code === "NOT_FOUND") {
          setDetail(null);
          setDetailOpen(false);
        } else {
          showError(err);
        }
      }
    },
    [shouldApply, showError],
  );

  const fetchActive = useCallback(async () => {
    try {
      const res = await api.getActiveSession();
      if (shouldApply(res.revision)) {
        setActiveSession(res.data);
      }
    } catch (err) {
      showError(err);
    }
  }, [shouldApply, showError]);

  useEffect(() => {
    void fetchBacklog();
  }, [fetchBacklog]);

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics]);

  useEffect(() => {
    void fetchFocusQueue();
  }, [fetchFocusQueue]);

  useEffect(() => {
    if (detailOpen && selectedItemId !== null) {
      void fetchDetail(selectedItemId);
    }
  }, [detailOpen, fetchDetail, selectedItemId]);

  useEffect(() => {
    void fetchActive();
  }, [fetchActive]);

  useEffect(() => {
    if (startupAutoArchiveRef.current) {
      return;
    }
    startupAutoArchiveRef.current = true;
    if (!autoArchiveCompleted) {
      return;
    }

    void (async () => {
      try {
        const res = await api.archiveCompletedTasks();
        if (shouldApply(res.revision) && res.data.archived_count > 0) {
          await Promise.all([
            fetchBacklog(),
            fetchFocusQueue(),
            fetchActive(),
          ]);
        }
      } catch (err) {
        showError(err);
      }
    })();
  }, [
    autoArchiveCompleted,
    fetchActive,
    fetchBacklog,
    fetchFocusQueue,
    shouldApply,
    showError,
  ]);

  useEffect(() => {
    const unlistenPromises = [
      listen<BacklogChangedPayload>(EVENT_BACKLOG_CHANGED, (event) => {
        if (!isNewerEvent(event.payload.revision)) {
          return;
        }
        void fetchBacklog();
        void fetchFocusQueue();
        if (
          detailOpen &&
          selectedItemId !== null &&
          (event.payload.item_id === null ||
            event.payload.item_id === selectedItemId)
        ) {
          void fetchDetail(selectedItemId);
        }
      }),
      listen<FocusChangedPayload>(EVENT_FOCUS_CHANGED, (event) => {
        if (!isNewerEvent(event.payload.revision)) {
          return;
        }
        void fetchFocusQueue();
        if (detailOpen && selectedItemId !== null) {
          void fetchDetail(selectedItemId);
        }
      }),
      listen<SessionChangedPayload>(EVENT_SESSION_CHANGED, (event) => {
        if (!isNewerEvent(event.payload.revision)) {
          return;
        }
        if (shouldApply(event.payload.revision)) {
          setActiveSession(event.payload.active_session);
        }
        void fetchFocusQueue();
        if (detailOpen && selectedItemId !== null) {
          void fetchDetail(selectedItemId);
        }
      }),
    ];

    return () => {
      for (const promise of unlistenPromises) {
        void promise.then((unlisten) => unlisten());
      }
    };
  }, [
    detailOpen,
    fetchBacklog,
    fetchDetail,
    fetchFocusQueue,
    isNewerEvent,
    selectedItemId,
    shouldApply,
  ]);

  const displayedItems = useMemo(() => {
    const nowItemIds = new Set(focusQueue?.now.map((entry) => entry.item.id));
    const todayItemIds = new Set(
      focusQueue?.today.map((entry) => entry.item.id),
    );

    const filtered = items.filter((item) => {
      switch (statusFilter) {
        case "now":
          return nowItemIds.has(item.id);
        case "today":
          return todayItemIds.has(item.id);
        case "unstaged":
          return !nowItemIds.has(item.id) && !todayItemIds.has(item.id);
        case "all":
        default:
          return true;
      }
    });

    if (sortKey === "priority") {
      return filtered;
    }

    const sorted = [...filtered];
    if (sortKey === "deadline") {
      sorted.sort((a, b) => {
        if (a.deadline && b.deadline) {
          const cmp = a.deadline.localeCompare(b.deadline);
          if (cmp !== 0) return cmp;
        } else if (a.deadline !== b.deadline) {
          return a.deadline ? -1 : 1;
        }
        if (a.priority !== b.priority) {
          return b.priority - a.priority;
        }
        return a.title.localeCompare(b.title, undefined, {
          sensitivity: "base",
        });
      });
    } else if (sortKey === "title") {
      sorted.sort((a, b) =>
        a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
      );
    }

    return sorted;
  }, [focusQueue, items, sortKey, statusFilter]);

  useEffect(() => {
    if (
      selectedItemId !== null &&
      !displayedItems.some((item) => item.id === selectedItemId)
    ) {
      setDetailOpen(false);
      setSelectedItemId(null);
      setDetail(null);
    }
  }, [displayedItems, selectedItemId]);

  const handleOpenNewDraft = () => {
    setDraftItem({
      title: "",
      notes: "",
      category: categoryFilter ?? "project",
      priority: 2,
      deadline: toLocalDateKey(new Date()),
      subtopics: [],
      stageBucket: null,
    });
  };

  const handleSaveDraft = async () => {
    if (!draftItem) return;
    try {
      const input = buildCreateItemInputFromDraft(draftItem);
      const res = await api.createItem(input);
      shouldApply(res.revision);

      if (draftItem.stageBucket !== null) {
        const stageRes = await api.stageForFocus(
          res.data.id,
          null,
          draftItem.stageBucket,
          false,
        );
        if (shouldApply(stageRes.revision)) {
          setFocusQueue(stageRes.data);
        }
      }

      setDraftItem(null);
      await fetchBacklog();
      await fetchFocusQueue();
      showInfo(`Created "${res.data.title}".`);
    } catch (err) {
      showError(err);
    }
  };

  const handleOpenDetail = (itemId: number) => {
    setSelectedItemId(itemId);
    setDetailOpen(true);
  };

  const handleCloseDetail = () => {
    setDetailOpen(false);
    setSelectedItemId(null);
  };

  const handleApplyPatch = async (itemId: number, patch: UpdateItemPatch) => {
    try {
      const res = await api.updateItem(itemId, patch);
      if (shouldApply(res.revision)) {
        await fetchBacklog();
        if (detailOpen && selectedItemId === itemId) {
          await fetchDetail(itemId);
        }
      }
    } catch (err) {
      showError(err);
    }
  };

  const syncArchivedItemsLocally = useCallback(
    (archivedIds: number[], stoppedSessionId: number | null) => {
      if (archivedIds.length === 0) {
        return;
      }
      const archivedSet = new Set(archivedIds);
      if (!archivedFilter) {
        setItems((prev) => prev.filter((row) => !archivedSet.has(row.id)));
      }
      setActiveItems((prev) => prev.filter((row) => !archivedSet.has(row.id)));
      if (
        detailOpen &&
        selectedItemId !== null &&
        archivedSet.has(selectedItemId) &&
        !archivedFilter
      ) {
        setDetailOpen(false);
        setSelectedItemId(null);
        setDetail(null);
      }
      setActiveSession((prev) => {
        if (!prev) return prev;
        if (
          (stoppedSessionId !== null && prev.id === stoppedSessionId) ||
          archivedSet.has(prev.item_id)
        ) {
          return null;
        }
        return prev;
      });
    },
    [archivedFilter, detailOpen, selectedItemId],
  );

  const handleToggleAutoArchive = useCallback(
    async (enabled: boolean) => {
      setAutoArchiveCompleted(enabled);
      if (!enabled) {
        setAutoArchiveNotice(null);
        return;
      }

      try {
        const res = await api.archiveCompletedTasks();
        const { archived_count, archived_item_ids, stopped_session_id } =
          res.data;
        if (shouldApply(res.revision) && archived_count > 0) {
          syncArchivedItemsLocally(archived_item_ids, stopped_session_id);
        }
        await Promise.all([fetchBacklog(), fetchFocusQueue(), fetchActive()]);
        const text =
          archived_count > 0
            ? `Auto-archive enabled — moved ${archived_count} completed ${
                archived_count === 1 ? "task" : "tasks"
              } to Archived`
            : "Auto-archive enabled";
        setAutoArchiveNotice(text);
        showInfo(text);
        suppressDoneToastRef.current = true;
      } catch (err) {
        showError(err);
      }
    },
    [
      fetchActive,
      fetchBacklog,
      fetchFocusQueue,
      setAutoArchiveCompleted,
      shouldApply,
      showError,
      showInfo,
      syncArchivedItemsLocally,
    ],
  );

  const handleToggleManual = async (item: StudyItemSummary) => {
    const nextCompleted = !item.effective_completed;
    const shouldAutoArchive =
      nextCompleted && autoArchiveCompleted && !item.is_archived;
    try {
      const res = await api.toggleItemManual(
        item.id,
        nextCompleted,
        shouldAutoArchive,
      );
      if (shouldApply(res.revision)) {
        const archivedNow =
          shouldAutoArchive && res.data.is_archived && !item.is_archived;
        if (archivedNow) {
          syncArchivedItemsLocally([item.id], null);
        }
        await Promise.all([
          fetchBacklog(),
          fetchFocusQueue(),
          archivedNow ? fetchActive() : Promise.resolve(),
        ]);
        if (
          detailOpen &&
          selectedItemId === item.id &&
          !(archivedNow && !archivedFilter)
        ) {
          await fetchDetail(item.id);
        }
        if (archivedNow) {
          showInfo("Task completed and archived.");
        }
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleStage = async (
    itemId: number,
    subtopicId: number | null,
    bucket: FocusBucket,
    openWindow = false,
  ) => {
    try {
      const res = await api.stageForFocus(itemId, subtopicId, bucket, openWindow);
      if (shouldApply(res.revision)) {
        setFocusQueue(res.data);
      }
      showInfo(
        bucket === "now" ? "Staged for Right Now." : "Staged for Today.",
      );
    } catch (err) {
      showError(err);
    }
  };

  const handleRemoveFromFocus = async (focusId: number) => {
    try {
      const res = await api.removeFromFocus(focusId);
      if (shouldApply(res.revision)) {
        setFocusQueue(res.data);
      }
      showInfo("Removed from Focus.");
    } catch (err) {
      showError(err);
    }
  };

  const handleArchive = async (item: StudyItemSummary) => {
    const nextArchived = !item.is_archived;
    try {
      const res = await api.archiveItem(item.id, nextArchived);
      if (shouldApply(res.revision)) {
        const leavesCurrentView = nextArchived !== archivedFilter;
        if (detailOpen && selectedItemId === item.id && leavesCurrentView) {
          setDetailOpen(false);
          setSelectedItemId(null);
          setDetail(null);
        }
        await fetchBacklog();
        await fetchFocusQueue();
        if (detailOpen && selectedItemId === item.id && !leavesCurrentView) {
          await fetchDetail(item.id);
        }
        showInfo(nextArchived ? "Archived item." : "Restored item.");
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleRequestDeleteItem = useCallback(
    (itemId: number) => {
      const target =
        items.find((i) => i.id === itemId) ??
        (detail && detail.item.id === itemId ? detail.item : null);
      if (target) {
        setPendingDeleteItem(target);
      }
    },
    [detail, items],
  );

  const handleDeleteItem = async (itemId: number) => {
    try {
      const res = await api.deleteItem(itemId);
      if (shouldApply(res.revision)) {
        setPendingDeleteItem(null);
        if (selectedItemId === itemId) {
          setDetailOpen(false);
          setDetail(null);
          setSelectedItemId(null);
        }
        await fetchBacklog();
        await fetchFocusQueue();
        showInfo("Deleted item.");
      }
    } catch (err) {
      setPendingDeleteItem(null);
      showError(err);
    }
  };

  const handleAddSubtopic = async (itemId: number, title: string) => {
    try {
      const res = await api.addSubtopic(itemId, title);
      if (shouldApply(res.revision)) {
        await fetchBacklog();
        if (detailOpen && selectedItemId === itemId) {
          await fetchDetail(itemId);
        }
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleToggleSubtopic = async (
    itemId: number,
    subtopicId: number,
    current: boolean,
  ) => {
    const nextCompleted = !current;
    const existingItem =
      items.find((i) => i.id === itemId) ??
      (detail && detail.item.id === itemId ? detail.item : null);
    const wasArchived = existingItem?.is_archived ?? false;
    const shouldAutoArchive =
      nextCompleted && autoArchiveCompleted && !wasArchived;
    try {
      const res = await api.toggleSubtopic(
        subtopicId,
        nextCompleted,
        shouldAutoArchive,
      );
      if (shouldApply(res.revision)) {
        const archivedNow =
          shouldAutoArchive && res.data.is_archived && !wasArchived;
        if (archivedNow) {
          syncArchivedItemsLocally([itemId], null);
        }
        await Promise.all([
          fetchBacklog(),
          fetchFocusQueue(),
          archivedNow ? fetchActive() : Promise.resolve(),
        ]);
        if (
          detailOpen &&
          selectedItemId === itemId &&
          !(archivedNow && !archivedFilter)
        ) {
          await fetchDetail(itemId);
        }
        if (archivedNow) {
          showInfo("Task completed and archived.");
        }
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleMoveSubtopic = async (itemId: number, orderedIds: number[]) => {
    try {
      const res = await api.reorderSubtopics(itemId, orderedIds);
      if (shouldApply(res.revision)) {
        setSubtopicsByItem((prev) => ({
          ...prev,
          [itemId]: res.data,
        }));
        if (detailOpen && selectedItemId === itemId) {
          await fetchDetail(itemId);
        }
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleDeleteSubtopic = async (itemId: number, subtopicId: number) => {
    try {
      const res = await api.deleteSubtopic(subtopicId);
      if (shouldApply(res.revision)) {
        await fetchBacklog();
        await fetchFocusQueue();
        await fetchActive();
        if (detailOpen && selectedItemId === itemId) {
          await fetchDetail(itemId);
        }
        showInfo("Deleted subtopic.");
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleStartTimer = async (
    itemId: number,
    subtopicId: number | null,
  ) => {
    try {
      const res = await api.startSession(itemId, subtopicId);
      if (shouldApply(res.revision)) {
        setActiveSession(res.data);
        showInfo("Timer started.");
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleStopTimer = async (sessionId: number, notes: string | null) => {
    try {
      const res = await api.stopSession(sessionId, notes);
      if (shouldApply(res.revision)) {
        setActiveSession(null);
        showInfo(
          res.data.clock_skew_detected
            ? "Clock skew detected; duration clamped to 0s."
            : "Timer paused.",
        );
        await fetchFocusQueue();
        if (detailOpen && selectedItemId !== null) {
          await fetchDetail(selectedItemId);
        }
      }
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
      if (shouldApply(res.revision)) {
        setActiveSession(null);
        await fetchFocusQueue();
        if (detailOpen && selectedItemId !== null) {
          await fetchDetail(selectedItemId);
        }
        showInfo("Session trimmed and saved.");
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleDiscardTimer = async (sessionId: number) => {
    try {
      const res = await api.discardActiveSession(sessionId);
      if (shouldApply(res.revision)) {
        setActiveSession(null);
        await fetchFocusQueue();
        if (detailOpen && selectedItemId !== null) {
          await fetchDetail(selectedItemId);
        }
        showInfo("Timer reset.");
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleExport = async (format: BackupFormat) => {
    try {
      const report = await api.exportBackup(format);
      if (report) {
        showInfo(
          `Exported ${format.toUpperCase()} (${report.bytes_written} bytes).`,
        );
      }
    } catch (err) {
      showError(err);
    }
  };

  return (
    <div
      className={`min-h-screen flex flex-col font-body antialiased transition-state-change ${rootSurfaceClass}`}
    >
      <TopNavbar
        categoryFilter={categoryFilter}
        onCategoryChange={setCategoryFilter}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        sortKey={sortKey}
        onSortKeyChange={setSortKey}
        archivedFilter={archivedFilter}
        onArchivedFilterChange={setArchivedFilter}
        activeSession={activeSession}
        selectedItemId={selectedItemId}
        fallbackItemId={displayedItems[0]?.id ?? items[0]?.id ?? null}
        onStartTimer={handleStartTimer}
        onPauseTimer={handleStopTimer}
        onDiscardTimer={handleDiscardTimer}
        onResetLocal={() => showInfo("Timer reset.")}
        onPomodoroComplete={() => showInfo("Pomodoro session complete!")}
        onNoItemToStart={() =>
          showInfo("Select or create a study item to start the timer.")
        }
        onNewItem={handleOpenNewDraft}
        onOpenFocusWindow={() => {
          void api.toggleFocusWindow().catch(showError);
        }}
        onOpenSettings={() => {
          setAutoArchiveNotice(null);
          suppressDoneToastRef.current = false;
          setSettingsModalOpen(true);
        }}
      />

      {/* App Shell Main Content */}
      <main className="max-w-7xl w-full mx-auto px-page-margin pt-gutter-xl pb-24 flex flex-col gap-gutter-lg flex-1">
        <WorkspaceHeader
          filteredCount={displayedItems.length}
          archived={archivedFilter}
        />

        {showAnalytics ? (
          <AnalyticsOverview
            activeItems={activeItems}
            focusQueue={focusQueue}
            weeklyCompletions={weeklyCompletions}
          />
        ) : null}

        {/* Active Timer Header */}
        <ActiveTimerBanner
          activeSession={activeSession}
          onStop={handleStopTimer}
          onTrim={handleTrimTimer}
          onDiscard={handleDiscardTimer}
          onError={(msg) => pushToast("error", msg)}
        />

        <StudyTable
          items={displayedItems}
          subtopicsByItem={subtopicsByItem}
          focusQueue={focusQueue}
          activeSession={activeSession}
          selectedItemId={selectedItemId}
          detailOpen={detailOpen}
          density={density}
          draftItem={draftItem}
          onDraftChange={setDraftItem}
          onSaveDraft={handleSaveDraft}
          onDiscardDraft={() => setDraftItem(null)}
          onOpenDetail={handleOpenDetail}
          onToggleManual={handleToggleManual}
          onAddSubtopic={handleAddSubtopic}
          onToggleSubtopic={handleToggleSubtopic}
          onStageTarget={(itemId, subtopicId, bucket) =>
            handleStage(itemId, subtopicId, bucket, false)
          }
          onRemoveFromFocus={handleRemoveFromFocus}
          onStartTimer={handleStartTimer}
          onPauseTimer={handleStopTimer}
          onArchive={handleArchive}
          onDelete={async (itemId) => handleRequestDeleteItem(itemId)}
        />
      </main>

      <TaskDetailDrawer
        open={detailOpen}
        detail={detail}
        focusQueue={focusQueue}
        activeSession={activeSession}
        onClose={handleCloseDetail}
        onSavePatch={handleApplyPatch}
        onStageTarget={(itemId, subtopicId, bucket) =>
          handleStage(itemId, subtopicId, bucket, false)
        }
        onRemoveFromFocus={handleRemoveFromFocus}
        onStartTimer={handleStartTimer}
        onPauseTimer={handleStopTimer}
        onArchive={handleArchive}
        onDelete={async (itemId) => handleRequestDeleteItem(itemId)}
        onAddSubtopic={handleAddSubtopic}
        onToggleSubtopic={handleToggleSubtopic}
        onMoveSubtopic={handleMoveSubtopic}
        onDeleteSubtopic={handleDeleteSubtopic}
        onSavedToast={() => showInfo("Saved changes.")}
      />

      <SettingsModal
        open={settingsModalOpen}
        onClose={() => {
          setSettingsModalOpen(false);
          setAutoArchiveNotice(null);
        }}
        onDone={() => {
          setSettingsModalOpen(false);
          setAutoArchiveNotice(null);
          if (!suppressDoneToastRef.current) {
            showInfo("Preferences saved.");
          }
          suppressDoneToastRef.current = false;
        }}
        onExport={handleExport}
        onOpenHistory={() => {
          void api.toggleHistoryWindow().catch(showError);
        }}
        onToggleAutoArchive={handleToggleAutoArchive}
        autoArchiveNotice={autoArchiveNotice}
      />

      <ConfirmDeleteModal
        item={pendingDeleteItem}
        onCancel={() => setPendingDeleteItem(null)}
        onConfirm={handleDeleteItem}
      />

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-30 flex items-center gap-gutter-sm px-gutter-lg py-gutter-md rounded bg-light-inverse-surface dark:bg-dark-inverse-surface text-light-inverse-on-surface dark:text-dark-inverse-on-surface shadow-md transition-surface-enter"
        >
          <MaterialSymbol
            name={toast.kind === "error" ? "error" : "check_circle"}
            className="text-[18px]"
          />
          <span className="text-body-sm">{toast.text}</span>
        </div>
      ) : null}
    </div>
  );
}
