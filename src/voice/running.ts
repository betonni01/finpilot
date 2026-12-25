/** Le mode de Pito qui écoute en ce moment, où qu'on soit dans l'application. Un seul à la fois. */
import { createContext, useSyncExternalStore } from 'react';
import type { ModeId } from '../engine/modes';

export interface Running { id: ModeId; live: boolean; stop: () => void }
export interface Ended { id: ModeId; text: string; at: number }
let running: Running | null = null;
let ended: Ended | null = null;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** Prend le micro : le mode qui écoutait s'arrête d'abord. */
export function takeOver(r: Running) { const old = running; if (old && old.stop !== r.stop) old.stop(); running = r; ended = null; tell(); }
export function setLiveMode(stop: () => void, live: boolean) { if (running?.stop === stop && running.live !== live) { running = { ...running, live }; tell(); } }
export function release(stop: () => void) { if (running?.stop === stop) { running = null; tell(); } }
export function setEnded(e: Ended | null) { ended = e; tell(); }
export const useRunning = () => useSyncExternalStore(sub, () => running);
export const useEnded = () => useSyncExternalStore(sub, () => ended);

/** Donné par l'hôte des modes : quel mode, et son écran est-il devant ? */
export const ModeCtx = createContext<{ id: ModeId; visible: boolean }>({ id: 'commerce', visible: true });
