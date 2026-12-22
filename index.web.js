// Starts Expo, which loads split files. It has to come before the first import() below.
import 'expo';
import { loadLanguage, webLanguage } from './src/copy-data.web';
import { webGet } from './src/web-storage';

// The words, the layouts every first screen stands in and the two front pages load before the first render. React keeps a screen that had to
// wait for them back for 300 ms after its placeholder; with nothing to wait for there is no placeholder.
// src/copy-data.web.ts keeps asking when the words fail to arrive.
const start = () => require('expo-router/entry');
const signedIn = !!webGet(() => localStorage, 'token'), path = location.pathname;
const screen = path === '/' && signedIn ? import('./src/app/(customer)/index')
  : path === '/' || path === '/welcome' ? import('./src/app/welcome') : null;
Promise.all([loadLanguage(webLanguage), import('./src/app/_layout'), import('./src/app/(customer)/_layout'), screen]).then(start, start);
