// The persistent map host's registration (FLOWS D7), kept free of imports so any screen can ask whether it is active.
import type { SceneMapProps } from './scene-map';

/** src/map-host.tsx: a full-screen `shared` SceneMap claims it with its props; the stack's top screen owns the page. */
export type MapHost = { claim: (id: number, props: SceneMapProps) => void; release: (id: number) => void };
let activeHost: MapHost | null = null;
export function registerMapHost(host: MapHost | null) { activeHost = host; }
export function unregisterMapHost(host: MapHost) { if (activeHost === host) activeHost = null; }
export const currentMapHost = () => activeHost;
/** True while the host draws the full-screen maps of shared screens: their own ground must be transparent to show it. */
export const mapHostActive = () => !!activeHost;
