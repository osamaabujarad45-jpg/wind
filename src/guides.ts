// First-time guides: one quiet, dismissible line the first time a person meets a moment that is easy to miss (dragging the map
// under the pin, the captain's first time online, adding the web app to an iPhone Home Screen). Each is shown once per device;
// the seen flags live together under one storage key. Nothing here blocks a screen: an unreadable or failed store reads as
// "not seen" and a failed write is dropped, so the worst case is one more look at a one-line hint.
import { useCallback, useEffect, useState } from 'react';
import { inProcess } from './serial-lock';
import { storage } from './storage';

export const GUIDES_KEY = 'wind.guides.v1';
export const guideIds = ['pin_drag', 'captain_online', 'ios_a2hs'] as const;
export type GuideId = typeof guideIds[number];
/** When each guide was first shown, in epoch milliseconds. */
export type GuideFlags = Partial<Record<GuideId, number>>;

/** Only known ids with a positive time survive: corrupt JSON, another shape or a stray key reads as nothing seen. */
export function parseGuides(raw: string | null | undefined): GuideFlags {
  if (!raw) return {};
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return {}; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const flags: GuideFlags = {};
  for (const id of guideIds) {
    const at = (value as Record<string, unknown>)[id];
    if (typeof at === 'number' && Number.isFinite(at) && at > 0) flags[id] = at;
  }
  return flags;
}

// Marked in this process before the write lands, so a screen that remounts at once does not show the same guide again.
const seenHere = new Set<GuideId>();

export async function readGuides(): Promise<GuideFlags> {
  return parseGuides(await storage.get(GUIDES_KEY).catch(() => null));
}

export async function hasSeenGuide(id: GuideId): Promise<boolean> {
  if (seenHere.has(id)) return true;
  return (await readGuides())[id] !== undefined;
}

/** Read, add and write under one in-process lock, so two guides marked together keep both flags. */
export function markGuideSeen(id: GuideId, now = Date.now()): Promise<void> {
  seenHere.add(id);
  return inProcess(GUIDES_KEY, async () => {
    const flags = await readGuides();
    if (flags[id] !== undefined) return;
    await storage.set(GUIDES_KEY, JSON.stringify({ ...flags, [id]: now })).catch(() => {});
  });
}

/** Every guide shows again (tests, and a support reset). */
export function resetGuides(): Promise<void> {
  seenHere.clear();
  return inProcess(GUIDES_KEY, async () => { await storage.set(GUIDES_KEY, null).catch(() => {}); });
}

/**
 * Mount it only where the moment happens: `show` turns true once, the first time this device reaches it, and the guide is
 * marked seen at that point, so leaving without dismissing it still counts. `dismiss` hides it for this mount.
 */
export function useGuide(id: GuideId): { show: boolean; dismiss: () => void } {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let live = true;
    void hasSeenGuide(id).then(seen => {
      if (!live || seen) return;
      setShow(true);
      void markGuideSeen(id);
    });
    return () => { live = false; };
  }, [id]);
  const dismiss = useCallback(() => setShow(false), []);
  return { show, dismiss };
}
