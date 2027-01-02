import { useEffect } from 'react';
import { router } from 'expo-router';
import { api, ApiError, apiSessionRevision, errorCode } from './api';
import type { AccountMode } from './model';
import { normalizePushUrl } from './push-route';

const HOME_BY_MODE = { personal: '/', captain: '/driver', shop: '/merchant' } as const;
export const NOTICE_REF_RE = /^[A-Za-z0-9_-]{24}$/;

export function parseNoticeRef(raw: string | undefined): { valid: string | null; invalid: boolean } {
  if (typeof raw !== 'string' || raw.length === 0) return { valid: null, invalid: false };
  return NOTICE_REF_RE.test(raw) ? { valid: raw, invalid: false } : { valid: null, invalid: true };
}

export type NoticeRouteInput = {
  noticeRef: string | undefined;
  validNotice: string | null;
  mode: AccountMode | undefined;
  done: AccountMode | null;
  setDone: (next: AccountMode | null) => void;
  setTargetNotice: (next: { ref: string; mode: AccountMode } | null) => void;
  setPageError: (next: string) => void;
  refreshOnce: (onlyWhileFocused?: boolean) => void;
  unavailableText: string;
};

type NoticeFetchContext = {
  validNotice: string;
  mode: AccountMode;
  done: AccountMode | null;
  isCurrent: () => boolean;
  setDone: (next: AccountMode | null) => void;
  setTargetNotice: (next: { ref: string; mode: AccountMode } | null) => void;
  setPageError: (next: string) => void;
  refreshOnce: (onlyWhileFocused?: boolean) => void;
  unavailableText: string;
};

function clearUnavailableNotice(
  ctx: Pick<NoticeFetchContext, 'setTargetNotice' | 'setPageError' | 'refreshOnce' | 'unavailableText'>,
) {
  ctx.setTargetNotice(null);
  ctx.setPageError(ctx.unavailableText);
  router.setParams({ notice: undefined });
  ctx.refreshOnce();
}

function resolveNoticeTarget(target: { mode: AccountMode; path: string | null }, ctx: NoticeFetchContext) {
  if (!ctx.isCurrent()) return;
  const safePath = target.mode === ctx.mode ? normalizePushUrl(target.path) : null;
  if (safePath) { router.replace(safePath as never); return; }
  ctx.setTargetNotice({ ref: ctx.validNotice, mode: target.mode });
  ctx.refreshOnce();
}

function handleNoticeFailure(cause: unknown, ctx: NoticeFetchContext) {
  if (!ctx.isCurrent() || errorCode(cause) === 'session_changed') return;
  if (cause instanceof ApiError && cause.status === 404) {
    ctx.setDone(null);
    clearUnavailableNotice(ctx);
    return;
  }
  if (ctx.done === ctx.mode) router.replace(HOME_BY_MODE[ctx.mode]);
  else clearUnavailableNotice(ctx);
}

/** Resolve `?notice=` deep links safely against the active session revision and profile mode. */
export function useProfileNoticeRoute({
  noticeRef, validNotice, mode, done, setDone, setTargetNotice, setPageError, refreshOnce, unavailableText,
}: NoticeRouteInput) {
  const { invalid: invalidNotice } = parseNoticeRef(noticeRef);
  useEffect(() => {
    if (!done) return;
    if (mode !== done) return;
    if (validNotice) return;
    router.replace(HOME_BY_MODE[done]);
  }, [done, mode, validNotice]);

  useEffect(() => {
    if (!invalidNotice) return;
    setDone(null);
    setTargetNotice(null);
    setPageError(unavailableText);
    router.setParams({ notice: undefined });
  }, [invalidNotice, setDone, setTargetNotice, setPageError, unavailableText]);

  useEffect(() => {
    if (!mode || !validNotice) return;
    let current = true;
    const revision = apiSessionRevision();
    const ctx: NoticeFetchContext = {
      validNotice, mode, done, setDone, setTargetNotice, setPageError, refreshOnce, unavailableText,
      isCurrent: () => current && revision === apiSessionRevision(),
    };
    void api<{ mode: AccountMode; path: string | null }>(`/session/notifications?ref=${validNotice}`).then(
      target => resolveNoticeTarget(target, ctx),
      cause => handleNoticeFailure(cause, ctx),
    );
    return () => { current = false; };
  }, [done, setDone, mode, validNotice, setTargetNotice, setPageError, refreshOnce, unavailableText]);
}
