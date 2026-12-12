import { THEME_OPTIONS } from "../preferences";
import { useTheme } from "../hooks/useTheme";
import { MaterialSymbol } from "./MaterialSymbol";

interface ThemeControllerProps {
  compact?: boolean;
}

export function ThemeController({ compact = false }: ThemeControllerProps) {
  const { theme, setTheme } = useTheme();

  return (
    <div
      role="radiogroup"
      aria-label="Theme mode"
      className="inline-flex items-center rounded-full border border-light-outline-variant bg-light-surface-container p-gutter-xs dark:border-dark-outline-variant dark:bg-dark-surface-container"
    >
      {THEME_OPTIONS.map((option) => {
        const selected = theme === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.label}
            title={option.label}
            onClick={() => setTheme(option.value)}
            className={`inline-flex items-center gap-gutter-xs rounded-full transition-state-change ${
              compact ? "px-2 py-1 text-label-sm" : "px-2.5 py-1 text-label-md"
            } ${
              selected
                ? "bg-light-primary-container text-light-on-primary-container shadow-xs dark:bg-dark-primary-container dark:text-dark-on-primary-container"
                : "text-light-on-surface-variant hover:bg-light-surface-container-high hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
            }`}
          >
            <MaterialSymbol
              name={option.icon}
              filled={selected}
              className="text-[15px]"
            />
            {!compact ? <span>{option.label}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
