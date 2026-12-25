/** Replays archived USGS data through the live detector. Owner: senses. */
import type { ReplayState } from '../lib/settings.ts';
import type { Detected } from './detect.ts';
export interface ReplayInfo { id: string; slug: string; title: string; from: string; to: string; what: string }
export async function listReplays(): Promise<ReplayInfo[]> { throw new Error('not built yet'); }
export async function loadReplay(id: string): Promise<ReplayState> { throw new Error('not built yet'); }
/** Moves the cursor on (about a day of archive per ten seconds of real time) and returns what the detector found. */
export async function stepReplay(): Promise<Detected[]> { throw new Error('not built yet'); }
export async function clearReplay(): Promise<void> { throw new Error('not built yet'); }
