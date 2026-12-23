// The date on each public policy page and the version stored with a person's consent come from here, so the record can never
// name a text the person was not shown. A new text needs a new version and both dates (tests/policy-version.test.mjs).
export const PRIVACY_POLICY = Object.freeze({ version: '2026-10-20', updatedEn: '20 October 2026', updatedAr: '20 تشرين الأول 2026' });
export const TERMS_OF_USE = Object.freeze({ version: '2026-10-03', updatedAr: '3 أكتوبر 2026' });

/** Sign-up agrees to both texts at once: the newer one dates the pair. */
export const CONSENT_VERSION = [PRIVACY_POLICY.version, TERMS_OF_USE.version].sort().at(-1)!;

const pages: Record<string, { updatedEn?: string; updatedAr: string }> = { '/privacy': PRIVACY_POLICY, '/terms': TERMS_OF_USE };
export const datedPolicyPage = (path: string, html: string) => html
  .replaceAll('{{updatedEn}}', pages[path]?.updatedEn ?? '').replaceAll('{{updatedAr}}', pages[path]?.updatedAr ?? '');

/** The operator's support contact as something a phone can open, or null when it is only words. */
export function contactLink(contact: string | undefined): string | null {
  const value = contact?.trim() ?? '';
  if (/^https:\/\/[^\s<>"']+$/.test(value)) return value;
  const email = value.replace(/^mailto:/i, '');
  if (/^[^\s@<>"'?&]+@[^\s@<>"'?&]+\.[^\s@<>"'?&]+$/.test(email)) return `mailto:${email}`;
  const digits = value.replace(/^tel:/i, '').replace(/[\s().-]/g, '');
  return /^\+?\d{9,15}$/.test(digits) ? `tel:${digits}` : null;
}
