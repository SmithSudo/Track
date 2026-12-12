import { type RefCallback, useEffect, useRef, useState } from "react";
import { categoryBadgeClass, categoryLabel, priorityBadge } from "../format";
import type { TableDensity } from "../preferences";
import type {
  ActiveSessionDto,
  CreateItemInput,
  FocusBucket,
  FocusQueueView,
  ItemCategory,
  StudyItemSummary,
  SubtopicDto,
} from "../types";
import { MaterialSymbol } from "./MaterialSymbol";

export interface DraftNewItem {
  title: string;
  notes: string;
  category: ItemCategory;
  priority: number;
  deadline: string;
  subtopics: string[];
  stageBucket: FocusBucket | null;
}

interface StudyTableProps {
  items: StudyItemSummary[];
  subtopicsByItem: Record<number, SubtopicDto[]>;
  focusQueue: FocusQueueView | null;
  activeSession: ActiveSessionDto | null;
  selectedItemId: number | null;
  detailOpen: boolean;
  density: TableDensity;
  draftItem: DraftNewItem | null;
  onDraftChange: (next: DraftNewItem) => void;
  onSaveDraft: () => Promise<void>;
  onDiscardDraft: () => void;
  onOpenDetail: (itemId: number) => void;
  onToggleManual: (item: StudyItemSummary) => Promise<void>;
  onAddSubtopic: (itemId: number, title: string) => Promise<void>;
  onToggleSubtopic: (
    itemId: number,
    subtopicId: number,
    completed: boolean,
  ) => Promise<void>;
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
}

interface SubtopicSectionHeaderProps {
  completedCount: number;
  totalCount: number;
  isAdding: boolean;
  controlsId: string;
  triggerAriaLabel: string;
  subtleUntilRowHover?: boolean;
  triggerRef: RefCallback<HTMLButtonElement>;
  onOpenAdd: () => void;
}

