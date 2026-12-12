export type ThemeMode = "light" | "soft" | "dark";
export type LightThemeMode = "light" | "soft";
export type TableDensity = "comfortable" | "compact";

export interface UiPreferences {
  theme: ThemeMode;
  lastLightTheme: LightThemeMode;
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
    label: "Gentle Light",
    shortLabel: "Light",
    icon: "light_mode",
    rootSurfaceClass: "bg-light-surface text-light-on-surface",
  },
  {
    value: "soft",
    label: "Soft Cloud",
    shortLabel: "Soft",
    icon: "cloud",
    rootSurfaceClass: "bg-light-surface-container-low text-light-on-surface",
  },
  {
    value: "dark",
    label: "Calm Dark",
    shortLabel: "Dark",
    icon: "dark_mode",
    rootSurfaceClass: "bg-dark-surface text-dark-on-surface",
  },
] as const;

export const THEME_SURFACE_CLASS: Record<ThemeMode, string> = {
  light: "bg-light-surface text-light-on-surface",
  soft: "bg-light-surface-container-low text-light-on-surface",
  dark: "bg-dark-surface text-dark-on-surface",
};

export const PREFERENCES_STORAGE_KEY = "studyflow.preferences";
export const EVENT_THEME_CHANGED = "study:theme_changed";
export const DEFAULT_POMODORO_MINUTES = 25;

const DEFAULT_PREFERENCES: UiPreferences = {
  theme: "light",
  lastLightTheme: "light",
  pomodoroMinutes: DEFAULT_POMODORO_MINUTES,
  showAnalytics: true,
  autoArchiveCompleted: false,
  density: "comfortable",
};

export function isTableDensity(value: unknown): value is TableDensity {
  return value === "comfortable" || value === "compact";
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "soft" || value === "dark";
}

export function isLightThemeMode(value: unknown): value is LightThemeMode {
  return value === "light" || value === "soft";
}

export function clampPomodoroMinutes(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_POMODORO_MINUTES;
  }
  return Math.min(180, Math.max(1, Math.round(value)));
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
      const lastLightTheme = isLightThemeMode(candidate.lastLightTheme)
        ? candidate.lastLightTheme
        : theme === "soft"
          ? "soft"
          : "light";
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
        lastLightTheme,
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
