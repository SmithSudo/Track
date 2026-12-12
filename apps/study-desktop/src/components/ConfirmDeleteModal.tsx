import { useEffect, useRef, useState } from "react";
import type { StudyItemSummary } from "../types";
import { MaterialSymbol } from "./MaterialSymbol";

interface ConfirmDeleteModalProps {
  item: StudyItemSummary | null;
  onCancel: () => void;
  onConfirm: (itemId: number) => Promise<void>;
}

export function ConfirmDeleteModal({
  item,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [deleting, setDeleting] = useState(false);

  const open = item !== null;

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
        onCancel();
      }
    };

    dialog.addEventListener("click", onClick);
    return () => dialog.removeEventListener("click", onClick);
  }, [onCancel]);

  const handleConfirm = async () => {
    if (!item || deleting) return;
    setDeleting(true);
    try {
      await onConfirm(item.id);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="confirm-delete-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!deleting) {
          onCancel();
        }
      }}
      onClose={() => {
        if (!deleting) {
          onCancel();
        }
      }}
      className="m-auto w-full max-w-md rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-0 text-light-on-surface dark:text-dark-on-surface shadow-xl transition-surface-enter backdrop:bg-light-on-surface/25 dark:backdrop:bg-black/55"
    >
      <div className="flex flex-col">
        <div className="flex items-start gap-gutter-md px-gutter-xl py-gutter-lg">
          <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
            <MaterialSymbol name="warning" className="text-[20px]" />
          </div>
          <div className="min-w-0 flex-1">
            <h2
              id="confirm-delete-title"
              className="font-headline text-title-lg text-light-on-surface dark:text-dark-on-surface"
            >
              Delete study item?
            </h2>
            <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Are you sure you want to permanently delete{" "}
              <span className="font-semibold text-light-on-surface dark:text-dark-on-surface">
                {item ? `"${item.title}"` : "this item"}
              </span>
              ? This will remove the task and its subtopics. Any recorded study
              sessions will remain preserved in Study History.
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-gutter-xl py-gutter-md">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="rounded border border-light-outline-variant bg-light-surface-container-lowest px-4 py-1.5 text-label-md text-light-on-surface transition-state-change hover:bg-light-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => {
              void handleConfirm();
            }}
            className="inline-flex items-center gap-1 rounded bg-light-error dark:bg-dark-error px-4 py-1.5 text-label-md text-light-on-error dark:text-dark-on-error transition-state-change hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error"
          >
            <MaterialSymbol name="delete" className="text-[16px]" />
            <span>Delete</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
