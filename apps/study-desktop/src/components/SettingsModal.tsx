import { useEffect, useRef } from "react";
import { useTheme } from "../hooks/useTheme";
import type { TableDensity, ThemeMode } from "../preferences";
import type { BackupFormat } from "../types";
import { MaterialSymbol } from "./MaterialSymbol";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  onExport: (format: BackupFormat) => Promise<void>;
  onOpenHistory: () => void;
}

const THEME_CARDS: Array<{
  value: ThemeMode;
  label: string;
  swatchClass: string;
}> = [
  {
    value: "light",
    label: "Gentle Light",
    swatchClass: "bg-light-surface border border-light-outline-variant",
  },
  {
    value: "soft",
    label: "Soft Cloud",
    swatchClass:
      "bg-light-surface-container-low border border-light-outline-variant",
  },
  {
    value: "dark",
    label: "Calm Dark",
    swatchClass: "bg-dark-surface border border-dark-outline-variant",
  },
];

export function SettingsModal({
  open,
  onClose,
  onDone,
  onExport,
  onOpenHistory,
}: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const {
    theme,
    setTheme,
    pomodoroMinutes,
    setPomodoroMinutes,
    showAnalytics,
    setShowAnalytics,
    autoArchiveCompleted,
    setAutoArchiveCompleted,
    density,
    setDensity,
  } = useTheme();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) {
      return;
    }

    const onClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) {
        onClose();
      }
    };

    dialog.addEventListener("click", onClick);
    return () => dialog.removeEventListener("click", onClick);
  }, [onClose]);

  const timerPresetValue = [25, 45, 60].includes(pomodoroMinutes)
    ? pomodoroMinutes
    : 25;

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="settings-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={onClose}
      className="m-auto w-full max-w-md rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-0 text-light-on-surface dark:text-dark-on-surface shadow-xl transition-surface-enter backdrop:bg-light-on-surface/25 dark:backdrop:bg-black/55"
    >
      <div className="flex flex-col">
        {/* 1. Header */}
        <div className="flex items-start justify-between gap-gutter-md border-b border-light-outline-variant dark:border-dark-outline-variant px-gutter-xl py-gutter-lg">
          <div>
            <h2
              id="settings-dialog-title"
              className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface"
            >
              Settings &amp; Preferences
            </h2>
            <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Customize theme, table density, and focus defaults.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-full p-1.5 text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
          >
            <MaterialSymbol name="close" className="text-[18px]" />
          </button>
        </div>

        {/* 2. Theme & Appearance */}
        <div className="px-gutter-xl py-gutter-lg space-y-gutter-md">
          <div className="space-y-gutter-sm">
            <div className="text-label-md text-light-on-surface dark:text-dark-on-surface">
              Theme &amp; Appearance
            </div>
            <div
              role="radiogroup"
              aria-label="Theme mode"
              className="grid grid-cols-3 gap-gutter-sm"
            >
              {THEME_CARDS.map((card) => {
                const active = theme === card.value;
                return (
                  <button
                    key={card.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setTheme(card.value)}
                    className={`flex flex-col items-start gap-gutter-sm rounded border p-gutter-md text-left transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary ${
                      active
                        ? "border-light-primary dark:border-dark-primary bg-light-primary-container/30 dark:bg-dark-primary-container/30"
                        : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-5 w-5 rounded-full ${card.swatchClass}`}
                    />
                    <span className="text-label-md text-light-on-surface dark:text-dark-on-surface">
                      {card.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-gutter-md">
            <label
              htmlFor="settings-table-density"
              className="text-label-md text-light-on-surface dark:text-dark-on-surface"
            >
              Table row density
            </label>
            <select
              id="settings-table-density"
              value={density}
              onChange={(e) => setDensity(e.target.value as TableDensity)}
              className="rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1.5 text-body-sm text-light-on-surface transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
            >
              <option value="comfortable">Comfortable</option>
              <option value="compact">Compact</option>
            </select>
          </div>
        </div>

        {/* 3. Workspace & Focus */}
        <div className="border-t border-light-outline-variant dark:border-dark-outline-variant px-gutter-xl py-gutter-lg space-y-gutter-md">
          <div className="text-label-md text-light-on-surface dark:text-dark-on-surface">
            Workspace &amp; Focus
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-gutter-md">
            <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
              Show Analytics Overview
            </span>
            <input
              type="checkbox"
              checked={showAnalytics}
              onChange={(e) => setShowAnalytics(e.target.checked)}
              className="h-4 w-4 cursor-pointer"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-gutter-md">
            <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
              Auto-archive completed tasks
            </span>
            <input
              type="checkbox"
              checked={autoArchiveCompleted}
              onChange={(e) => setAutoArchiveCompleted(e.target.checked)}
              className="h-4 w-4 cursor-pointer"
            />
          </label>

          <div className="flex items-center justify-between gap-gutter-md">
            <label
              htmlFor="settings-default-timer"
              className="text-body-sm text-light-on-surface dark:text-dark-on-surface"
            >
              Default timer session
            </label>
            <select
              id="settings-default-timer"
              value={timerPresetValue}
              onChange={(e) => setPomodoroMinutes(Number(e.target.value))}
              className="rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1.5 font-mono text-mono-sm tabular-nums text-light-on-surface transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
            >
              <option value={25}>25 min</option>
              <option value={45}>45 min</option>
              <option value={60}>60 min</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-gutter-sm pt-gutter-xs">
            <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
              Study session history
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenHistory();
              }}
              className="inline-flex items-center gap-1 rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1 text-label-sm text-light-on-surface transition-state-change hover:bg-light-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
            >
              <MaterialSymbol name="history" className="text-[14px]" />
              Open History
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-xs">
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Backup database
            </span>
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => {
                  void onExport("sqlite");
                }}
                className="inline-flex items-center gap-1 rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1 text-label-sm text-light-on-surface transition-state-change hover:bg-light-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
              >
                <MaterialSymbol name="download" className="text-[14px]" />
                SQLite
              </button>
              <button
                type="button"
                onClick={() => {
                  void onExport("json");
                }}
                className="inline-flex items-center gap-1 rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1 text-label-sm text-light-on-surface transition-state-change hover:bg-light-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
              >
                <MaterialSymbol name="download" className="text-[14px]" />
                JSON
              </button>
            </div>
          </div>
        </div>

        {/* 4. Footer */}
        <div className="flex justify-end border-t border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-gutter-xl py-gutter-md transition-state-change">
          <button
            type="button"
            onClick={onDone}
            className="rounded bg-light-primary dark:bg-dark-primary px-4 py-1.5 text-label-md text-light-on-primary dark:text-dark-on-primary transition-state-change hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
          >
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
