import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The web build loads in a chain: entry, then the layouts, then the words, then the screen. Each step waits for the one
// before it, which on a phone costs more than the bytes. The entry file already lists the file of every route, so the page
// response can name the whole chain at once (`Link: rel=preload`). A build this cannot read serves as before, without hints.
export type WebChunks = { layouts: string[]; routes: Map<string, string>; words: { ar?: string; en?: string } };

const chunk = /^\/_expo\/static\/js\/web\/[\w+[\]().-]+\.js$/;

export function readWebChunks(entry: string, names: string[] = []): WebChunks {
  const layouts: string[] = [], routes = new Map<string, string>();
  const words = Object.fromEntries((['ar', 'en'] as const).map(language => [language,
    names.filter(name => new RegExp(`^copy-${language}-[a-f0-9]{32}\\.js$`).test(name)).map(name => `/_expo/static/js/web/${name}`)[0]])) as WebChunks['words'];
  const start = entry.indexOf('"./_layout.tsx":{');
  const table = start < 0 ? null : /\{("0":\d+[^{}]*?),"paths":(\{[^{}]*\})\}/.exec(entry.slice(start));
  if (table) {
    const ids = JSON.parse(`{${table[1]}}`) as Record<string, number>, files = JSON.parse(table[2]) as Record<string, string>;
    const from = entry.lastIndexOf('__d(', start);
    for (const [, key, slot] of entry.slice(from, start + table.index).matchAll(/"\.\/([^"]+)\.tsx":\{enumerable:!0,get[^"]*?\]\)\(\w+\[(\d+)\],\w+\.paths\)/g)) {
      const file = files[ids[slot]];
      if (!file || !chunk.test(file)) continue;
      if (/(?:^|\/)_layout$/.test(key)) layouts.push(file);
      else if (!/[[+]/.test(key)) routes.set(`/${key}`.replace(/\/\([^)]+\)/g, '').replace(/\/index$/, '') || '/', file);
    }
  }
  return { layouts, routes, words };
}

/** The `Link` header for one page: its layouts, its words and its screen. The language is the browser's own first choice, as in the app. */
export function preloadLink(chunks: WebChunks, pathname: string, acceptLanguage = ''): string | undefined {
  if (!chunks.layouts.length) return undefined;
  const page = pathname.replace(/\/+$/, '') || '/';
  // A signed-out visit to the front page goes on to Welcome.
  const screens = [chunks.routes.get(page), page === '/' ? chunks.routes.get('/welcome') : undefined];
  const files = [...chunks.layouts, /^\s*en\b/i.test(acceptLanguage) ? chunks.words.en : chunks.words.ar, ...screens];
  return files.filter(Boolean).map(file => `<${encodeURI(file!)}>; rel=preload; as=script`).join(', ');
}

/** Reads the build in a web root. The files never change while the server runs. */
export function webChunksIn(webRoot: string): WebChunks {
  const folder = join(webRoot, '_expo/static/js/web');
  try {
    const page = readFileSync(join(webRoot, 'index.html'), 'utf8');
    const entry = [...page.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)]
      .map(match => /^\/_expo\/static\/js\/web\/(index-[a-f0-9]{32}\.js)$/.exec(match[1])?.[1])
      .filter((name): name is string => Boolean(name))
      .at(-1);
    if (entry && existsSync(join(folder, entry))) return readWebChunks(readFileSync(join(folder, entry), 'utf8'), readdirSync(folder));
  } catch { /* no web build here */ }
  return { layouts: [], routes: new Map(), words: {} };
}
