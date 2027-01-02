// Two facts one request learns that others need: the network works again, and the server moved this session to another profile.
// Its own module, so the polling hooks and the request itself share them without an import cycle.
type Listener = () => void;
let lost = false;
const reached = new Set<Listener>(), modeChanged = new Set<Listener>();
const tell = (listeners: Set<Listener>) => { for (const listener of [...listeners]) listener(); };

export const noteUnreachable = () => { lost = true; };
/** Any answer from Wind after a lost request ends the waits of every screen that is backing off. */
export const noteReached = () => { if (lost) { lost = false; tell(reached); } };
export function subscribeReached(listener: Listener) { reached.add(listener); return () => { reached.delete(listener); }; }
export const noteModeChanged = () => tell(modeChanged);
export function subscribeModeChanged(listener: Listener) { modeChanged.add(listener); return () => { modeChanged.delete(listener); }; }

// A browser says so itself, before any request finds out. React Native has a `window` without events.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
  window.addEventListener('online', () => { lost = false; tell(reached); });
