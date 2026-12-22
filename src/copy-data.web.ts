import { getLocales } from 'expo-localization';
import type { Copy } from './copy';
import { webGet } from './web-storage';

type Language = 'ar' | 'en';
const saved = webGet(() => localStorage, 'language');
export const webLanguage: Language = saved === 'ar' || saved === 'en' ? saved : getLocales()[0]?.languageCode === 'en' ? 'en' : 'ar';
const loaded: Partial<Record<Language, Copy>> = {};
const pending: Partial<Record<Language, Promise<void>>> = {};

export function loadLanguage(language: Language) {
  return pending[language] ??= (async () => {
    loaded[language] = language === 'ar' ? (await import('./copy-ar')).ar : (await import('./copy-en')).en;
  })();
}

// Initial render suspends before the session starts. Later switches prepare the
// requested dictionary before changing the language, including for non-React callers.
function dictionary(language: Language): Copy {
  const value = loaded[language];
  if (!value) throw loadLanguage(language);
  return value;
}

export const copy = {
  get ar() { return dictionary('ar'); },
  get en() { return dictionary('en'); },
};
