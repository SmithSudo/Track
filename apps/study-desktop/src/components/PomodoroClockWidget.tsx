import { useEffect, useRef, useState } from "react";
import {
  clampPomodoroMinutes,
  MAX_POMODORO_MINUTES,
  MIN_POMODORO_MINUTES,
} from "../preferences";
import type { ActiveSessionDto } from "../types";
import { MaterialSymbol } from "./MaterialSymbol";

interface PomodoroClockWidgetProps {
  activeSession: ActiveSessionDto | null;
  pomodoroMinutes: number;
  selectedItemId: number | null;
  fallbackItemId: number | null;
  onStartTimer: (itemId: number, subtopicId: number | null) => Promise<void>;
  onPauseTimer: (sessionId: number, notes: string | null) => Promise<void>;
  onDiscardTimer: (sessionId: number) => Promise<void>;
  onChangePomodoroMinutes?: (minutes: number) => void;
  onResetLocal?: () => void;
  onPomodoroComplete?: () => void;
  onNoItemToStart: () => void;
}

interface SessionTarget {
  itemId: number;
  subtopicId: number | null;
}

function formatLocalClock12h(date: Date): string {
  const hours24 = date.getHours();
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  const hh = String(hours12).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss} ${period}`;
}

function computeElapsedSecs(startedAtIso: string, nowMs: number): number {
  const startedMs = Date.parse(startedAtIso);
  if (Number.isNaN(startedMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((nowMs - startedMs) / 1000));
}

export function PomodoroClockWidget({
  activeSession,
  pomodoroMinutes,
  selectedItemId,
  fallbackItemId,
  onStartTimer,
  onPauseTimer,
  onDiscardTimer,
  onChangePomodoroMinutes,
  onResetLocal,
  onPomodoroComplete,
  onNoItemToStart,
}: PomodoroClockWidgetProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [pausedSeconds, setPausedSeconds] = useState<number>(0);
  const [sessionBaseOffsetSecs, setSessionBaseOffsetSecs] = useState<number>(0);
  const [lastTarget, setLastTarget] = useState<SessionTarget | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [editingDuration, setEditingDuration] = useState<boolean>(false);
  const [customMinutesText, setCustomMinutesText] = useState<string>(() =>
    String(pomodoroMinutes),
  );
  const durationInputRef = useRef<HTMLInputElement | null>(null);
  const prevActiveIdRef = useRef<number | null>(activeSession?.id ?? null);
  const completedSessionIdRef = useRef<number | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const prevId = prevActiveIdRef.current;
    const nextId = activeSession?.id ?? null;

    if (activeSession) {
      setLastTarget({
        itemId: activeSession.item_id,
        subtopicId: activeSession.subtopic_id,
      });
      // Reset carried Pomodoro offset if a new session was started for a different target
      if (
        prevId === null &&
        lastTarget &&
        (lastTarget.itemId !== activeSession.item_id ||
          lastTarget.subtopicId !== activeSession.subtopic_id)
      ) {
        setSessionBaseOffsetSecs(0);
        setPausedSeconds(0);
      }
    }

    prevActiveIdRef.current = nextId;
  }, [activeSession, lastTarget]);

  const isRunning = activeSession !== null;
  const totalPomodoroSecs = Math.max(60, pomodoroMinutes * 60);

  const currentElapsedSecs = activeSession
    ? sessionBaseOffsetSecs + computeElapsedSecs(activeSession.started_at, nowMs)
    : pausedSeconds;

  const progressPercent = Math.min(
    100,
    Math.max(0, (currentElapsedSecs / totalPomodoroSecs) * 100),
  );

  useEffect(() => {
    if (!editingDuration) {
      setCustomMinutesText(String(pomodoroMinutes));
    }
  }, [editingDuration, pomodoroMinutes]);

  useEffect(() => {
    if (editingDuration) {
      durationInputRef.current?.focus();
      durationInputRef.current?.select();
    }
  }, [editingDuration]);

  useEffect(() => {
    if (activeSession && currentElapsedSecs < totalPomodoroSecs) {
      if (completedSessionIdRef.current === activeSession.id) {
        completedSessionIdRef.current = null;
      }
      return;
    }
    if (
      activeSession &&
      currentElapsedSecs >= totalPomodoroSecs &&
      completedSessionIdRef.current !== activeSession.id
    ) {
      completedSessionIdRef.current = activeSession.id;
      onPomodoroComplete?.();
    }
  }, [activeSession, currentElapsedSecs, onPomodoroComplete, totalPomodoroSecs]);

  const handleTogglePlayPause = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (activeSession) {
        const snapshotSecs =
          sessionBaseOffsetSecs +
          computeElapsedSecs(activeSession.started_at, Date.now());
        setPausedSeconds(snapshotSecs);
        setSessionBaseOffsetSecs(snapshotSecs);
        await onPauseTimer(activeSession.id, null);
      } else {
        const targetItemId =
          lastTarget?.itemId ?? selectedItemId ?? fallbackItemId;
        if (targetItemId === null) {
          onNoItemToStart();
          return;
        }
        const targetSubtopicId =
          lastTarget?.itemId === targetItemId ? lastTarget.subtopicId : null;
        if (lastTarget?.itemId !== targetItemId) {
          setSessionBaseOffsetSecs(0);
          setPausedSeconds(0);
        } else {
          setSessionBaseOffsetSecs(pausedSeconds);
        }
        await onStartTimer(targetItemId, targetSubtopicId);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setPausedSeconds(0);
      setSessionBaseOffsetSecs(0);
      if (activeSession) {
        await onDiscardTimer(activeSession.id);
      } else {
        setLastTarget(null);
        onResetLocal?.();
      }
    } finally {
      setBusy(false);
    }
  };

  const commitInlineDuration = () => {
    setEditingDuration(false);
    if (!onChangePomodoroMinutes) return;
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
    onChangePomodoroMinutes(clamped);
    setCustomMinutesText(String(clamped));
  };

  const clockLabel = formatLocalClock12h(new Date(nowMs));

  return (
    <div
      aria-label="Live clock and Pomodoro timer"
      className="h-8 px-2.5 relative overflow-hidden inline-flex items-center gap-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low whitespace-nowrap transition-state-change"
    >
      <div
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 pointer-events-none transition-pomodoro-bar ${
          isRunning
            ? "bg-success-container dark:bg-success/35"
            : "bg-light-primary-container/70 dark:bg-dark-primary-container/50"
        }`}
        style={{ width: `${progressPercent}%` }}
      />

      <div className="relative z-10 inline-flex items-center gap-1.5">
        <MaterialSymbol
          name="schedule"
          className="text-[15px] text-light-primary dark:text-dark-primary"
        />
        <span className="font-mono text-xs tabular-nums text-light-on-surface dark:text-dark-on-surface">
          {clockLabel}
        </span>
      </div>

      <span
        aria-hidden="true"
        className="relative z-10 h-3.5 w-px bg-light-outline-variant dark:bg-dark-outline-variant"
      />

      <div className="relative z-10 inline-flex items-center gap-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void handleTogglePlayPause();
          }}
          aria-label={isRunning ? "Pause Pomodoro timer" : "Start Pomodoro timer"}
          title={
            isRunning
              ? `Pause timer (${pomodoroMinutes}m Pomodoro)`
              : `Start ${pomodoroMinutes}m Pomodoro timer`
          }
          className="inline-flex h-5 w-5 items-center justify-center rounded-sm text-light-on-surface transition-state-change hover:bg-light-surface-container-high disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
        >
          <MaterialSymbol
            name={isRunning ? "pause" : "play_arrow"}
            className="text-[16px]"
          />
        </button>

        <button
          type="button"
          disabled={busy || (!isRunning && pausedSeconds === 0)}
          onClick={() => {
            void handleReset();
          }}
          aria-label="Reset Pomodoro timer"
          title="Reset Pomodoro timer"
          className="inline-flex h-5 w-5 items-center justify-center rounded-sm text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high hover:text-light-on-surface disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface dark:focus-visible:ring-dark-primary"
        >
          <MaterialSymbol name="replay" className="text-[15px]" />
        </button>

        {onChangePomodoroMinutes ? (
          editingDuration ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitInlineDuration();
              }}
              className="inline-flex items-center gap-0.5"
            >
              <label htmlFor="navbar-custom-timer" className="sr-only">
                Timer session minutes
              </label>
              <input
                ref={durationInputRef}
                id="navbar-custom-timer"
                type="number"
                min={MIN_POMODORO_MINUTES}
                max={MAX_POMODORO_MINUTES}
                step={1}
                value={customMinutesText}
                onChange={(e) => setCustomMinutesText(e.target.value)}
                onBlur={commitInlineDuration}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setCustomMinutesText(String(pomodoroMinutes));
                    setEditingDuration(false);
                  }
                }}
                className="h-5 w-11 rounded-sm border border-light-primary bg-light-surface-container-lowest px-1 text-right font-mono text-[11px] tabular-nums text-light-on-surface focus:outline-none dark:border-dark-primary dark:bg-dark-surface-container dark:text-dark-on-surface"
              />
              <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                m
              </span>
            </form>
          ) : (
            <button
              type="button"
              aria-label={`Customize timer session (${pomodoroMinutes} minutes)`}
              title="Click to customize timer session"
              onClick={() => {
                setCustomMinutesText(String(pomodoroMinutes));
                setEditingDuration(true);
              }}
              className="inline-flex h-5 items-center rounded-sm px-1 font-mono text-[11px] tabular-nums text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface dark:focus-visible:ring-dark-primary"
            >
              {pomodoroMinutes}m
            </button>
          )
        ) : null}
      </div>
    </div>
  );
}
