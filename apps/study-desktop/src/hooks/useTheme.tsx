import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { emit, listen } from "@tauri-apps/api/event";
import {
  applyThemeToDocument,
  clampPomodoroMinutes,
  EVENT_THEME_CHANGED,
  isTableDensity,
  isThemeMode,
  loadPreferences,
  PREFERENCES_STORAGE_KEY,
  savePreferences,
  THEME_SURFACE_CLASS,
  type TableDensity,
  type ThemeMode,
  type UiPreferences,
} from "../preferences";

interface ThemeContextValue {
  theme: ThemeMode;
  pomodoroMinutes: number;
  showAnalytics: boolean;
  autoArchiveCompleted: boolean;
  density: TableDensity;
  setTheme: (theme: ThemeMode) => void;
  toggleDarkMode: () => void;
  setPomodoroMinutes: (minutes: number) => void;
  setShowAnalytics: (show: boolean) => void;
  setAutoArchiveCompleted: (autoArchive: boolean) => void;
  setDensity: (density: TableDensity) => void;
  rootSurfaceClass: string;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<UiPreferences>(() => {
    const initial = loadPreferences();
    applyThemeToDocument(initial.theme);
    return initial;
  });

  useLayoutEffect(() => {
    applyThemeToDocument(prefs.theme);
  }, [prefs.theme]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== PREFERENCES_STORAGE_KEY) {
        return;
      }
      const next = loadPreferences();
      setPrefs(next);
    };

    window.addEventListener("storage", onStorage);

    let unlisten: (() => void) | undefined;
    let active = true;
    void listen<{
      theme?: ThemeMode;
      pomodoroMinutes?: number;
      showAnalytics?: boolean;
      autoArchiveCompleted?: boolean;
      density?: TableDensity;
    }>(
      EVENT_THEME_CHANGED,
      (event) => {
        if (!active) return;
        setPrefs((prev) => {
          const nextTheme = isThemeMode(event.payload?.theme)
            ? event.payload.theme
            : prev.theme;
          const nextPomodoro =
            typeof event.payload?.pomodoroMinutes === "number"
              ? clampPomodoroMinutes(event.payload.pomodoroMinutes)
              : prev.pomodoroMinutes;
          const nextShowAnalytics =
            typeof event.payload?.showAnalytics === "boolean"
              ? event.payload.showAnalytics
              : prev.showAnalytics;
          const nextAutoArchive =
            typeof event.payload?.autoArchiveCompleted === "boolean"
              ? event.payload.autoArchiveCompleted
              : prev.autoArchiveCompleted;
          const nextDensity = isTableDensity(event.payload?.density)
            ? event.payload.density
            : prev.density;
          const nextLastLight =
            nextTheme === "light" || nextTheme === "soft"
              ? nextTheme
              : prev.lastLightTheme;
          return {
            theme: nextTheme,
            lastLightTheme: nextLastLight,
            pomodoroMinutes: nextPomodoro,
            showAnalytics: nextShowAnalytics,
            autoArchiveCompleted: nextAutoArchive,
            density: nextDensity,
          };
        });
      },
    )
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {
        // Ignore when running outside Tauri runtime.
      });

    return () => {
      active = false;
      window.removeEventListener("storage", onStorage);
      unlisten?.();
    };
  }, []);

  const updatePrefs = useCallback(
    (updater: (prev: UiPreferences) => UiPreferences) => {
      setPrefs((prev) => {
        const next = updater(prev);
        savePreferences(next);
        void emit(EVENT_THEME_CHANGED, {
          theme: next.theme,
          pomodoroMinutes: next.pomodoroMinutes,
          showAnalytics: next.showAnalytics,
          autoArchiveCompleted: next.autoArchiveCompleted,
          density: next.density,
        }).catch(() => {
          // Ignore outside Tauri runtime.
        });
        return next;
      });
    },
    [],
  );

  const setTheme = useCallback(
    (nextTheme: ThemeMode) => {
      updatePrefs((prev) => ({
        ...prev,
        theme: nextTheme,
        lastLightTheme:
          nextTheme === "light" || nextTheme === "soft"
            ? nextTheme
            : prev.lastLightTheme,
      }));
    },
    [updatePrefs],
  );

  const toggleDarkMode = useCallback(() => {
    updatePrefs((prev) => {
      const nextTheme: ThemeMode =
        prev.theme === "dark" ? prev.lastLightTheme : "dark";
      return {
        ...prev,
        theme: nextTheme,
      };
    });
  }, [updatePrefs]);

  const setPomodoroMinutes = useCallback(
    (minutes: number) => {
      const clamped = clampPomodoroMinutes(minutes);
      updatePrefs((prev) => ({
        ...prev,
        pomodoroMinutes: clamped,
      }));
    },
    [updatePrefs],
  );

  const setShowAnalytics = useCallback(
    (show: boolean) => {
      updatePrefs((prev) => ({
        ...prev,
        showAnalytics: show,
      }));
    },
    [updatePrefs],
  );

  const setAutoArchiveCompleted = useCallback(
    (autoArchive: boolean) => {
      updatePrefs((prev) => ({
        ...prev,
        autoArchiveCompleted: autoArchive,
      }));
    },
    [updatePrefs],
  );

  const setDensity = useCallback(
    (density: TableDensity) => {
      updatePrefs((prev) => ({
        ...prev,
        density,
      }));
    },
    [updatePrefs],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme: prefs.theme,
      pomodoroMinutes: prefs.pomodoroMinutes,
      showAnalytics: prefs.showAnalytics,
      autoArchiveCompleted: prefs.autoArchiveCompleted,
      density: prefs.density,
      setTheme,
      toggleDarkMode,
      setPomodoroMinutes,
      setShowAnalytics,
      setAutoArchiveCompleted,
      setDensity,
      rootSurfaceClass: THEME_SURFACE_CLASS[prefs.theme],
    }),
    [
      prefs.autoArchiveCompleted,
      prefs.density,
      prefs.pomodoroMinutes,
      prefs.showAnalytics,
      prefs.theme,
      setAutoArchiveCompleted,
      setDensity,
      setPomodoroMinutes,
      setShowAnalytics,
      setTheme,
      toggleDarkMode,
    ],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}
