export type ItemCategory = "project" | "skill" | "topic";

export type FocusBucket = "now" | "today";

export type ItemSort = "priority_deadline" | "created_desc" | "updated_desc";

export type BackupFormat = "sqlite" | "json";

export interface Revisioned<T> {
  revision: number;
  data: T;
}

export interface ApiError {
  code: "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "INTERNAL";
  field: string | null;
  message: string;
}

export interface StudyItemSummary {
  id: number;
  title: string;
  category: ItemCategory;
  priority: number;
  deadline: string | null;
  notes: string | null;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
  total_subtopics: number;
  completed_subtopics: number;
  effective_completed: boolean;
  effective_completed_at: string | null;
  is_overdue: boolean;
}

export interface SubtopicDto {
  id: number;
  item_id: number;
  title: string;
  is_completed: boolean;
  completed_at: string | null;
  sort_order: number;
}

export interface StudySessionDto {
  id: number;
  item_id: number | null;
  item_title: string;
  item_category: ItemCategory;
  subtopic_id: number | null;
  subtopic_title: string | null;
  started_at: string;
  ended_at: string | null;
  duration_secs: number;
  notes: string | null;
}

export interface HistoryFilter {
  category: ItemCategory | null;
  search: string | null;
}

export interface StudyHistoryView {
  sessions: StudySessionDto[];
  total_sessions: number;
  total_logged_secs: number;
  today_logged_secs: number;
}

export interface StudyItemDetail {
  item: StudyItemSummary;
  subtopics: SubtopicDto[];
  recent_sessions: StudySessionDto[];
}

export interface ActiveSessionDto {
  id: number;
  item_id: number;
  item_title: string;
  item_category: ItemCategory;
  subtopic_id: number | null;
  subtopic_title: string | null;
  started_at: string;
}

export interface StopSessionResult {
  session: StudySessionDto;
  clock_skew_detected: boolean;
}

export interface FocusEntryDto {
  focus_id: number;
  bucket: FocusBucket;
  sort_order: number;
  added_at: string;
  item: StudyItemSummary;
  subtopic: SubtopicDto | null;
}

export interface FocusQueueView {
  selected_date: string;
  now: FocusEntryDto[];
  today: FocusEntryDto[];
  active_session: ActiveSessionDto | null;
  today_logged_secs: number;
}

export interface ItemFilter {
  category: ItemCategory | null;
  archived: boolean;
  completed: boolean | null;
}

export interface CreateItemInput {
  title: string;
  category: ItemCategory;
  priority: number;
  deadline: string | null;
  notes: string | null;
  initial_subtopics: string[];
}

/**
 * Typed partial update for `study_items`.
 * Omit keys to leave unchanged; pass `null` explicitly ONLY for nullable columns (`deadline`, `notes`).
 */
export interface UpdateItemPatch {
  title?: string;
  category?: ItemCategory;
  priority?: number;
  deadline?: string | null;
  notes?: string | null;
}

export interface BackupReport {
  destination: string;
  bytes_written: number;
  created_at: string;
}

export interface ArchiveCompletedResult {
  archived_count: number;
  archived_item_ids: number[];
  stopped_session_id: number | null;
}

export const EVENT_BACKLOG_CHANGED = "study:backlog_changed";
export const EVENT_FOCUS_CHANGED = "study:focus_changed";
export const EVENT_SESSION_CHANGED = "study:session_changed";

export interface BacklogChangedPayload {
  revision: number;
  item_id: number | null;
}

export interface FocusChangedPayload {
  revision: number;
  selected_date: string;
}

export interface SessionChangedPayload {
  revision: number;
  active_session: ActiveSessionDto | null;
}
