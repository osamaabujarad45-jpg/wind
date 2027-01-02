import { useState } from 'react';
import type { Copy } from './copy';
import { parsePayoutTerms, payoutBlocker, payoutFrequencies, validPayoutMinimum, type PayoutChannel, type PrivatePayout } from './merchant-payout-rules';
import { isolate, minorFromText } from './model';
import { Choices, Field, Txt, useCopy } from './ui';

function payoutDraft(shop?: PrivatePayout) {
  return {
    channel: shop?.payoutChannel ?? '',
    frequency: shop?.payoutFrequency ?? '',
    minimum: shop?.payoutMinAgorot == null ? '' : String(shop.payoutMinAgorot / 100),
    account: shop?.payoutAccountRef ?? '',
    version: shop?.payoutTermsVersion,
  };
}

function payoutIssue(draft: ReturnType<typeof payoutDraft>, c: Copy) {
  if (!draft.channel) return c.merchantPayoutMethod;
  if (draft.channel === 'bank_transfer' && !draft.account.trim()) return c.payoutAccount;
  if (!draft.frequency) return c.payoutFrequency;
  if (!validPayoutMinimum(minorFromText(draft.minimum))) return c.payoutMinimumNeeded;
}

export function usePayoutTerms(shop?: PrivatePayout) {
  const { c } = useCopy();
  const [draft, set] = useState(() => payoutDraft(shop));
  const terms = parsePayoutTerms({ payoutChannel: draft.channel, payoutFrequency: draft.frequency,
    payoutMinAgorot: minorFromText(draft.minimum), payoutAccountRef: draft.account });
  return { draft, set, terms, issue: payoutIssue(draft, c), reset: (next: PrivatePayout) => set(payoutDraft(next)) };
}

export function PayoutFields({ form, busy }: { form: ReturnType<typeof usePayoutTerms>; busy: boolean }) {
  const { c } = useCopy();
  const { draft, set } = form;
  return <>
    <Txt variant="label">{c.merchantPayoutMethod}</Txt>
    <Choices label={c.merchantPayoutMethod} value={draft.channel} disabled={busy}
      items={[{ key: 'bank_transfer', label: c.payoutBank }, { key: 'office_cash', label: c.merchantPayoutOffice }]}
      onChange={channel => set(old => old.channel === channel ? old : { ...old, channel, account: '' })} />
    {!!draft.channel && <Field label={draft.channel === 'bank_transfer' ? c.payoutAccount : c.payoutOfficeRef}
      disabled={busy} maxLength={120} value={draft.account} onChangeText={account => set(old => ({ ...old, account }))} />}
    <Txt variant="label">{c.payoutFrequency}</Txt>
    <Choices label={c.payoutFrequency} value={draft.frequency} disabled={busy}
      items={payoutFrequencies.map(key => ({ key, label: c[`payout_${key}`] }))}
      onChange={frequency => set(old => ({ ...old, frequency }))} />
    <Field label={c.payoutMinimum} keyboardType="decimal-pad" placeholder="1.00" disabled={busy}
      value={draft.minimum} onChangeText={minimum => set(old => ({ ...old, minimum }))} />
  </>;
}

export function payoutLabel(channel: PayoutChannel | null | undefined, c: Copy) {
  if (!channel) return c.err_terms_missing;
  return channel === 'bank_transfer' ? c.payoutBank : c.merchantPayoutOffice;
}

export function PayoutSummary({ merchant }: { merchant: PrivatePayout }) {
  const { c, money } = useCopy();
  const terms = parsePayoutTerms(merchant);
  if (!terms) return <Txt variant="label">{c.err_terms_missing}</Txt>;
  return <>
    <Txt variant="label">{payoutLabel(terms.payoutChannel, c)} · {c[`payout_${terms.payoutFrequency}`]}</Txt>
    <Txt variant="caption">{c.payoutMinimum} · {money(terms.payoutMinAgorot / 100)}</Txt>
    {!!terms.payoutAccountRef && <Txt selectable>{isolate(terms.payoutAccountRef)}</Txt>}
    {!merchant.payoutTermsVerifiedAt && <Txt variant="label">{c.err_terms_missing}</Txt>}
  </>;
}

export function payoutError(merchant: PrivatePayout & { payableAgorot: number }, amount: number, c: Copy, now: number) {
  const blocker = payoutBlocker({ merchant, amountAgorot: amount, payableAgorot: merchant.payableAgorot, now });
  if (!blocker) return undefined;
  const messages: Record<typeof blocker, string> = {
    terms_missing: c.err_terms_missing,
    terms_stale: c.err_terms_stale,
    payout_under_minimum: c.err_payout_under_minimum,
    not_due: c.err_not_due,
    insufficient_balance: c.err_insufficient_balance,
  };
  return messages[blocker];
}
