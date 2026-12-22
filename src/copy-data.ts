// Node and native keep both dictionaries synchronous. Metro swaps just this module on web.
import { ar } from './copy-ar.ts';
import { en } from './copy-en.ts';
import type { Copy } from './copy.ts';

export const copy = { ar: ar as Copy, en };
export const webLanguage: 'ar' | 'en' | undefined = undefined;
export const loadLanguage: ((language: 'ar' | 'en') => Promise<void>) | undefined = undefined;
