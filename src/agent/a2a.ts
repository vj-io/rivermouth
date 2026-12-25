/** Mail between water bodies. Owner: persistence. */
import type { InboundMail } from '../adapters/mail.ts';
/** Queues a signed event to every downstream water body through createOutbound(). */
export async function sendDownstreamAlert(anomalyId: string, type: 'upstream_anomaly' | 'all_clear'): Promise<void> { throw new Error('not built yet'); }
/** Accepts only a verified, registered upstream sender with a valid payload. Never answers. */
export async function handleAgentMessage(toSlug: string, mail: InboundMail): Promise<'accepted' | 'rejected'> { throw new Error('not built yet'); }
