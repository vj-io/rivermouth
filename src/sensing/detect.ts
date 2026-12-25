/** Runs the detector over stored readings and records anomalies. Owner: senses. */
import type { AnomalyRow, DataSource } from '../lib/types.ts';
export interface Detected { anomaly: AnomalyRow; action: 'log' | 'review' | 'investigate'; change: 'opened' | 'closed' }
/** Returns only what changed since the last call. asOf limits what the detector may see (replay). */
export async function detect(source: DataSource, asOf?: Date): Promise<Detected[]> { throw new Error('not built yet'); }
