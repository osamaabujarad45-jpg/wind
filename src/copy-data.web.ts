import { getLocales } from 'expo-localization';
import type { Copy } from './copy';
import { reloadForRelease } from './release-reload';
import { webGet } from './web-storage';

type Language = 'ar' | 'en';
const saved = webGet(() => localStorage, 'language');
export const webLanguage: Language = saved === 'ar' || saved === 'en' ? saved : getLocales()[0]?.languageCode === 'en' ? 'en' : 'ar';
const loaded: Partial<Record<Language, Copy>> = {};
const pending: Partial<Record<Language, Promise<void>>> = {};
const awaited: Partial<Record<Language, Promise<void>>> = {};

export function loadLanguage(language: Language) {
  return pending[language] ??= (async () => {
    try { loaded[language] = language === 'ar' ? (await import('./copy-ar')).ar : (await import('./copy-en')).en; }
    catch (error) { delete pending[language]; throw error; } // the next request asks again
  })();
}

/** The first screen cannot speak without its words: a dictionary that fails to arrive is asked for again until it does. */
async function untilLoaded(language: Language) {
  for (let wait = 1000; ; wait = Math.min(wait * 2, 15_000)) {
    try { return await loadLanguage(language); }
    catch (error) {
      reloadForRelease(error);
      await new Promise(done => setTimeout(done, wait));
    }
  }
}

// Initial render suspends before the session starts. Later switches prepare the
// requested dictionary before changing the language, including for non-React callers.
function dictionary(language: Language): Copy {
  const value = loaded[language];
  if (!value) throw awaited[language] ??= untilLoaded(language);
  return value;
}

export const copy = {
  get ar() { return dictionary('ar'); },
  get en() { return dictionary('en'); },
};
