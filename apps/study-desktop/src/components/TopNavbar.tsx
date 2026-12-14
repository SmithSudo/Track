import type { ActiveSessionDto, ItemCategory } from "../types";
import { useTheme } from "../hooks/useTheme";
import { MaterialSymbol } from "./MaterialSymbol";
import { PomodoroClockWidget } from "./PomodoroClockWidget";

export type StageStatusFilter = "all" | "now" | "today" | "unstaged";
export type BacklogSortKey = "priority" | "deadline" | "title";

interface TopNavbarProps {
  categoryFilter: ItemCategory | null;
  onCategoryChange: (category: ItemCategory | null) => void;
  statusFilter: StageStatusFilter;
  onStatusFilterChange: (status: StageStatusFilter) => void;
  sortKey: BacklogSortKey;
  onSortKeyChange: (sort: BacklogSortKey) => void;
  archivedFilter: boolean;
  onArchivedFilterChange: (archived: boolean) => void;
  activeSession: ActiveSessionDto | null;
  selectedItemId: number | null;
  fallbackItemId: number | null;
  onStartTimer: (itemId: number, subtopicId: number | null) => Promise<void>;
  onPauseTimer: (sessionId: number, notes: string | null) => Promise<void>;
  onDiscardTimer: (sessionId: number) => Promise<void>;
  onResetLocal?: () => void;
  onPomodoroComplete?: () => void;
  onNoItemToStart: () => void;
  onNewItem: () => void;
  onOpenFocusWindow: () => void;
  onOpenSettings: () => void;
}

const TRACK_TABS: Array<{ value: ItemCategory | null; label: string }> = [
  { value: null, label: "All" },
  { value: "project", label: "Projects" },
  { value: "skill", label: "Skills" },
  { value: "topic", label: "Topics" },
];

export function TopNavbar({
  categoryFilter,
  onCategoryChange,
  statusFilter,
  onStatusFilterChange,
  sortKey,
  onSortKeyChange,
  archivedFilter,
  onArchivedFilterChange,
  activeSession,
  selectedItemId,
  fallbackItemId,
  onStartTimer,
  onPauseTimer,
  onDiscardTimer,
  onResetLocal,
  onPomodoroComplete,
  onNoItemToStart,
  onNewItem,
  onOpenFocusWindow,
  onOpenSettings,
}: TopNavbarProps) {
  const { theme, pomodoroMinutes, setPomodoroMinutes, toggleDarkMode } =
    useTheme();
  const isDark = theme === "dark";

  return (
    <header className="sticky top-0 z-20 bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant transition-state-change">
      <div className="max-w-7xl w-full mx-auto px-page-margin py-2 flex items-center justify-between gap-3 flex-wrap min-[1150px]:flex-nowrap">
        {/* Left Group */}
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap min-[1150px]:flex-nowrap">
          <div className="inline-flex items-center gap-1.5 shrink-0">
            <div className="w-7 h-7 rounded bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container inline-flex items-center justify-center shrink-0">
              <MaterialSymbol name="menu_book" className="text-[16px]" />
            </div>
            <span className="font-headline text-[15px] font-bold shrink-0 text-light-on-surface dark:text-dark-on-surface">
              Track
            </span>
          </div>

          <span
            aria-hidden="true"
            className="h-4 w-px bg-light-outline-variant dark:bg-dark-outline-variant mx-1 shrink-0"
          />

          <nav
            aria-label="Track filters"
            className="h-8 inline-flex items-center p-0.5 rounded bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant shrink-0 transition-state-change"
          >
            {TRACK_TABS.map((tab) => {
              const active = categoryFilter === tab.value;
              return (
                <button
                  key={tab.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onCategoryChange(tab.value)}
                  className={`h-7 px-2.5 rounded-sm text-xs font-medium whitespace-nowrap inline-flex items-center transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary ${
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

          <select
            aria-label="Status filter"
            value={statusFilter}
            onChange={(e) =>
              onStatusFilterChange(e.target.value as StageStatusFilter)
            }
            className="h-8 text-xs pl-2.5 pr-7 rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface shrink-0 transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
          >
            <option value="all">All Status</option>
            <option value="now">Staged Now</option>
            <option value="today">Staged Today</option>
            <option value="unstaged">Unstaged</option>
          </select>

          <select
            aria-label="Sort order"
            value={sortKey}
            onChange={(e) =>
              onSortKeyChange(e.target.value as BacklogSortKey)
            }
            className="h-8 text-xs pl-2.5 pr-7 rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface shrink-0 transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
          >
            <option value="priority">Priority &amp; Deadline</option>
            <option value="deadline">Deadline Soonest</option>
            <option value="title">Title (A–Z)</option>
          </select>

          <label className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-xs text-light-on-surface-variant whitespace-nowrap shrink-0 cursor-pointer transition-state-change hover:bg-light-surface-container focus-within:ring-2 focus-within:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-within:ring-dark-primary">
            <input
              type="checkbox"
              checked={archivedFilter}
              onChange={(e) => onArchivedFilterChange(e.target.checked)}
              className="focus-visible:outline-none"
            />
            <span>Archived</span>
          </label>
        </div>

        {/* Right Group */}
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap min-[1150px]:flex-nowrap">
          <PomodoroClockWidget
            activeSession={activeSession}
            pomodoroMinutes={pomodoroMinutes}
            selectedItemId={selectedItemId}
            fallbackItemId={fallbackItemId}
            onStartTimer={onStartTimer}
            onPauseTimer={onPauseTimer}
            onDiscardTimer={onDiscardTimer}
            onChangePomodoroMinutes={setPomodoroMinutes}
            onResetLocal={onResetLocal}
            onPomodoroComplete={onPomodoroComplete}
            onNoItemToStart={onNoItemToStart}
          />

          <button
            type="button"
            onClick={onNewItem}
            className="h-8 px-3 inline-flex items-center gap-1 rounded bg-light-primary dark:bg-dark-primary text-xs font-semibold text-light-on-primary dark:text-dark-on-primary whitespace-nowrap transition-state-change hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 dark:focus-visible:ring-dark-primary"
          >
            <MaterialSymbol name="add" className="text-[16px]" />
            <span>New Item</span>
          </button>

          <button
            type="button"
            onClick={onOpenFocusWindow}
            title="Open Focus Window"
            aria-label="Open Focus Window"
            className="h-8 px-2.5 inline-flex items-center gap-1 rounded border border-light-outline-variant bg-light-surface-container-lowest text-xs font-medium text-light-on-surface whitespace-nowrap transition-state-change hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
          >
            <MaterialSymbol name="open_in_new" className="text-[15px]" />
            <span>Focus</span>
          </button>

          <button
            type="button"
            onClick={toggleDarkMode}
            aria-label={
              isDark ? "Switch to light theme" : "Switch to dark theme"
            }
            title={isDark ? "Switch to light theme" : "Switch to dark theme"}
            className="inline-flex h-8 w-8 items-center justify-center rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant transition-state-change hover:bg-light-surface-container hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:hover:text-dark-on-surface dark:focus-visible:ring-dark-primary"
          >
            <MaterialSymbol
              name={isDark ? "light_mode" : "dark_mode"}
              className="text-[16px]"
            />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open settings"
            title="Settings"
            className="inline-flex h-8 w-8 items-center justify-center rounded border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant transition-state-change hover:bg-light-surface-container hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:hover:text-dark-on-surface dark:focus-visible:ring-dark-primary"
          >
            <MaterialSymbol name="tune" className="text-[16px]" />
          </button>
        </div>
      </div>
    </header>
  );
}
