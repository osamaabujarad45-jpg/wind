// Kit-style Palestinian national postcode display (`P3000233 · near ...`) with 44 dp copy button, digit-by-digit
// screen-reader announcement, 350 ms settle debounce, abortable fetch, and a small LRU client cache (like reverse-place.ts).
// Renders nothing while loading, when outside coverage, or when the service is down so layouts never jump.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Share, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from './api';
import { aloud, isolate, ltr, servedCity, type Point } from './model';
import { spokenPostcode } from './postcode';
import { radius, sizes, space } from './theme';
import { themedStyles, useTheme } from './theme-context';
import { haptic, iconSize, Press, Txt, useCopy } from './ui';

export type PostcodeAnswer = { postcode: string | null; landmark: string; metres: number | null };
export type PostcodeTone = 'default' | 'subtle' | 'pill';

export const POSTCODE_CACHE = 64;
const cache = new Map<string, PostcodeAnswer>();

export const postcodeCacheKey = (point: Point, language: string) =>
  `${point.latitude.toFixed(5)},${point.longitude.toFixed(5)},${language}`;

/** Returns the cached postcode answer for this ~1.1 m cell and refreshes LRU order. */
export function cachedPostcode(point: Point | null | undefined, language: string): PostcodeAnswer | undefined {
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return undefined;
  const key = postcodeCacheKey(point, language);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

export function rememberPostcode(point: Point, language: string, answer: PostcodeAnswer) {
  const key = postcodeCacheKey(point, language);
  cache.delete(key);
  cache.set(key, answer);
  while (cache.size > POSTCODE_CACHE) cache.delete(cache.keys().next().value!);
}

export async function fetchPostcode(point: Point, language: string, signal?: AbortSignal): Promise<PostcodeAnswer | null> {
  if (!servedCity(point)) return { postcode: null, landmark: '', metres: null };
  const known = cachedPostcode(point, language);
  if (known) return known;
  try {
    const answer = await api<PostcodeAnswer>(
      `/places/postcode?at=${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}&lang=${language}`,
      undefined,
      'GET',
      signal,
    );
    if (!signal?.aborted && answer && typeof answer === 'object') {
      const normalized: PostcodeAnswer = {
        postcode: typeof answer.postcode === 'string' && answer.postcode ? answer.postcode : null,
        landmark: typeof answer.landmark === 'string' ? answer.landmark : '',
        metres: typeof answer.metres === 'number' && Number.isFinite(answer.metres) ? answer.metres : null,
      };
      rememberPostcode(point, language, normalized);
      return normalized;
    }
    return null;
  } catch {
    return null;
  }
}

/** Test seam: clears the client postcode LRU cache. */
export function clearPostcodeCache() { cache.clear(); }

/** Copies clean text (no bidi marks) to the clipboard on web or opens the system share sheet on native. */
export async function copyPostcodeText(text: string): Promise<boolean> {
  const clean = aloud(text);
  if (!clean) return false;
  if (Platform.OS === 'web') {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    try {
      if (nav?.clipboard?.writeText) {
        await nav.clipboard.writeText(clean);
        return true;
      }
    } catch { /* fall through to execCommand */ }
    if (typeof document !== 'undefined') {
      try {
        const el = document.createElement('textarea');
        el.value = clean;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(el);
        if (ok) return true;
      } catch { /* ignore */ }
    }
    return false;
  }
  try {
    await Share.share({ message: clean });
    return true;
  } catch {
    return false;
  }
}

/** Formats the address string to copy, always including the postcode. */
export function formatCopiedAddress(postcode: string, address?: string): string {
  const cleanAddress = address ? aloud(address) : '';
  return cleanAddress ? `${cleanAddress} (${postcode})` : postcode;
}

export function PostcodeLine({ point, tone = 'default', address, debounceMs = 350, compact = false }: {
  point?: Point | null;
  tone?: PostcodeTone;
  /** Optional stop/place address included alongside the postcode when copied. */
  address?: string;
  debounceMs?: number;
  compact?: boolean;
}) {
  const { palette, shadow } = useTheme();
  const styles = useStyles();
  const { c, language, row, align } = useCopy();
  const eligible = !!point && !!servedCity(point);
  const key = eligible && point ? postcodeCacheKey(point, language) : '';
  const cached = eligible && point ? cachedPostcode(point, language) : undefined;
  const [fetched, setFetched] = useState<{ key: string; answer: PostcodeAnswer | null } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copied = !!key && copiedKey === key;

  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);

  useEffect(() => {
    if (!eligible || !point || cached) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchPostcode(point, language, controller.signal).then(answer => {
        if (!controller.signal.aborted) setFetched({ key, answer });
      });
    }, debounceMs);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [eligible, key, cached, language, debounceMs]); // eslint-disable-line react-hooks/exhaustive-deps

  const answer = cached ?? (fetched?.key === key ? fetched.answer : null);
  if (!eligible || !answer?.postcode) return null;

  const code = answer.postcode;
  const landmark = answer.landmark;
  const line = landmark ? `${ltr(code)} · ${isolate(landmark)}` : ltr(code);
  const spokenText = [c.postcodeLabel, spokenPostcode(code), landmark].filter(Boolean).join(', ');
  const copyPayload = formatCopiedAddress(code, address);
  const copyLabel = `${c.postcodeCopy}: ${spokenPostcode(code)}`;

  const onCopy = () => {
    void copyPostcodeText(copyPayload).then(ok => {
      if (!ok) return;
      haptic.success();
      setCopiedKey(key);
      AccessibilityInfo.announceForAccessibility(aloud(c.postcodeCopied));
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopiedKey(cur => (cur === key ? null : cur)), 2000);
    });
  };

  const textColor = tone === 'subtle' ? palette.secondary : palette.ink;
  const body = <View style={[styles.wrap, tone === 'pill' && [styles.pill, shadow], { flexDirection: row }]}>
    <View accessible accessibilityLabel={aloud(spokenText)} style={styles.textWrap}>
      <Txt variant={compact ? 'micro' : 'caption'} numberOfLines={1} style={[styles.codeText, { textAlign: align, color: textColor }]}>
        {line}
      </Txt>
    </View>
    <View accessibilityLiveRegion="polite" style={styles.liveWrap}>
      {copied && <Txt variant="micro" numberOfLines={1} style={{ color: palette.olive }}>{c.postcodeCopied}</Txt>}
    </View>
    <Press onPress={onCopy} accessibilityLabel={copyLabel} accessibilityState={{ selected: copied }} style={styles.copyBtn}>
      <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={iconSize.sm} color={copied ? palette.olive : palette.secondary} />
    </Press>
  </View>;

  return body;
}

const useStyles = themedStyles(palette => StyleSheet.create({
  wrap: { alignItems: 'center', gap: space[1], minHeight: sizes.touchMin },
  pill: { paddingHorizontal: space[3], borderRadius: radius.pill, backgroundColor: palette.card, borderWidth: 1, borderColor: palette.field },
  textWrap: { flex: 1, minWidth: 0, justifyContent: 'center' },
  codeText: { fontVariant: ['tabular-nums'] },
  liveWrap: { flexShrink: 0, justifyContent: 'center' },
  copyBtn: { minWidth: sizes.touchMin, minHeight: sizes.touchMin, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
}));
