import { useEffect, useState } from "react";
import {
  categoryBadgeClass,
  categoryLabel,
  formatLocalDateTime,
  priorityBadge,
} from "../format";
import type {
  ActiveSessionDto,
  FocusBucket,
  FocusQueueView,
  ItemCategory,
  StudyItemDetail,
  StudyItemSummary,
  UpdateItemPatch,
} from "../types";
import { MaterialSymbol } from "./MaterialSymbol";

interface TaskDetailDrawerProps {
  open: boolean;
  detail: StudyItemDetail | null;
  focusQueue: FocusQueueView | null;
  activeSession: ActiveSessionDto | null;
  onClose: () => void;
  onSavePatch: (itemId: number, patch: UpdateItemPatch) => Promise<void>;
  onStageTarget: (
    itemId: number,
    subtopicId: number | null,
    bucket: FocusBucket,
  ) => Promise<void>;
  onRemoveFromFocus: (focusId: number) => Promise<void>;
  onStartTimer: (itemId: number, subtopicId: number | null) => Promise<void>;
  onPauseTimer: (sessionId: number, notes: string | null) => Promise<void>;
  onArchive: (item: StudyItemSummary) => Promise<void>;
  onDelete: (itemId: number) => Promise<void>;
  onAddSubtopic: (itemId: number, title: string) => Promise<void>;
  onToggleSubtopic: (
    itemId: number,
    subtopicId: number,
    completed: boolean,
  ) => Promise<void>;
  onMoveSubtopic: (itemId: number, orderedIds: number[]) => Promise<void>;
  onDeleteSubtopic: (itemId: number, subtopicId: number) => Promise<void>;
  onSavedToast: () => void;
}

