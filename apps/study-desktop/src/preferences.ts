export type ThemeMode = "light" | "dark";
export type TableDensity = "comfortable" | "compact";

export interface UiPreferences {
  theme: ThemeMode;
  pomodoroMinutes: number;
  showAnalytics: boolean;
  autoArchiveCompleted: boolean;
  density: TableDensity;
}

export interface ThemeOption {
  value: ThemeMode;
  label: string;
  shortLabel: string;
  icon: string;
  rootSurfaceClass: string;
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  {
    value: "light",
    label: "Light",
    shortLabel: "Light",
    icon: "light_mode",
    rootSurfaceClass: "bg-light-surface text-light-on-surface",
  },
  {
    value: "dark",
    label: "Dark",
    shortLabel: "Dark",
    icon: "dark_mode",
    rootSurfaceClass: "bg-dark-surface text-dark-on-surface",
  },
] as const;

export const THEME_SURFACE_CLASS: Record<ThemeMode, string> = {
  light: "bg-light-surface text-light-on-surface",
  dark: "bg-dark-surface text-dark-on-surface",
};

export const PREFERENCES_STORAGE_KEY = "studyflow.preferences";
export const EVENT_THEME_CHANGED = "study:theme_changed";
export const DEFAULT_POMODORO_MINUTES = 30;
export const MIN_POMODORO_MINUTES = 1;
export const MAX_POMODORO_MINUTES = 180;
export const POMODORO_PRESET_MINUTES = [30, 45, 60] as const;

const DEFAULT_PREFERENCES: UiPreferences = {
  theme: "light",
  pomodoroMinutes: DEFAULT_POMODORO_MINUTES,
  showAnalytics: true,
  autoArchiveCompleted: false,
  density: "comfortable",
};

export function isTableDensity(value: unknown): value is TableDensity {
  return value === "comfortable" || value === "compact";
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark";
}

export function clampPomodoroMinutes(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_POMODORO_MINUTES;
  }
  return Math.min(
    MAX_POMODORO_MINUTES,
    Math.max(MIN_POMODORO_MINUTES, Math.round(value)),
  );
}

export function parsePomodoroMinutesInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  const rounded = Math.round(parsed);
  if (rounded < MIN_POMODORO_MINUTES || rounded > MAX_POMODORO_MINUTES) {
    return null;
  }
  return rounded;
}

export function loadPreferences(): UiPreferences {
  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_PREFERENCES;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) {
      const candidate = parsed as Record<string, unknown>;
      const theme = isThemeMode(candidate.theme)
        ? candidate.theme
        : DEFAULT_PREFERENCES.theme;
      const pomodoroMinutes = clampPomodoroMinutes(candidate.pomodoroMinutes);
      const showAnalytics =
        typeof candidate.showAnalytics === "boolean"
          ? candidate.showAnalytics
          : DEFAULT_PREFERENCES.showAnalytics;
      const autoArchiveCompleted =
        typeof candidate.autoArchiveCompleted === "boolean"
          ? candidate.autoArchiveCompleted
          : DEFAULT_PREFERENCES.autoArchiveCompleted;
      const density = isTableDensity(candidate.density)
        ? candidate.density
        : DEFAULT_PREFERENCES.density;
      return {
        theme,
        pomodoroMinutes,
        showAnalytics,
        autoArchiveCompleted,
        density,
      };
    }
  } catch {
    // Ignore malformed or unavailable storage and fall back to default.
  }
  return DEFAULT_PREFERENCES;
}

export function savePreferences(prefs: UiPreferences): void {
  try {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or restricted context errors.
  }
}

export function applyThemeToDocument(theme: ThemeMode): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  if (theme === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
}
