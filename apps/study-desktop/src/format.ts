import type { ItemCategory } from "./types";

export function formatClockSeconds(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatHoursMinutes(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  return `${hours}h ${mins}m`;
}

export function formatLocalDateTime(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) {
    return isoUtc;
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function categoryLabel(category: ItemCategory): string {
  switch (category) {
    case "project":
      return "Project";
    case "skill":
      return "Skill";
    case "topic":
      return "Topic";
  }
}

export function categoryBadgeClass(category: ItemCategory): string {
  switch (category) {
    case "project":
      return "bg-track-project text-on-track-project";
    case "skill":
      return "bg-track-skill text-on-track-skill";
    case "topic":
      return "bg-track-topic text-on-track-topic";
  }
}

export function priorityBadge(priority: number): {
  label: string;
  className: string;
} {
  switch (priority) {
    case 4:
      return {
        label: "P4 Urgent",
        className:
          "bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container",
      };
    case 3:
      return {
        label: "P3 High",
        className: "bg-priority-high text-on-priority-high",
      };
    case 2:
      return {
        label: "P2 Mid",
        className: "bg-priority-mid text-on-priority-mid",
      };
    default:
      return {
        label: "P1 Low",
        className: "bg-priority-low text-on-priority-low",
      };
  }
}
