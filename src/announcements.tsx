import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';
import { apiSessionRevision, subscribeApiSessionRevision } from './api-client';
import { maxScale } from './text-scale';
import { aloud } from './model';

type Notice = { text: string; revision: number; once?: string };

const listeners = new Set<() => void>();
const queue: Notice[] = [];
const delivered = new Set<string>();
let current: Notice | undefined;
let speaking: Notice | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let snapshot = '';

function update(text: string) {
  snapshot = text;
  for (const listener of listeners) listener();
}

function markDelivered(once: string | undefined) {
  if (!once) return;
  delivered.add(once);
  if (delivered.size > 128) delivered.delete(delivered.values().next().value!);
}

function readNext() {
  if (timer || !listeners.size) return;
  const next = queue.shift();
  if (!next) return;
  current = next;
  update('');
  // Give the browser two distinct updates, even when successive messages use identical words.
  timer = setTimeout(() => {
    if (Platform.OS === 'ios' && next.revision === apiSessionRevision()) {
      markDelivered(next.once);
      // Only this notice crosses the native bridge. Later notices are still cancellable on account changes.
      speaking = next;
      AccessibilityInfo.announceForAccessibilityWithOptions(aloud(next.text), { queue: false });
      // VoiceOver can be off or the system can omit a completion event.
      timer = setTimeout(finishSpeech, Math.max(3000, next.text.length * 120));
      return;
    }
    if (next.revision === apiSessionRevision()) {
      markDelivered(next.once);
      // Distinguish the live region from the visible copy for text lookups and still read the same words.
      update(next.text.endsWith('.') ? next.text.slice(0, -1) : `${next.text}.`);
    }
    current = undefined;
    timer = setTimeout(() => { timer = undefined; update(''); readNext(); }, 750);
  }, 100);
}

function finishSpeech() {
  clearTimeout(timer);
  timer = current = speaking = undefined;
  readNext();
}

export function announce(raw: string, { revision = apiSessionRevision(), once }: { revision?: number; once?: string } = {}) {
  // Cleaned once, here: the iOS completion event echoes the spoken string back, the web live region shows it, and a notice
  // that is only marks or spaces says nothing.
  const text = aloud(raw);
  if (!text || revision !== apiSessionRevision() || once && delivered.has(once)) return;
  if (Platform.OS !== 'web' && Platform.OS !== 'ios') {
    markDelivered(once);
    AccessibilityInfo.announceForAccessibility(aloud(text));
    return;
  }
  if (once && (current?.revision === revision && current.once === once || queue.some(n => n.revision === revision && n.once === once))) return;
  queue.push({ text, revision, once });
  readNext();
}

export function useAnnouncement(text: string) {
  const revision = apiSessionRevision();
  const previous = useRef('');
  useEffect(() => {
    if (previous.current !== text) announce(text, { revision });
    previous.current = text;
  }, [text, revision]);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const speech = Platform.OS === 'ios' ? AccessibilityInfo.addEventListener('announcementFinished', event => {
    if (speaking && speaking.text === event.announcement && speaking.revision === apiSessionRevision()) finishSpeech();
  }) : undefined;
  const unsubscribeSession = subscribeApiSessionRevision(() => {
    clearTimeout(timer);
    timer = current = speaking = undefined;
    queue.length = 0;
    update('');
  });
  readNext();
  return () => { listeners.delete(listener); unsubscribeSession(); speech?.remove(); };
}
const getSnapshot = () => snapshot;
const emptySnapshot = () => '';
const styles = StyleSheet.create({ visuallyHidden: { position: 'absolute', width: 1, height: 1, overflow: 'hidden' } });

export function AnnouncementRegion() {
  const text = useSyncExternalStore(subscribe, getSnapshot, emptySnapshot);
  return Platform.OS === 'web'
    ? <View accessibilityLiveRegion="polite" aria-atomic style={styles.visuallyHidden}><Text maxFontSizeMultiplier={maxScale}>{text}</Text></View> : null;
}
