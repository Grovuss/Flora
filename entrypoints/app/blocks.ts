/**
 * Who you muted and blocked on Social, loaded once and kept in step as you
 * change it, so posts from them disappear right away. The server enforces it
 * too; this is just so the screen agrees without a reload.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { getBlocks, removeBlock, setBlock, type BlockEntry, type BlockKind } from '@/utils/social';

let list: BlockEntry[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

function load(force = false) {
  if (loading && !force) return loading;
  loading = getBlocks().then(
    (items) => {
      list = items;
      emit();
    },
    () => {
      loading = null;
    },
  );
  return loading;
}

/** Your mutes and blocks (null until loaded). Loads them the first time it's used. */
export function useBlocks(signedIn: boolean): BlockEntry[] | null {
  const value = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => list,
  );
  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn]);
  return value;
}

export const blockOf = (blocks: BlockEntry[] | null, userId: number): BlockKind | null =>
  blocks?.find((b) => b.user.id === userId)?.kind ?? null;

/** Mute, block, or (kind null) undo either. */
export async function changeBlock(
  user: { id: number; username: string; displayName: string },
  kind: BlockKind | null,
) {
  if (kind) await setBlock(user.id, kind);
  else await removeBlock(user.id);
  const rest = (list ?? []).filter((b) => b.user.id !== user.id);
  list = kind ? [{ user, kind, at: Date.now() }, ...rest] : rest;
  emit();
}
