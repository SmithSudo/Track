import { useEffect, useRef, useState } from "react";
import type { CreateItemInput, ItemCategory } from "../types";
import { MaterialSymbol } from "./MaterialSymbol";

interface NewItemModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: CreateItemInput) => Promise<void>;
}

export function NewItemModal({ open, onClose, onCreate }: NewItemModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<ItemCategory>("project");
  const [priority, setPriority] = useState<number>(2);
  const [deadline, setDeadline] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [subtopicsText, setSubtopicsText] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback light-dismiss for Safari / WKWebView when `closedby` is unsupported.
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

  const resetForm = () => {
    setTitle("");
    setCategory("project");
    setPriority(2);
    setDeadline("");
    setNotes("");
    setSubtopicsText("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const initial_subtopics = subtopicsText
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

      await onCreate({
        title,
        category,
        priority,
        deadline: deadline.trim() ? deadline.trim() : null,
        notes: notes.trim() ? notes.trim() : null,
        initial_subtopics,
      });
      resetForm();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="new-item-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={onClose}
      className="m-auto w-full max-w-lg rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-0 text-light-on-surface shadow-2xl transition-surface-enter dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
    >
      <form onSubmit={handleSubmit} className="space-y-gutter-lg p-gutter-xl">
        <div className="flex items-center justify-between border-b border-light-outline-variant pb-gutter-md dark:border-dark-outline-variant">
          <h2
            id="new-item-dialog-title"
            className="font-headline text-title-lg"
          >
            New Study Item
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-full p-1.5 text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
          >
            <MaterialSymbol name="close" className="text-[18px]" />
          </button>
        </div>

        <div className="space-y-gutter-md text-body-md">
          <div>
            <label
              htmlFor="new-item-title"
              className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              Title
            </label>
            <input
              id="new-item-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Build Raft consensus lab"
              className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-3 py-2 text-body-md text-light-on-surface placeholder:text-light-outline transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:placeholder:text-dark-outline dark:focus:border-dark-primary"
            />
          </div>

          <div className="grid grid-cols-3 gap-gutter-md">
            <div>
              <label
                htmlFor="new-item-category"
                className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                Track
              </label>
              <select
                id="new-item-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ItemCategory)}
                className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-2 text-body-sm text-light-on-surface transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus:border-dark-primary"
              >
                <option value="project">Project</option>
                <option value="skill">Skill</option>
                <option value="topic">Topic</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="new-item-priority"
                className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                Priority
              </label>
              <select
                id="new-item-priority"
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
                className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-2 text-body-sm text-light-on-surface transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus:border-dark-primary"
              >
                <option value={4}>4 - Urgent</option>
                <option value={3}>3 - High</option>
                <option value={2}>2 - Mid</option>
                <option value={1}>1 - Low</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="new-item-deadline"
                className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                Deadline
              </label>
              <input
                id="new-item-deadline"
                type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-2.5 py-2 font-mono text-mono-sm tabular-nums text-light-on-surface transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus:border-dark-primary"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="new-item-notes"
              className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              Notes
            </label>
            <textarea
              id="new-item-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional context, resources, or goals..."
              className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-3 py-2 text-body-sm text-light-on-surface placeholder:text-light-outline transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:placeholder:text-dark-outline dark:focus:border-dark-primary"
            />
          </div>

          <div>
            <label
              htmlFor="new-item-subtopics"
              className="mb-1 block text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              Initial Subtopics (one per line)
            </label>
            <textarea
              id="new-item-subtopics"
              rows={3}
              value={subtopicsText}
              onChange={(e) => setSubtopicsText(e.target.value)}
              placeholder={"Leader election\nLog replication\nSnapshot compaction"}
              className="w-full rounded border border-light-outline-variant bg-light-surface-container-low px-3 py-2 text-body-sm text-light-on-surface placeholder:text-light-outline transition-state-change focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:placeholder:text-dark-outline dark:focus:border-dark-primary"
            />
          </div>
        </div>

        <div className="flex justify-end gap-gutter-sm border-t border-light-outline-variant pt-gutter-md dark:border-dark-outline-variant">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-light-outline-variant px-4 py-1.5 text-label-md text-light-on-surface-variant transition-state-change hover:bg-light-surface-container-high dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1 rounded-full bg-light-primary px-4 py-1.5 text-label-md text-light-on-primary transition-state-change hover:opacity-90 disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary"
          >
            <MaterialSymbol name="add" className="text-[16px]" />
            Create Item
          </button>
        </div>
      </form>
    </dialog>
  );
}
