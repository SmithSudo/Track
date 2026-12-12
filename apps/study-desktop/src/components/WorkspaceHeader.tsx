interface WorkspaceHeaderProps {
  filteredCount: number;
  archived: boolean;
}

export function WorkspaceHeader({
  filteredCount,
  archived,
}: WorkspaceHeaderProps) {
  const noun = filteredCount === 1 ? "item" : "items";
  const statusLabel = archived ? "archived" : "active";

  return (
    <section
      aria-label="Workspace summary"
      className="flex flex-wrap items-end justify-between gap-gutter-md"
    >
      <div>
        <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
          Study &amp; Task Workspace
        </h1>
        <p className="mt-1 font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          All study items, tracks, priorities, deadlines, and subtopics
          organized in one centralized table.
        </p>
      </div>

      <span className="rounded-full bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant px-gutter-md py-gutter-xs font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant transition-state-change">
        {filteredCount} {statusLabel} {noun}
      </span>
    </section>
  );
}
