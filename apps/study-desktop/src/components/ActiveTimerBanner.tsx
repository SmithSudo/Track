import { useEffect, useState } from "react";
import type { ActiveSessionDto } from "../types";
import {
  categoryBadgeClass,
  categoryLabel,
  formatClockSeconds,
  toLocalDateTimeInputValue,
} from "../format";
import { MaterialSymbol } from "./MaterialSymbol";

const FOUR_HOURS_SECS = 4 * 3600;

interface ActiveTimerBannerProps {
  activeSession: ActiveSessionDto | null;
  compact?: boolean;
  onStop: (sessionId: number, notes: string | null) => Promise<void>;
  onTrim: (
    sessionId: number,
    endedAtIsoUtc: string,
    notes: string | null,
  ) => Promise<void>;
  onDiscard: (sessionId: number) => Promise<void>;
  onError: (message: string) => void;
}

function computeElapsedSecs(startedAtIso: string): number {
  const startedMs = Date.parse(startedAtIso);
  if (Number.isNaN(startedMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
}

export function ActiveTimerBanner({
  activeSession,
  compact = false,
  onStop,
  onTrim,
  onDiscard,
  onError,
}: ActiveTimerBannerProps) {
  const [elapsedSecs, setElapsedSecs] = useState<number>(() =>
    activeSession ? computeElapsedSecs(activeSession.started_at) : 0,
  );
  const [notes, setNotes] = useState<string>("");
  const [dismissedLongForId, setDismissedLongForId] = useState<number | null>(
    null,
  );
  const [showTrimPicker, setShowTrimPicker] = useState<boolean>(false);
  const [trimLocalValue, setTrimLocalValue] = useState<string>(() =>
    toLocalDateTimeInputValue(new Date()),
  );
  const [busy, setBusy] = useState<boolean>(false);

  useEffect(() => {
    if (!activeSession) {
      setElapsedSecs(0);
      setNotes("");
      setShowTrimPicker(false);
      return;
    }

    setElapsedSecs(computeElapsedSecs(activeSession.started_at));
    setShowTrimPicker(false);

    const timer = window.setInterval(() => {
      setElapsedSecs(computeElapsedSecs(activeSession.started_at));
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [activeSession]);

  if (!activeSession) {
    return null;
  }

  const trimmedNotes = notes.trim() ? notes.trim() : null;
  const showSleepRecovery =
    elapsedSecs > FOUR_HOURS_SECS && dismissedLongForId !== activeSession.id;

  const handleStop = async () => {
    setBusy(true);
    try {
      await onStop(activeSession.id, trimmedNotes);
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    setBusy(true);
    try {
      await onDiscard(activeSession.id);
    } finally {
      setBusy(false);
    }
  };

  const handleTrimSubmit = async () => {
    const parsed = new Date(trimLocalValue);
    if (Number.isNaN(parsed.getTime())) {
      onError("Please choose a valid end date and time.");
      return;
    }
    setBusy(true);
    try {
      await onTrim(activeSession.id, parsed.toISOString(), trimmedNotes);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Active Study Timer"
      className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg py-gutter-md shadow-xs transition-surface-enter dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-gutter-sm ${
          compact ? "text-body-sm" : "text-body-md"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-gutter-sm">
          <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-success" />
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-label-sm ${categoryBadgeClass(
              activeSession.item_category,
            )}`}
          >
            {categoryLabel(activeSession.item_category)}
          </span>
          <div className="min-w-0 truncate text-title-md text-light-on-surface dark:text-dark-on-surface">
            {activeSession.item_title}
            {activeSession.subtopic_title ? (
              <span className="ml-1.5 font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant">
                / {activeSession.subtopic_title}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-gutter-sm">
          <span className="inline-flex items-center gap-1 rounded-full bg-success-container px-2.5 py-1 font-mono text-mono-sm tabular-nums text-on-success-container">
            <MaterialSymbol name="schedule" className="text-[15px]" />
            {formatClockSeconds(elapsedSecs)}
          </span>

          {!compact ? (
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Session note..."
              aria-label="Session note"
              className="w-44 rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1 text-body-sm text-light-on-surface placeholder:text-light-outline transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-outline dark:focus:border-dark-primary"
            />
          ) : null}

          <button
            type="button"
            disabled={busy}
            onClick={handleStop}
            className="inline-flex items-center gap-1 rounded-full bg-light-primary px-3 py-1 text-label-md text-light-on-primary transition-state-change hover:opacity-90 disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary"
          >
            <MaterialSymbol name="stop_circle" className="text-[15px]" />
            Pause / Stop
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleDiscard}
            title="Discard active session"
            aria-label="Discard active session"
            className="inline-flex items-center gap-1 rounded-full border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1 text-label-md text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
          >
            <MaterialSymbol name="delete" className="text-[15px]" />
            {!compact ? <span>Discard</span> : null}
          </button>
        </div>
      </div>

      {compact ? (
        <div className="mt-gutter-sm">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional note before stopping..."
            aria-label="Session note"
            className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1 text-body-sm text-light-on-surface placeholder:text-light-outline transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-outline dark:focus:border-dark-primary"
          />
        </div>
      ) : null}

      {showSleepRecovery ? (
        <div className="mt-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm rounded border border-light-tertiary/30 bg-light-tertiary-container px-gutter-md py-gutter-sm text-body-sm text-light-on-tertiary-container dark:border-dark-tertiary/30 dark:bg-dark-tertiary-container dark:text-dark-on-tertiary-container">
          <div className="flex items-center gap-1.5">
            <MaterialSymbol name="warning" className="shrink-0 text-[16px]" />
            <span>
              Timer has been running for over 4 hours. Keep, trim end time, or
              discard?
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => setDismissedLongForId(activeSession.id)}
              className="rounded-full border border-current/25 px-2.5 py-0.5 text-label-sm transition-state-change hover:bg-black/5 dark:hover:bg-white/10"
            >
              Keep
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setTrimLocalValue(toLocalDateTimeInputValue(new Date()));
                setShowTrimPicker((prev) => !prev);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-current/25 px-2.5 py-0.5 text-label-sm transition-state-change hover:bg-black/5 dark:hover:bg-white/10"
            >
              <MaterialSymbol name="content_cut" className="text-[13px]" />
              Trim End Time
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleDiscard}
              className="rounded-full bg-light-error-container px-2.5 py-0.5 text-label-sm text-light-on-error-container transition-state-change hover:opacity-90 dark:bg-dark-error-container dark:text-dark-on-error-container"
            >
              Discard
            </button>
          </div>

          {showTrimPicker ? (
            <div className="flex w-full flex-wrap items-center gap-gutter-sm pt-1">
              <input
                type="datetime-local"
                value={trimLocalValue}
                onChange={(e) => setTrimLocalValue(e.target.value)}
                aria-label="Trim session end time"
                className="rounded border border-light-outline-variant bg-light-surface-container-lowest px-2 py-0.5 font-mono text-mono-sm tabular-nums text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleTrimSubmit}
                className="rounded-full bg-light-tertiary px-3 py-0.5 text-label-sm text-light-on-tertiary transition-state-change hover:opacity-90 disabled:opacity-50 dark:bg-dark-tertiary dark:text-dark-on-tertiary"
              >
                Apply Trim
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
