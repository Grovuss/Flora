import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RobloxError } from '@/utils/roblox';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs one Roblox action per item, one at a time with a short gap so Roblox's
 * rate limit isn't hit, retrying an item a few times if it is. Reports progress
 * and returns the IDs that worked and the ones that didn't.
 */
export async function runBulk(
  ids: number[],
  action: (id: number) => Promise<unknown>,
  onProgress: (done: number) => void,
): Promise<{ ok: number[]; failed: number[] }> {
  const ok: number[] = [];
  const failed: number[] = [];
  for (const id of ids) {
    let success = false;
    for (let attempt = 0; attempt < 3 && !success; attempt++) {
      try {
        await action(id);
        success = true;
      } catch (err) {
        if (err instanceof RobloxError && err.status === 429) await wait(2000 * (attempt + 1));
        else break;
      }
    }
    (success ? ok : failed).push(id);
    onProgress(ok.length + failed.length);
    await wait(250);
  }
  return { ok, failed };
}

/** A small confirm dialog for actions that can't be undone from Flora. */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="dialog-scrim" onMouseDown={onCancel}>
      <div
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="dialog-title">{title}</h2>
        <div className="dialog-body">{body}</div>
        <div className="dialog-actions">
          <button className="button button-quiet" onClick={onCancel}>
            Cancel
          </button>
          <button
            ref={confirmRef}
            className={`button ${danger ? 'button-danger' : 'button-accent'}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Tracks which IDs are picked in a list. */
export function useSelection() {
  const [picked, setPicked] = useState<Set<number>>(new Set());
  return {
    picked,
    has: (id: number) => picked.has(id),
    toggle: (id: number) =>
      setPicked((s) => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    setAll: (ids: number[]) => setPicked(new Set(ids)),
    clear: () => setPicked(new Set()),
  };
}