export function TaskDetailDrawer({
  open,
  detail,
  focusQueue,
  activeSession,
  onClose,
  onSavePatch,
  onStageTarget,
  onRemoveFromFocus,
  onStartTimer,
  onPauseTimer,
  onArchive,
  onDelete,
  onAddSubtopic,
  onToggleSubtopic,
  onMoveSubtopic,
  onDeleteSubtopic,
  onSavedToast,
}: TaskDetailDrawerProps) {
  const [editTitle, setEditTitle] = useState<string>("");
  const [editCategory, setEditCategory] = useState<ItemCategory>("project");
  const [editPriority, setEditPriority] = useState<number>(2);
  const [editDeadline, setEditDeadline] = useState<string>("");
  const [editNotes, setEditNotes] = useState<string>("");
  const [newSubtopicTitle, setNewSubtopicTitle] = useState<string>("");

  useEffect(() => {
    if (!detail) return;
    setEditTitle(detail.item.title);
    setEditCategory(detail.item.category);
    setEditPriority(detail.item.priority);
    setEditDeadline(detail.item.deadline ?? "");
    setEditNotes(detail.item.notes ?? "");
  }, [detail]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open || !detail) {
    return null;
  }

  const pBadge = priorityBadge(detail.item.priority);
  const isTimerActive =
    activeSession !== null && activeSession.item_id === detail.item.id;

  const findFocusEntry = (
    itemId: number,
    subtopicId: number | null,
    bucket: FocusBucket,
  ) => {
    const list = bucket === "now" ? focusQueue?.now : focusQueue?.today;
    return list?.find(
      (entry) =>
        entry.item.id === itemId &&
        (subtopicId === null
          ? entry.subtopic === null
          : entry.subtopic?.id === subtopicId),
    );
  };

  const wholeNowEntry = findFocusEntry(detail.item.id, null, "now");
  const wholeTodayEntry = findFocusEntry(detail.item.id, null, "today");

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch: UpdateItemPatch = {};
    if (editTitle !== detail.item.title) {
      patch.title = editTitle;
    }
    if (editCategory !== detail.item.category) {
      patch.category = editCategory;
    }
    if (editPriority !== detail.item.priority) {
      patch.priority = editPriority;
    }
    const normalizedDeadline = editDeadline.trim() ? editDeadline.trim() : null;
    if (normalizedDeadline !== detail.item.deadline) {
      patch.deadline = normalizedDeadline;
    }
    const normalizedNotes = editNotes.trim() ? editNotes.trim() : null;
    if (normalizedNotes !== detail.item.notes) {
      patch.notes = normalizedNotes;
    }

    await onSavePatch(detail.item.id, patch);
    onSavedToast();
  };

  const handleAddSubtopicSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSubtopicTitle.trim();
    if (!trimmed) return;
    await onAddSubtopic(detail.item.id, trimmed);
    setNewSubtopicTitle("");
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= detail.subtopics.length) {
      return;
    }
    const nextOrder = detail.subtopics.map((s) => s.id);
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(targetIndex, 0, moved);
    await onMoveSubtopic(detail.item.id, nextOrder);
  };

  return (
    <div className="fixed inset-0 z-30 flex">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-light-on-surface/20 dark:bg-black/50"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Task details for ${detail.item.title}`}
        className="relative z-10 ml-auto mr-0 my-0 h-screen w-full max-w-lg rounded-none rounded-l-md border-l border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low shadow-xl transition-surface-enter"
      >
        <div className="flex flex-col h-full overflow-y-auto">
          {/* 1. Header */}
          <div className="flex items-center justify-between gap-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant px-gutter-xl py-gutter-md">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <span
                className={`rounded-full px-2.5 py-0.5 text-label-sm ${categoryBadgeClass(
                  detail.item.category,
                )}`}
              >
                {categoryLabel(detail.item.category)}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-label-sm ${pBadge.className}`}
              >
                {pBadge.label}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close detail drawer"
              className="rounded-full p-1.5 text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
            >
              <MaterialSymbol name="close" className="text-[18px]" />
            </button>
          </div>

          {/* 2. Quick Actions Row */}
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant px-gutter-xl py-gutter-md">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <button
                type="button"
                disabled={detail.item.is_archived}
                onClick={() => {
                  if (wholeNowEntry) {
                    void onRemoveFromFocus(wholeNowEntry.focus_id);
                  } else {
                    void onStageTarget(detail.item.id, null, "now");
                  }
                }}
                className={`rounded border px-2.5 py-1 text-label-md transition-state-change disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                  wholeNowEntry
                    ? "border-light-primary dark:border-dark-primary bg-stage-now text-on-stage-now"
                    : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
                }`}
              >
                Stage Now
              </button>

              <button
                type="button"
                disabled={detail.item.is_archived}
                onClick={() => {
                  if (wholeTodayEntry) {
                    void onRemoveFromFocus(wholeTodayEntry.focus_id);
                  } else {
                    void onStageTarget(detail.item.id, null, "today");
                  }
                }}
                className={`rounded border px-2.5 py-1 text-label-md transition-state-change disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                  wholeTodayEntry
                    ? "border-success bg-stage-today text-on-stage-today"
                    : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
                }`}
              >
                Stage Today
              </button>

              <button
                type="button"
                disabled={detail.item.is_archived && !isTimerActive}
                onClick={() => {
                  if (isTimerActive && activeSession) {
                    void onPauseTimer(activeSession.id, null);
                  } else {
                    void onStartTimer(detail.item.id, null);
                  }
                }}
                className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-label-md transition-state-change disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                  isTimerActive
                    ? "border-success bg-success-container text-on-success-container"
                    : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
                }`}
              >
                <MaterialSymbol
                  name={isTimerActive ? "pause" : "play_arrow"}
                  className="text-[16px]"
                />
                <span>{isTimerActive ? "Pause Timer" : "Start Timer"}</span>
              </button>
            </div>

            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => {
                  void onArchive(detail.item);
                }}
                aria-label={
                  detail.item.is_archived ? "Restore item" : "Archive item"
                }
                title={detail.item.is_archived ? "Restore" : "Archive"}
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant transition-state-change hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
              >
                <MaterialSymbol name="archive" className="text-[16px]" />
              </button>

              <button
                type="button"
                onClick={() => {
                  void onDelete(detail.item.id);
                }}
                aria-label="Delete item"
                title="Delete"
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-error transition-state-change hover:bg-light-error-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-error dark:hover:bg-dark-error-container"
              >
                <MaterialSymbol name="delete" className="text-[16px]" />
              </button>
            </div>
          </div>

          {/* 3. Metadata Form */}
          <form
            onSubmit={handleSaveDetails}
            className="px-gutter-xl py-gutter-lg space-y-gutter-md"
          >
            <div>
              <label
                htmlFor="detail-title"
                className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                Title
              </label>
              <input
                id="detail-title"
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-title text-title-md text-light-on-surface transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
              />
            </div>

            <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-3">
              <div>
                <label
                  htmlFor="detail-category"
                  className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Track
                </label>
                <select
                  id="detail-category"
                  value={editCategory}
                  onChange={(e) =>
                    setEditCategory(e.target.value as ItemCategory)
                  }
                  className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1.5 text-body-sm text-light-on-surface transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
                >
                  <option value="project">Project</option>
                  <option value="skill">Skill</option>
                  <option value="topic">Topic</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="detail-priority"
                  className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Priority
                </label>
                <select
                  id="detail-priority"
                  value={editPriority}
                  onChange={(e) => setEditPriority(Number(e.target.value))}
                  className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1.5 text-body-sm text-light-on-surface transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
                >
                  {editPriority === 4 ? (
                    <option value={4}>4 - Urgent</option>
                  ) : null}
                  <option value={3}>3 - High</option>
                  <option value={2}>2 - Mid</option>
                  <option value={1}>1 - Low</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="detail-deadline"
                  className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Deadline
                </label>
                <input
                  id="detail-deadline"
                  type="date"
                  value={editDeadline}
                  onChange={(e) => setEditDeadline(e.target.value)}
                  className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-2 py-1.5 font-mono text-mono-sm tabular-nums text-light-on-surface transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="detail-notes"
                className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                Notes
              </label>
              <textarea
                id="detail-notes"
                rows={3}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Notes..."
                className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-3 py-2 text-body-sm text-light-on-surface placeholder:text-light-outline transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-outline dark:focus:border-dark-primary"
              />
            </div>

            <div className="flex items-center justify-between gap-gutter-sm">
              <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Updated {formatLocalDateTime(detail.item.updated_at)}
              </span>
              <button
                type="submit"
                className="rounded bg-light-primary dark:bg-dark-primary px-4 py-1.5 text-label-md text-light-on-primary dark:text-dark-on-primary transition-state-change hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
              >
                Save Details
              </button>
            </div>
          </form>

          {/* 4. Subtopics Section */}
          <div className="border-t border-light-outline-variant dark:border-dark-outline-variant px-gutter-xl py-gutter-lg space-y-gutter-sm">
            <div className="flex items-center justify-between">
              <h3 className="text-label-md text-light-on-surface dark:text-dark-on-surface">
                Subtopics ({detail.item.completed_subtopics}/
                {detail.item.total_subtopics})
              </h3>
            </div>

            <form
              onSubmit={handleAddSubtopicSubmit}
              className="flex items-center gap-gutter-xs rounded border border-light-outline-variant bg-light-surface-container-low p-gutter-xs transition-state-change focus-within:ring-2 focus-within:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:focus-within:ring-dark-primary has-[button:hover]:border-light-outline has-[button:hover]:bg-light-surface-container dark:has-[button:hover]:border-dark-outline dark:has-[button:hover]:bg-dark-surface-container-high"
            >
              <input
                type="text"
                value={newSubtopicTitle}
                onChange={(e) => setNewSubtopicTitle(e.target.value)}
                placeholder="Add a subtopic..."
                aria-label="New subtopic title"
                className="flex-1 bg-transparent px-2 py-1 text-body-sm text-light-on-surface placeholder:text-light-outline focus:outline-none dark:text-dark-on-surface dark:placeholder:text-dark-outline"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-0.5 rounded-sm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-1 text-label-sm text-light-on-surface transition-state-change hover:bg-light-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container-highest"
              >
                <MaterialSymbol name="add" className="text-[15px]" />
                Add
              </button>
            </form>

            {detail.subtopics.length === 0 ? (
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                No subtopics added yet.
              </p>
            ) : (
              <ul className="space-y-gutter-xs">
                {detail.subtopics.map((sub, idx) => {
                  const subNowEntry = findFocusEntry(
                    detail.item.id,
                    sub.id,
                    "now",
                  );
                  const subTodayEntry = findFocusEntry(
                    detail.item.id,
                    sub.id,
                    "today",
                  );

                  return (
                    <li
                      key={sub.id}
                      className="flex flex-wrap items-center justify-between gap-gutter-sm rounded bg-light-surface-container-low/70 dark:bg-dark-surface-container/70 px-gutter-sm py-gutter-xs text-body-sm"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-gutter-sm">
                        <input
                          type="checkbox"
                          checked={sub.is_completed}
                          onChange={() => {
                            void onToggleSubtopic(
                              detail.item.id,
                              sub.id,
                              sub.is_completed,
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
                      </label>

                      <div className="flex items-center gap-gutter-xs">
                        {!detail.item.is_archived ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                if (subNowEntry) {
                                  void onRemoveFromFocus(subNowEntry.focus_id);
                                } else {
                                  void onStageTarget(
                                    detail.item.id,
                                    sub.id,
                                    "now",
                                  );
                                }
                              }}
                              className={`rounded px-2 py-0.5 text-label-sm transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                                subNowEntry
                                  ? "bg-stage-now text-on-stage-now"
                                  : "border border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
                              }`}
                            >
                              Now
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (subTodayEntry) {
                                  void onRemoveFromFocus(
                                    subTodayEntry.focus_id,
                                  );
                                } else {
                                  void onStageTarget(
                                    detail.item.id,
                                    sub.id,
                                    "today",
                                  );
                                }
                              }}
                              className={`rounded px-2 py-0.5 text-label-sm transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                                subTodayEntry
                                  ? "bg-stage-today text-on-stage-today"
                                  : "border border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
                              }`}
                            >
                              Today
                            </button>
                          </>
                        ) : null}

                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => {
                            void handleMove(idx, -1);
                          }}
                          title="Move up"
                          aria-label="Move subtopic up"
                          className="rounded p-1 text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high disabled:opacity-30 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
                        >
                          <MaterialSymbol
                            name="arrow_upward"
                            className="text-[14px]"
                          />
                        </button>
                        <button
                          type="button"
                          disabled={idx === detail.subtopics.length - 1}
                          onClick={() => {
                            void handleMove(idx, 1);
                          }}
                          title="Move down"
                          aria-label="Move subtopic down"
                          className="rounded p-1 text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high disabled:opacity-30 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
                        >
                          <MaterialSymbol
                            name="arrow_downward"
                            className="text-[14px]"
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void onDeleteSubtopic(detail.item.id, sub.id);
                          }}
                          title="Delete subtopic"
                          aria-label="Delete subtopic"
                          className="rounded p-1 text-light-error transition-state-change hover:bg-light-error-container dark:text-dark-error dark:hover:bg-dark-error-container"
                        >
                          <MaterialSymbol
                            name="delete"
                            className="text-[14px]"
                          />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
