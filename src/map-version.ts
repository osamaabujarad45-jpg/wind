// First 16 hexadecimal characters of SHA-256(public/map.html): the app asks the server for exactly these bytes, and only
// those may stay cached (server/main.ts). After any edit to public/map.html, run `npm run map-version`.
export const MAP_VERSION = 'c6cae1fe93aa1755';
