import type { FocusQueueView, ItemCategory, StudyItemSummary } from "../types";

export interface WeekdayCompletion {
  label: string;
  count: number;
  isToday: boolean;
}

interface AnalyticsOverviewProps {
  activeItems: StudyItemSummary[];
  focusQueue: FocusQueueView | null;
  weeklyCompletions: WeekdayCompletion[];
}

const DONUT_CIRCUMFERENCE = 251.2;

const TRACK_ROWS: Array<{
  category: ItemCategory;
  label: string;
  badgeClass: string;
  barClass: string;
}> = [
  {
    category: "project",
    label: "Projects",
    badgeClass: "bg-track-project text-on-track-project",
    barClass: "bg-light-primary dark:bg-dark-primary",
  },
  {
    category: "skill",
    label: "Skills",
    badgeClass: "bg-track-skill text-on-track-skill",
    barClass: "bg-on-track-skill",
  },
  {
    category: "topic",
    label: "Topics",
    badgeClass: "bg-track-topic text-on-track-topic",
    barClass: "bg-on-track-topic",
  },
];

export function AnalyticsOverview({
  activeItems,
  focusQueue,
  weeklyCompletions,
}: AnalyticsOverviewProps) {
  let doneSubtopics = 0;
  let totalSubtopics = 0;
  let completedTasks = 0;

  const trackStats: Record<ItemCategory, { done: number; total: number }> = {
    project: { done: 0, total: 0 },
    skill: { done: 0, total: 0 },
    topic: { done: 0, total: 0 },
  };

  const activeItemIds = new Set<number>();
  for (const item of activeItems) {
    if (item.is_archived) continue;
    activeItemIds.add(item.id);
    doneSubtopics += item.completed_subtopics;
    totalSubtopics += item.total_subtopics;
    if (item.effective_completed) {
      completedTasks += 1;
    }
    trackStats[item.category].done += item.completed_subtopics;
    trackStats[item.category].total += item.total_subtopics;
  }

  const activeTasks = activeItemIds.size;
  const overallRatio =
    totalSubtopics > 0 ? Math.min(1, doneSubtopics / totalSubtopics) : 0;
  const overallPct = Math.round(overallRatio * 100);
  const dashOffset = DONUT_CIRCUMFERENCE * (1 - overallRatio);

  const stagedActiveIds = new Set<number>();
  if (focusQueue) {
    for (const entry of focusQueue.now) {
      if (activeItemIds.has(entry.item.id)) {
        stagedActiveIds.add(entry.item.id);
      }
    }
    for (const entry of focusQueue.today) {
      if (activeItemIds.has(entry.item.id)) {
        stagedActiveIds.add(entry.item.id);
      }
    }
  }
  const stagedCount = stagedActiveIds.size;

  const weeklyTotal = weeklyCompletions.reduce((sum, d) => sum + d.count, 0);
  const maxDailyCount = Math.max(1, ...weeklyCompletions.map((d) => d.count));
  const weeklyAriaSummary = weeklyCompletions
    .map((d) => `${d.label}: ${d.count}`)
    .join(", ");

  const cardClass =
    "rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-lg flex flex-col justify-between gap-gutter-md transition-state-change";

  return (
    <section
      aria-label="Workspace analytics overview"
      className="grid grid-cols-1 lg:grid-cols-3 gap-gutter-lg"
    >
      {/* Card 1: Overall Completion */}
      <article className={cardClass}>
        <div className="flex items-start justify-between gap-gutter-sm">
          <div>
            <h2 className="text-title-md text-light-on-surface dark:text-dark-on-surface">
              Overall Completion
            </h2>
            <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Subtopics finished across active tasks
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-success-container px-2.5 py-0.5 text-label-sm text-on-success-container">
            Live
          </span>
        </div>

        <div className="flex items-center gap-gutter-xl">
          <div className="relative h-24 w-24 shrink-0">
            <svg
              viewBox="0 0 100 100"
              className="h-24 w-24 -rotate-90"
              aria-hidden="true"
            >
              <circle
                cx="50"
                cy="50"
                r="40"
                strokeWidth="10"
                fill="none"
                className="stroke-light-surface-container dark:stroke-dark-surface-container-high"
              />
              <circle
                cx="50"
                cy="50"
                r="40"
                strokeWidth="10"
                fill="none"
                strokeDasharray="251.2"
                strokeLinecap="round"
                style={{ strokeDashoffset: dashOffset }}
                className="stroke-light-primary dark:stroke-dark-primary transition-chart-ring"
              />
            </svg>
            <div className="absolute inset-0 flex items-center justify-center font-headline text-title-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {overallPct}%
            </div>
          </div>

          <dl className="min-w-0 flex-1 space-y-gutter-sm">
            <div className="flex items-center justify-between gap-gutter-sm">
              <dt className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Subtopics done
              </dt>
              <dd className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {doneSubtopics} / {totalSubtopics}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-gutter-sm">
              <dt className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Tasks completed
              </dt>
              <dd className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {completedTasks} / {activeTasks}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-gutter-sm">
              <dt className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Staged for focus
              </dt>
              <dd className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {stagedCount}
              </dd>
            </div>
          </dl>
        </div>
      </article>

      {/* Card 2: Completion by Track */}
      <article className={cardClass}>
        <div>
          <h2 className="text-title-md text-light-on-surface dark:text-dark-on-surface">
            Completion by Track
          </h2>
          <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Progress across projects, skills, and topics
          </p>
        </div>

        <div className="space-y-gutter-md">
          {TRACK_ROWS.map((row) => {
            const stats = trackStats[row.category];
            const pct =
              stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;

            return (
              <div key={row.category} className="space-y-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-label-sm ${row.badgeClass}`}
                  >
                    {row.label}
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {stats.done}/{stats.total} · {pct}%
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-light-surface-container-low dark:bg-dark-surface-container">
                  <div
                    className={`h-full rounded-full transition-chart-bar ${row.barClass}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </article>

      {/* Card 3: Weekly Completion */}
      <article className={cardClass}>
        <div className="flex items-start justify-between gap-gutter-sm">
          <div>
            <h2 className="text-title-md text-light-on-surface dark:text-dark-on-surface">
              Weekly Completion
            </h2>
            <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Subtopics completed per day
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-light-primary-container dark:bg-dark-primary-container px-2.5 py-0.5 font-mono text-mono-sm tabular-nums text-light-on-primary-container dark:text-dark-on-primary-container">
            {weeklyTotal} this wk
          </span>
        </div>

        <div
          role="img"
          aria-label={`Weekly subtopic completion bar chart (${weeklyAriaSummary})`}
          className="grid grid-cols-7 items-end gap-gutter-sm h-28 pt-gutter-sm"
        >
          {weeklyCompletions.map((day) => {
            const heightPct =
              day.count > 0
                ? Math.max(14, Math.round((day.count / maxDailyCount) * 100))
                : 0;
            const labelToneClass = day.isToday
              ? "text-light-primary dark:text-dark-primary font-semibold"
              : "text-light-on-surface-variant dark:text-dark-on-surface-variant";

            return (
              <div
                key={day.label}
                className="flex h-full flex-col items-center justify-end gap-1"
              >
                <span
                  className={`font-mono text-mono-sm tabular-nums leading-none ${labelToneClass}`}
                >
                  {day.count}
                </span>
                <div className="flex w-full flex-1 items-end justify-center">
                  {day.count > 0 ? (
                    <div
                      className={`w-full max-w-[28px] rounded-t-sm transition-chart-bar ${
                        day.isToday
                          ? "bg-light-primary dark:bg-dark-primary"
                          : "bg-light-primary-container dark:bg-dark-primary-container"
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  ) : (
                    <div className="h-[2px] w-full max-w-[28px] rounded-full bg-light-outline-variant/40 dark:bg-dark-outline-variant/40" />
                  )}
                </div>
                <span className={`text-label-sm leading-none ${labelToneClass}`}>
                  {day.label}
                </span>
              </div>
            );
          })}
        </div>
      </article>
    </section>
  );
}
