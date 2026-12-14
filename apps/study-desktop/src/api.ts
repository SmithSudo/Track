import { invoke } from "@tauri-apps/api/core";
import type {
  ActiveSessionDto,
  ApiError,
  ArchiveCompletedResult,
  BackupFormat,
  BackupReport,
  CreateItemInput,
  FocusBucket,
  FocusQueueView,
  HistoryFilter,
  ItemFilter,
  ItemSort,
  Revisioned,
  StopSessionResult,
  StudyHistoryView,
  StudyItemDetail,
  StudyItemSummary,
  StudySessionDto,
  SubtopicDto,
  UpdateItemPatch,
} from "./types";

const VALID_CODES = new Set<ApiError["code"]>([
  "VALIDATION",
  "NOT_FOUND",
  "CONFLICT",
  "INTERNAL",
]);

export function parseApiError(err: unknown): ApiError {
  if (typeof err === "object" && err !== null) {
    const candidate = err as Record<string, unknown>;
    if (
      typeof candidate.code === "string" &&
      VALID_CODES.has(candidate.code as ApiError["code"]) &&
      typeof candidate.message === "string"
    ) {
      return {
        code: candidate.code as ApiError["code"],
        field: typeof candidate.field === "string" ? candidate.field : null,
        message: candidate.message,
      };
    }
    if (typeof candidate.message === "string") {
      return { code: "INTERNAL", field: null, message: candidate.message };
    }
  }
  if (typeof err === "string") {
    return { code: "INTERNAL", field: null, message: err };
  }
  return {
    code: "INTERNAL",
    field: null,
    message: "An unexpected error occurred.",
  };
}

export function listItems(
  filter: ItemFilter,
  sort: ItemSort,
): Promise<Revisioned<StudyItemSummary[]>> {
  return invoke("list_items", { filter, sort });
}

export function getItemDetail(
  itemId: number,
): Promise<Revisioned<StudyItemDetail>> {
  return invoke("get_item_detail", { itemId });
}

export function createItem(
  input: CreateItemInput,
): Promise<Revisioned<StudyItemSummary>> {
  return invoke("create_item", {
    title: input.title,
    category: input.category,
    priority: input.priority,
    deadline: input.deadline,
    notes: input.notes,
    initialSubtopics: input.initial_subtopics,
  });
}

export function updateItem(
  itemId: number,
  patch: UpdateItemPatch,
): Promise<Revisioned<StudyItemSummary>> {
  return invoke("update_item", { itemId, patch });
}

export function toggleItemManual(
  itemId: number,
  completed: boolean,
  autoArchive = false,
): Promise<Revisioned<StudyItemSummary>> {
  return invoke("toggle_item_manual", { itemId, completed, autoArchive });
}

export function archiveItem(
  itemId: number,
  archived: boolean,
): Promise<Revisioned<StudyItemSummary>> {
  return invoke("archive_item", { itemId, archived });
}

export function archiveCompletedTasks(): Promise<
  Revisioned<ArchiveCompletedResult>
> {
  return invoke("archive_completed_tasks");
}

export function deleteItem(itemId: number): Promise<Revisioned<null>> {
  return invoke("delete_item", { itemId });
}

export function addSubtopic(
  itemId: number,
  title: string,
): Promise<Revisioned<StudyItemSummary>> {
  return invoke("add_subtopic", { itemId, title });
}

export function toggleSubtopic(
  subtopicId: number,
  completed: boolean,
  autoArchive = false,
): Promise<Revisioned<StudyItemSummary>> {
  return invoke("toggle_subtopic", { subtopicId, completed, autoArchive });
}

export function reorderSubtopics(
  itemId: number,
  orderedIds: number[],
): Promise<Revisioned<SubtopicDto[]>> {
  return invoke("reorder_subtopics", { itemId, orderedIds });
}

export function deleteSubtopic(
  subtopicId: number,
): Promise<Revisioned<StudyItemSummary>> {
  return invoke("delete_subtopic", { subtopicId });
}

export function getFocusQueue(): Promise<Revisioned<FocusQueueView>> {
  return invoke("get_focus_queue");
}

export function stageForFocus(
  itemId: number,
  subtopicId: number | null,
  bucket: FocusBucket,
  openWindow: boolean,
): Promise<Revisioned<FocusQueueView>> {
  return invoke("stage_for_focus", {
    itemId,
    subtopicId,
    bucket,
    openWindow,
  });
}

export function setFocusBucket(
  focusId: number,
  bucket: FocusBucket,
): Promise<Revisioned<FocusQueueView>> {
  return invoke("set_focus_bucket", { focusId, bucket });
}

export function reorderFocusQueue(
  bucket: FocusBucket,
  orderedIds: number[],
): Promise<Revisioned<FocusQueueView>> {
  return invoke("reorder_focus_queue", { bucket, orderedIds });
}

export function removeFromFocus(
  focusId: number,
): Promise<Revisioned<FocusQueueView>> {
  return invoke("remove_from_focus", { focusId });
}

export function clearFocusQueue(): Promise<Revisioned<null>> {
  return invoke("clear_focus_queue");
}

export function toggleFocusWindow(): Promise<boolean> {
  return invoke("toggle_focus_window");
}

export function getActiveSession(): Promise<Revisioned<ActiveSessionDto | null>> {
  return invoke("get_active_session");
}

export function startSession(
  itemId: number,
  subtopicId: number | null,
): Promise<Revisioned<ActiveSessionDto>> {
  return invoke("start_session", { itemId, subtopicId });
}

export function stopSession(
  sessionId: number,
  notes: string | null,
): Promise<Revisioned<StopSessionResult>> {
  return invoke("stop_session", { sessionId, notes });
}

export function trimActiveSession(
  sessionId: number,
  endedAt: string,
  notes: string | null,
): Promise<Revisioned<StudySessionDto>> {
  return invoke("trim_active_session", { sessionId, endedAt, notes });
}

export function discardActiveSession(
  sessionId: number,
): Promise<Revisioned<null>> {
  return invoke("discard_active_session", { sessionId });
}

export function listSessionHistory(
  filter: HistoryFilter,
): Promise<Revisioned<StudyHistoryView>> {
  return invoke("list_session_history", { filter });
}

export function toggleHistoryWindow(): Promise<boolean> {
  return invoke("toggle_history_window");
}

export function exportBackup(
  format: BackupFormat,
): Promise<BackupReport | null> {
  return invoke("export_backup", { format });
}
