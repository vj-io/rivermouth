/** Writes complaints, nudges and escalation notes as outbound rows. Never sends. Owner: voice. */
export async function draftComplaint(caseId: string): Promise<{ outboundId: string }> { throw new Error('not built yet'); }
export async function draftNudge(caseId: string, number: number, total: number, requiresApproval: boolean): Promise<{ outboundId: string }> { throw new Error('not built yet'); }
export async function draftEscalation(caseId: string, toLevel: number): Promise<{ outboundId: string }> { throw new Error('not built yet'); }