function SubtopicSectionHeader({
  completedCount,
  totalCount,
  isAdding,
  controlsId,
  triggerAriaLabel,
  subtleUntilRowHover = true,
  triggerRef,
  onOpenAdd,
}: SubtopicSectionHeaderProps) {
  const visibilityClasses = subtleUntilRowHover
    ? "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100"
    : "opacity-75 hover:opacity-100 group-hover/row:opacity-100 group-focus-within/row:opacity-100";

  return (
    <div className="flex items-center justify-between gap-gutter-sm">
      <div className="flex items-center gap-gutter-xs">
        <span className="text-label-md text-light-on-surface dark:text-dark-on-surface">
          Subtopics
        </span>
        {!isAdding ? (
          <button
            ref={triggerRef}
            type="button"
            onClick={onOpenAdd}
            aria-label={triggerAriaLabel}
            aria-expanded={false}
            aria-controls={controlsId}
            className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-label-sm text-light-on-surface-variant/80 transition-state-change hover:bg-light-surface-container hover:text-light-on-surface focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary active:scale-[0.97] dark:text-dark-on-surface-variant/80 dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface dark:focus-visible:ring-dark-primary ${visibilityClasses}`}
          >
            <MaterialSymbol name="add" className="text-[14px]" />
            <span>Add</span>
          </button>
        ) : null}
      </div>
      <span className="rounded-full bg-light-secondary-container dark:bg-dark-secondary-container px-2 py-0.5 font-mono text-mono-sm tabular-nums text-light-on-secondary-container dark:text-dark-on-secondary-container">
        {completedCount}/{totalCount}
      </span>
    </div>
  );
}

interface InlineSubtopicFormProps {
  formId: string;
  inputId: string;
  labelText: string;
  cancelAriaLabel: string;
  value: string;
  inputRef: RefCallback<HTMLInputElement>;
  onChange: (nextValue: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  onBlurEmpty: () => void;
}

function InlineSubtopicForm({
  formId,
  inputId,
  labelText,
  cancelAriaLabel,
  value,
  inputRef,
  onChange,
  onSubmit,
  onCancel,
  onBlurEmpty,
}: InlineSubtopicFormProps) {
  return (
    <form
      id={formId}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      onBlur={(e) => {
        if (
          !e.currentTarget.contains(e.relatedTarget as Node | null) &&
          !value.trim()
        ) {
          onBlurEmpty();
        }
      }}
      className="flex items-center gap-gutter-xs rounded border border-light-outline-variant bg-light-surface-container-lowest p-gutter-xs transition-state-change focus-within:ring-2 focus-within:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:focus-within:ring-dark-primary has-[button[type=submit]:hover]:border-light-outline has-[button[type=submit]:hover]:bg-light-surface-container dark:has-[button[type=submit]:hover]:border-dark-outline dark:has-[button[type=submit]:hover]:bg-dark-surface-container"
    >
      <label htmlFor={inputId} className="sr-only">
        {labelText}
      </label>
      <input
        id={inputId}
        ref={inputRef}
        autoFocus
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
        placeholder="Add a subtopic..."
        className="min-w-0 flex-1 bg-transparent px-2 py-0.5 text-body-sm text-light-on-surface placeholder:text-light-outline focus:outline-none dark:text-dark-on-surface dark:placeholder:text-dark-outline"
      />
      <button
        type="submit"
        className="inline-flex shrink-0 items-center gap-0.5 rounded-sm border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1 text-label-sm text-light-on-surface transition-state-change hover:bg-light-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary active:scale-[0.97] dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
      >
        <MaterialSymbol name="add" className="text-[14px]" />
        Add
      </button>
      <button
        type="button"
        onClick={onCancel}
        aria-label={cancelAriaLabel}
        title="Cancel (Esc)"
        className="inline-flex shrink-0 items-center justify-center rounded-sm p-1 text-light-on-surface-variant transition-state-change hover:bg-light-surface-container hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
      >
        <MaterialSymbol name="close" className="text-[14px]" />
      </button>
    </form>
  );
}

export function StudyTable({
  items,
  subtopicsByItem,
  focusQueue,
  activeSession,
  selectedItemId,
  detailOpen,
  density,
  draftItem,
  onDraftChange,
  onSaveDraft,
  onDiscardDraft,
  onOpenDetail,
  onToggleManual,
  onAddSubtopic,
  onToggleSubtopic,
  onStageTarget,
  onRemoveFromFocus,
  onStartTimer,
  onPauseTimer,
  onArchive,
  onDelete,
}: StudyTableProps) {
  const [subtopicInputs, setSubtopicInputs] = useState<Record<number, string>>(
    {},
  );
  const [openSubtopicAddIds, setOpenSubtopicAddIds] = useState<
    Record<number, boolean>
  >({});
  const [draftSubtopicInput, setDraftSubtopicInput] = useState<string>("");
  const [draftSubtopicOpen, setDraftSubtopicOpen] = useState<boolean>(false);
  const [savingDraft, setSavingDraft] = useState<boolean>(false);
  const draftTitleRef = useRef<HTMLInputElement | null>(null);
  const draftAddTriggerRef = useRef<HTMLButtonElement | null>(null);
  const draftSubtopicInputRef = useRef<HTMLInputElement | null>(null);
  const subtopicAddTriggerRefs = useRef<Record<number, HTMLButtonElement | null>>(
    {},
  );
  const subtopicAddInputRefs = useRef<Record<number, HTMLInputElement | null>>(
    {},
  );
  const hadDraftRef = useRef<boolean>(false);

  useEffect(() => {
    if (draftItem && !hadDraftRef.current) {
      draftTitleRef.current?.focus();
      setDraftSubtopicInput("");
      setDraftSubtopicOpen(false);
    }
    hadDraftRef.current = draftItem !== null;
  }, [draftItem]);

  const cellPaddingClass =
    density === "compact" ? "py-gutter-sm" : "py-gutter-lg";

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

  const openSubtopicForm = (itemId: number) => {
    setOpenSubtopicAddIds((prev) => ({ ...prev, [itemId]: true }));
  };

  const closeSubtopicForm = (
    itemId: number,
    options?: { clear?: boolean; restoreFocus?: boolean },
  ) => {
    setOpenSubtopicAddIds((prev) => ({ ...prev, [itemId]: false }));
    if (options?.clear) {
      setSubtopicInputs((prev) => ({ ...prev, [itemId]: "" }));
    }
    if (options?.restoreFocus) {
      requestAnimationFrame(() => {
        subtopicAddTriggerRefs.current[itemId]?.focus();
      });
    }
  };

  const handleQuickAddSubtopic = async (itemId: number) => {
    const title = (subtopicInputs[itemId] ?? "").trim();
    if (!title) return;
    await onAddSubtopic(itemId, title);
    setSubtopicInputs((prev) => ({ ...prev, [itemId]: "" }));
    subtopicAddInputRefs.current[itemId]?.focus();
  };

  const handleAddDraftSubtopic = () => {
    if (!draftItem) return;
    const trimmed = draftSubtopicInput.trim();
    if (!trimmed) return;
    onDraftChange({
      ...draftItem,
      subtopics: [...draftItem.subtopics, trimmed],
    });
    setDraftSubtopicInput("");
    draftSubtopicInputRef.current?.focus();
  };

  const handleSaveDraftClick = async () => {
    if (!draftItem || savingDraft) return;
    setSavingDraft(true);
    try {
      await onSaveDraft();
    } finally {
      setSavingDraft(false);
    }
  };

  const showEmpty = !draftItem && items.length === 0;

  return (
    <div className="w-full overflow-x-auto rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low transition-state-change">
      <table className="w-full border-collapse text-left">
        <thead className="bg-light-surface-container-low dark:bg-dark-surface-container border-b border-light-outline-variant dark:border-dark-outline-variant transition-state-change">
          <tr>
            <th className="min-w-[200px] px-gutter-md py-gutter-md text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Task &amp; Notes
            </th>
            <th className="min-w-[72px] px-gutter-md py-gutter-md text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Track
            </th>
            <th className="min-w-20 px-gutter-md py-gutter-md text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Priority
            </th>
            <th className="min-w-[92px] px-gutter-md py-gutter-md text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Deadline
            </th>
            <th className="min-w-[400px] px-gutter-md py-gutter-md text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Subtopics
            </th>
            <th className="min-w-[116px] px-gutter-md py-gutter-md text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Stage &amp; Timer
            </th>
            <th className="min-w-[100px] px-gutter-md py-gutter-md text-right text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Actions
            </th>
          </tr>
        </thead>

        <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          {draftItem ? (
            <tr className="group/row align-top bg-light-primary-container/20 dark:bg-dark-primary-container/25">
              {/* 1. Task & Notes */}
              <td className={`min-w-[200px] px-gutter-md ${cellPaddingClass}`}>
                <div className="space-y-gutter-xs">
                  <input
                    ref={draftTitleRef}
                    type="text"
                    value={draftItem.title}
                    onChange={(e) =>
                      onDraftChange({ ...draftItem, title: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleSaveDraftClick();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        onDiscardDraft();
                      }
                    }}
                    placeholder="New study item title..."
                    aria-label="New study item title"
                    className="w-full rounded border border-light-outline-variant bg-light-surface-container-lowest px-2.5 py-1.5 font-title text-title-md text-light-on-surface placeholder:text-light-outline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:placeholder:text-dark-outline dark:focus-visible:ring-dark-primary"
                  />
                  <input
                    type="text"
                    value={draftItem.notes}
                    onChange={(e) =>
                      onDraftChange({ ...draftItem, notes: e.target.value })
                    }
                    placeholder="Optional notes..."
                    aria-label="New study item notes"
                    className="w-full rounded border border-light-outline-variant bg-light-surface-container-lowest px-2.5 py-1 font-body text-body-sm text-light-on-surface-variant placeholder:text-light-outline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:placeholder:text-dark-outline dark:focus-visible:ring-dark-primary"
                  />
                </div>
              </td>

              {/* 2. Track */}
              <td className={`min-w-[72px] px-gutter-md ${cellPaddingClass}`}>
                <select
                  aria-label="New item track"
                  value={draftItem.category}
                  onChange={(e) =>
                    onDraftChange({
                      ...draftItem,
                      category: e.target.value as ItemCategory,
                    })
                  }
                  className="rounded border border-light-outline-variant bg-light-surface-container-lowest px-2 py-1 text-label-sm text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
                >
                  <option value="project">Project</option>
                  <option value="skill">Skill</option>
                  <option value="topic">Topic</option>
                </select>
              </td>

              {/* 3. Priority */}
              <td className={`min-w-20 px-gutter-md ${cellPaddingClass}`}>
                <select
                  aria-label="New item priority"
                  value={draftItem.priority}
                  onChange={(e) =>
                    onDraftChange({
                      ...draftItem,
                      priority: Number(e.target.value),
                    })
                  }
                  className="rounded border border-light-outline-variant bg-light-surface-container-lowest px-2 py-1 text-label-sm text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
                >
                  <option value={4}>P4 Urgent</option>
                  <option value={3}>P3 High</option>
                  <option value={2}>P2 Mid</option>
                  <option value={1}>P1 Low</option>
                </select>
              </td>

              {/* 4. Deadline */}
              <td className={`min-w-[92px] px-gutter-md ${cellPaddingClass}`}>
                <input
                  type="date"
                  aria-label="New item deadline"
                  value={draftItem.deadline}
                  onChange={(e) =>
                    onDraftChange({ ...draftItem, deadline: e.target.value })
                  }
                  className="rounded border border-light-outline-variant bg-light-surface-container-lowest px-2 py-1 font-mono text-mono-sm tabular-nums text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
                />
              </td>

              {/* 5. Subtopics */}
              <td className={`min-w-[400px] px-gutter-md ${cellPaddingClass}`}>
                <div className="space-y-gutter-sm">
                  <SubtopicSectionHeader
                    completedCount={0}
                    totalCount={draftItem.subtopics.length}
                    isAdding={draftSubtopicOpen}
                    controlsId="draft-add-subtopic-form"
                    triggerAriaLabel="Add draft subtopic"
                    subtleUntilRowHover={false}
                    triggerRef={(el) => {
                      draftAddTriggerRef.current = el;
                    }}
                    onOpenAdd={() => setDraftSubtopicOpen(true)}
                  />

                  {draftItem.subtopics.length > 0 ? (
                    <div className="max-h-48 overflow-y-auto flex flex-col gap-gutter-xs pr-gutter-xs">
                      {draftItem.subtopics.map((subTitle, idx) => (
                        <div
                          key={`${subTitle}-${idx}`}
                          className="flex items-center justify-between gap-gutter-sm rounded bg-light-surface-container-low/70 dark:bg-dark-surface-container/70 px-gutter-sm py-gutter-xs"
                        >
                          <span className="truncate text-body-sm text-light-on-surface dark:text-dark-on-surface">
                            {subTitle}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onDraftChange({
                                ...draftItem,
                                subtopics: draftItem.subtopics.filter(
                                  (_, i) => i !== idx,
                                ),
                              })
                            }
                            aria-label="Remove draft subtopic"
                            className="rounded p-0.5 text-light-error hover:bg-light-error-container dark:text-dark-error dark:hover:bg-dark-error-container"
                          >
                            <MaterialSymbol
                              name="close"
                              className="text-[14px]"
                            />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {draftSubtopicOpen ? (
                    <InlineSubtopicForm
                      formId="draft-add-subtopic-form"
                      inputId="draft-subtopic-input"
                      labelText="Draft subtopic title"
                      cancelAriaLabel="Cancel adding draft subtopic"
                      value={draftSubtopicInput}
                      inputRef={(el) => {
                        draftSubtopicInputRef.current = el;
                      }}
                      onChange={setDraftSubtopicInput}
                      onSubmit={handleAddDraftSubtopic}
                      onCancel={() => {
                        setDraftSubtopicInput("");
                        setDraftSubtopicOpen(false);
                        requestAnimationFrame(() => {
                          draftAddTriggerRef.current?.focus();
                        });
                      }}
                      onBlurEmpty={() => setDraftSubtopicOpen(false)}
                    />
                  ) : null}
                </div>
              </td>

              {/* 6. Stage & Timer */}
              <td className={`min-w-[116px] px-gutter-md ${cellPaddingClass}`}>
                <div className="flex flex-col gap-gutter-xs">
                  <button
                    type="button"
                    onClick={() =>
                      onDraftChange({
                        ...draftItem,
                        stageBucket:
                          draftItem.stageBucket === "now" ? null : "now",
                      })
                    }
                    className={`w-full rounded border px-2 py-1 text-label-sm transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                      draftItem.stageBucket === "now"
                        ? "border-light-primary dark:border-dark-primary bg-stage-now text-on-stage-now"
                        : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
                    }`}
                  >
                    Stage Now
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onDraftChange({
                        ...draftItem,
                        stageBucket:
                          draftItem.stageBucket === "today" ? null : "today",
                      })
                    }
                    className={`w-full rounded border px-2 py-1 text-label-sm transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                      draftItem.stageBucket === "today"
                        ? "border-success bg-stage-today text-on-stage-today"
                        : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
                    }`}
                  >
                    Stage Today
                  </button>
                </div>
              </td>

              {/* 7. Actions */}
              <td
                className={`min-w-[100px] px-gutter-md text-right ${cellPaddingClass}`}
              >
                <div className="inline-flex items-center justify-end gap-gutter-xs">
                  <button
                    type="button"
                    disabled={savingDraft}
                    onClick={() => {
                      void handleSaveDraftClick();
                    }}
                    className="rounded bg-light-primary dark:bg-dark-primary px-3 py-1.5 text-label-sm text-light-on-primary dark:text-dark-on-primary transition-state-change hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    disabled={savingDraft}
                    onClick={onDiscardDraft}
                    aria-label="Discard draft item"
                    title="Discard draft"
                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-light-outline-variant text-light-error transition-state-change hover:bg-light-error-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-error dark:hover:bg-dark-error-container"
                  >
                    <MaterialSymbol name="delete" className="text-[16px]" />
                  </button>
                </div>
              </td>
            </tr>
          ) : null}

          {showEmpty ? (
            <tr className="align-top">
              <td
                colSpan={7}
                className="px-gutter-lg py-section text-center text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                No study items match the current filters.
              </td>
            </tr>
          ) : (
            items.map((item) => {
              const isSelected = detailOpen && item.id === selectedItemId;
              const pBadge = priorityBadge(item.priority);
              const subtopics = subtopicsByItem[item.id] ?? [];
              const wholeNowEntry = findFocusEntry(item.id, null, "now");
              const wholeTodayEntry = findFocusEntry(item.id, null, "today");
              const isRowTimerActive =
                activeSession !== null && activeSession.item_id === item.id;
              const subtopicInput = subtopicInputs[item.id] ?? "";
              const isAddingSubtopic = Boolean(openSubtopicAddIds[item.id]);

              return (
                <tr
                  key={item.id}
                  className={`group/row align-top transition-state-change ${
                    isSelected
                      ? "bg-light-primary-container/15 dark:bg-dark-primary-container/20"
                      : "hover:bg-light-surface-container-low/50 dark:hover:bg-dark-surface-container/60"
                  }`}
                >
                  {/* 1. Task & Notes */}
                  <td
                    className={`min-w-[200px] px-gutter-md ${cellPaddingClass}`}
                  >
                    <div className="flex items-start gap-gutter-sm">
                      <input
                        type="checkbox"
                        checked={item.effective_completed}
                        disabled={item.total_subtopics > 0}
                        title={
                          item.total_subtopics > 0
                            ? "Completion derives from subtopics"
                            : "Toggle completion"
                        }
                        aria-label={`Mark ${item.title} complete`}
                        onChange={() => {
                          void onToggleManual(item);
                        }}
                        className="mt-1 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => onOpenDetail(item.id)}
                          className={`text-left font-title text-title-md transition-state-change hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                            item.effective_completed
                              ? "text-light-outline line-through dark:text-dark-outline"
                              : "text-light-on-surface dark:text-dark-on-surface"
                          }`}
                        >
                          {item.title}
                        </button>
                        {item.notes ? (
                          <p className="mt-1 font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2">
                            {item.notes}
                          </p>
                        ) : null}
                        {item.is_overdue ? (
                          <span className="mt-1.5 inline-block rounded-full bg-light-error-container px-2 py-0.5 text-label-sm text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
                            Overdue
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </td>

                  {/* 2. Track */}
                  <td
                    className={`min-w-[72px] px-gutter-md ${cellPaddingClass}`}
                  >
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 text-label-sm ${categoryBadgeClass(
                        item.category,
                      )}`}
                    >
                      {categoryLabel(item.category)}
                    </span>
                  </td>

                  {/* 3. Priority */}
                  <td className={`min-w-20 px-gutter-md ${cellPaddingClass}`}>
                    <span
                      className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-label-sm ${pBadge.className}`}
                    >
                      {pBadge.label}
                    </span>
                  </td>

                  {/* 4. Deadline */}
                  <td
                    className={`min-w-[92px] px-gutter-md ${cellPaddingClass}`}
                  >
                    <span
                      className={`font-mono text-mono-sm tabular-nums ${
                        item.is_overdue
                          ? "text-light-error dark:text-dark-error font-semibold"
                          : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      }`}
                    >
                      {item.deadline ?? "—"}
                    </span>
                  </td>

                  {/* 5. Subtopics */}
                  <td
                    className={`min-w-[400px] px-gutter-md ${cellPaddingClass}`}
                  >
                    <div className="space-y-gutter-sm">
                      <SubtopicSectionHeader
                        completedCount={item.completed_subtopics}
                        totalCount={item.total_subtopics}
                        isAdding={isAddingSubtopic}
                        controlsId={`add-subtopic-form-${item.id}`}
                        triggerAriaLabel={`Add subtopic to ${item.title}`}
                        triggerRef={(el) => {
                          subtopicAddTriggerRefs.current[item.id] = el;
                        }}
                        onOpenAdd={() => openSubtopicForm(item.id)}
                      />

                      {subtopics.length > 0 ? (
                        <div className="max-h-48 overflow-y-auto flex flex-col gap-gutter-xs pr-gutter-xs">
                          {subtopics.map((sub) => {
                            const subNowEntry = findFocusEntry(
                              item.id,
                              sub.id,
                              "now",
                            );
                            const subTodayEntry = findFocusEntry(
                              item.id,
                              sub.id,
                              "today",
                            );
                            return (
                              <div
                                key={sub.id}
                                className="flex items-center justify-between gap-gutter-sm rounded bg-light-surface-container-low/70 dark:bg-dark-surface-container/70 px-gutter-sm py-gutter-xs"
                              >
                                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-gutter-sm">
                                  <input
                                    type="checkbox"
                                    checked={sub.is_completed}
                                    onChange={() => {
                                      void onToggleSubtopic(
                                        item.id,
                                        sub.id,
                                        sub.is_completed,
                                      );
                                    }}
                                  />
                                  <span
                                    className={`truncate text-body-sm ${
                                      sub.is_completed
                                        ? "text-light-outline line-through dark:text-dark-outline"
                                        : "text-light-on-surface dark:text-dark-on-surface"
                                    }`}
                                  >
                                    {sub.title}
                                  </span>
                                </label>

                                {!item.is_archived ? (
                                  <div className="flex shrink-0 items-center gap-gutter-xs">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (subNowEntry) {
                                          void onRemoveFromFocus(
                                            subNowEntry.focus_id,
                                          );
                                        } else {
                                          void onStageTarget(
                                            item.id,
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
                                            item.id,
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
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      ) : null}

                      {isAddingSubtopic ? (
                        <InlineSubtopicForm
                          formId={`add-subtopic-form-${item.id}`}
                          inputId={`add-subtopic-input-${item.id}`}
                          labelText={`Add subtopic to ${item.title}`}
                          cancelAriaLabel={`Cancel adding subtopic to ${item.title}`}
                          value={subtopicInput}
                          inputRef={(el) => {
                            subtopicAddInputRefs.current[item.id] = el;
                          }}
                          onChange={(nextValue) =>
                            setSubtopicInputs((prev) => ({
                              ...prev,
                              [item.id]: nextValue,
                            }))
                          }
                          onSubmit={() => {
                            void handleQuickAddSubtopic(item.id);
                          }}
                          onCancel={() =>
                            closeSubtopicForm(item.id, {
                              clear: true,
                              restoreFocus: true,
                            })
                          }
                          onBlurEmpty={() => closeSubtopicForm(item.id)}
                        />
                      ) : null}
                    </div>
                  </td>

                  {/* 6. Stage & Timer */}
                  <td
                    className={`min-w-[116px] px-gutter-md ${cellPaddingClass}`}
                  >
                    <div className="flex flex-col gap-gutter-xs">
                      <button
                        type="button"
                        disabled={item.is_archived}
                        onClick={() => {
                          if (wholeNowEntry) {
                            void onRemoveFromFocus(wholeNowEntry.focus_id);
                          } else {
                            void onStageTarget(item.id, null, "now");
                          }
                        }}
                        className={`w-full rounded border px-2 py-1 text-label-sm transition-state-change disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                          wholeNowEntry
                            ? "border-light-primary dark:border-dark-primary bg-stage-now text-on-stage-now"
                            : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
                        }`}
                      >
                        Stage Now
                      </button>

                      <button
                        type="button"
                        disabled={item.is_archived}
                        onClick={() => {
                          if (wholeTodayEntry) {
                            void onRemoveFromFocus(wholeTodayEntry.focus_id);
                          } else {
                            void onStageTarget(item.id, null, "today");
                          }
                        }}
                        className={`w-full rounded border px-2 py-1 text-label-sm transition-state-change disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                          wholeTodayEntry
                            ? "border-success bg-stage-today text-on-stage-today"
                            : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
                        }`}
                      >
                        Stage Today
                      </button>

                      <button
                        type="button"
                        disabled={item.is_archived && !isRowTimerActive}
                        onClick={() => {
                          if (isRowTimerActive && activeSession) {
                            void onPauseTimer(activeSession.id, null);
                          } else {
                            void onStartTimer(item.id, null);
                          }
                        }}
                        className={`inline-flex w-full items-center justify-center gap-1 rounded border px-2 py-1 text-label-sm transition-state-change disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                          isRowTimerActive
                            ? "border-success bg-success-container text-on-success-container"
                            : "border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
                        }`}
                      >
                        <MaterialSymbol
                          name={isRowTimerActive ? "pause" : "play_arrow"}
                          className="text-[14px]"
                        />
                        <span>
                          {isRowTimerActive ? "Pause Timer" : "Start Timer"}
                        </span>
                      </button>
                    </div>
                  </td>

                  {/* 7. Actions */}
                  <td
                    className={`min-w-[100px] px-gutter-md text-right ${cellPaddingClass}`}
                  >
                    <div className="inline-flex items-center justify-end gap-gutter-xs">
                      <button
                        type="button"
                        onClick={() => onOpenDetail(item.id)}
                        aria-label={`Open detail panel for ${item.title}`}
                        title="Open detail panel"
                        className="inline-flex h-8 w-8 items-center justify-center rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant transition-state-change hover:bg-light-surface-container hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:hover:text-dark-on-surface"
                      >
                        <MaterialSymbol
                          name="dock_to_left"
                          className="text-[16px]"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void onArchive(item);
                        }}
                        aria-label={
                          item.is_archived
                            ? `Restore ${item.title}`
                            : `Archive ${item.title}`
                        }
                        title={item.is_archived ? "Restore" : "Archive"}
                        className="inline-flex h-8 w-8 items-center justify-center rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant transition-state-change hover:bg-light-surface-container hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:hover:text-dark-on-surface"
                      >
                        <MaterialSymbol
                          name="archive"
                          className="text-[16px]"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void onDelete(item.id);
                        }}
                        aria-label={`Delete ${item.title}`}
                        title="Delete"
                        className="inline-flex h-8 w-8 items-center justify-center rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-error transition-state-change hover:bg-light-error-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-error dark:hover:bg-dark-error-container"
                      >
                        <MaterialSymbol name="delete" className="text-[16px]" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

export function buildCreateItemInputFromDraft(
  draft: DraftNewItem,
): CreateItemInput {
  return {
    title: draft.title,
    category: draft.category,
    priority: draft.priority,
    deadline: draft.deadline.trim() ? draft.deadline.trim() : null,
    notes: draft.notes.trim() ? draft.notes.trim() : null,
    initial_subtopics: draft.subtopics
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  };
}
