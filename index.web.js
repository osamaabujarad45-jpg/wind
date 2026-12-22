// Starts Expo, which loads split files. It has to come before the first import() below.
import 'expo';
import { loadLanguage, webLanguage } from './src/copy-data.web';

// The words and the two layouts every first screen stands in load before the first render. React keeps a screen that had to
// wait for them back for 300 ms after its placeholder; with nothing to wait for there is no placeholder.
// src/copy-data.web.ts keeps asking when the words fail to arrive.
const start = () => require('expo-router/entry');
Promise.all([loadLanguage(webLanguage), import('./src/app/_layout'), import('./src/app/(customer)/_layout')]).then(start, start);
