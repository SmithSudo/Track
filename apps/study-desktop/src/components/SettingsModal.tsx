import { useEffect, useRef, useState } from "react";
import { useTheme } from "../hooks/useTheme";
import {
  clampPomodoroMinutes,
  MAX_POMODORO_MINUTES,
  MIN_POMODORO_MINUTES,
  parsePomodoroMinutesInput,
  POMODORO_PRESET_MINUTES,
  type TableDensity,
  type ThemeMode,
} from "../preferences";
import type { BackupFormat } from "../types";
import { MaterialSymbol } from "./MaterialSymbol";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  onExport: (format: BackupFormat) => Promise<void>;
  onOpenHistory: () => void;
  onToggleAutoArchive?: (enabled: boolean) => Promise<void> | void;
  autoArchiveNotice?: string | null;
}

const THEME_CARDS: Array<{
  value: ThemeMode;
  label: string;
  swatchClass: string;
}> = [
  {
    value: "light",
    label: "Light",
    swatchClass: "bg-light-surface border border-light-outline-variant",
  },
  {
    value: "dark",
    label: "Dark",
    swatchClass:
      "bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant",
  },
];

export function SettingsModal({
  open,
  onClose,
  onDone,
  onExport,
  onOpenHistory,
  onToggleAutoArchive,
  autoArchiveNotice,
}: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const customTimerInputRef = useRef<HTMLInputElement | null>(null);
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

  const isPreset = (POMODORO_PRESET_MINUTES as readonly number[]).includes(
    pomodoroMinutes,
  );
  const [editingCustomTimer, setEditingCustomTimer] = useState<boolean>(false);
  const [customMinutesText, setCustomMinutesText] = useState<string>(() =>
    String(pomodoroMinutes),
  );

  useEffect(() => {
    if (!open) {
      setEditingCustomTimer(false);
    }
    if (document.activeElement !== customTimerInputRef.current) {
      setCustomMinutesText(String(pomodoroMinutes));
    }
  }, [open, pomodoroMinutes]);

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

  const commitCustomTimerInput = () => {
    setEditingCustomTimer(false);
    const trimmed = customMinutesText.trim();
    if (!trimmed) {
      setCustomMinutesText(String(pomodoroMinutes));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setCustomMinutesText(String(pomodoroMinutes));
      return;
    }
    const clamped = clampPomodoroMinutes(parsed);
    setPomodoroMinutes(clamped);
    setCustomMinutesText(String(clamped));
  };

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
              className="grid grid-cols-2 gap-gutter-sm"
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

          <div className="space-y-1">
            <label className="flex cursor-pointer items-center justify-between gap-gutter-md">
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                Auto-archive completed tasks
              </span>
              <input
                type="checkbox"
                checked={autoArchiveCompleted}
                onChange={(e) => {
                  const next = e.target.checked;
                  if (onToggleAutoArchive) {
                    void onToggleAutoArchive(next);
                  } else {
                    setAutoArchiveCompleted(next);
                  }
                }}
                className="h-4 w-4 cursor-pointer"
              />
            </label>
            {autoArchiveNotice ? (
              <p
                role="status"
                aria-live="polite"
                className="text-body-sm text-light-primary dark:text-dark-primary"
              >
                {autoArchiveNotice}
              </p>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-gutter-md">
            <label
              htmlFor="settings-default-timer"
              className="text-body-sm text-light-on-surface dark:text-dark-on-surface"
            >
              Default timer session
            </label>

            {editingCustomTimer ? (
              <div className="inline-flex items-center gap-1 rounded border border-light-primary bg-light-surface-container-low px-2.5 py-1.5 font-mono text-mono-sm tabular-nums text-light-on-surface transition-state-change focus-within:ring-2 focus-within:ring-light-primary dark:border-dark-primary dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus-within:ring-dark-primary">
                <input
                  ref={customTimerInputRef}
                  id="settings-default-timer"
                  type="number"
                  min={MIN_POMODORO_MINUTES}
                  max={MAX_POMODORO_MINUTES}
                  step={1}
                  aria-label="Custom timer session minutes"
                  value={customMinutesText}
                  onChange={(e) => {
                    const nextRaw = e.target.value;
                    setCustomMinutesText(nextRaw);
                    const valid = parsePomodoroMinutesInput(nextRaw);
                    if (valid !== null) {
                      setPomodoroMinutes(valid);
                    }
                  }}
                  onBlur={commitCustomTimerInput}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitCustomTimerInput();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setCustomMinutesText(String(pomodoroMinutes));
                      setEditingCustomTimer(false);
                    }
                  }}
                  className="w-12 bg-transparent text-right font-mono text-mono-sm tabular-nums text-light-on-surface focus:outline-none dark:text-dark-on-surface"
                />
                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  min
                </span>
              </div>
            ) : (
              <select
                id="settings-default-timer"
                value={String(pomodoroMinutes)}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "custom") {
                    setCustomMinutesText(String(pomodoroMinutes));
                    setEditingCustomTimer(true);
                    requestAnimationFrame(() => {
                      customTimerInputRef.current?.focus();
                      customTimerInputRef.current?.select();
                    });
                  } else {
                    const nextMinutes = Number(val);
                    setPomodoroMinutes(nextMinutes);
                    setCustomMinutesText(String(nextMinutes));
                  }
                }}
                className="rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1.5 font-mono text-mono-sm tabular-nums text-light-on-surface transition-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
              >
                {POMODORO_PRESET_MINUTES.map((mins) => (
                  <option key={mins} value={String(mins)}>
                    {mins} min
                  </option>
                ))}
                {!isPreset ? (
                  <option value={String(pomodoroMinutes)}>
                    {pomodoroMinutes} min
                  </option>
                ) : null}
                <option value="custom">Custom</option>
              </select>
            )}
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
