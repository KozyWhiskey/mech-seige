import { useEffect } from 'react';
import { useStore } from '../store';

/**
 * Guarantees the hangar and loadout screens always have a build to show.
 *
 * A fresh pilot comes out of onboarding with no draft loadout: the store only
 * seeds one from a saved preset, and a new career has none. Whichever of the
 * two fitting screens they reach first would otherwise render its empty state
 * — and deep-linking straight to `loadout` showed "No chassis fitted" even
 * though the pilot had chassis unlocked.
 *
 * Seeding the first unlocked chassis costs nothing: `editLoadout(null)` builds
 * an unsaved draft with every hardpoint empty, exactly as if the player had
 * clicked the first chassis row themselves. It stays unsaved until they save.
 */
export function useSeededDraft(): void {
  const draft = useStore((s) => s.draftLoadout);
  const content = useStore((s) => s.content);
  const editLoadout = useStore((s) => s.editLoadout);

  useEffect(() => {
    if (!draft && content) editLoadout(null);
  }, [draft, content, editLoadout]);
}
