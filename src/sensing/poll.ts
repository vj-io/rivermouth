/** Pulls the newest readings from USGS into the readings table. Owner: senses. */
export interface PollResult { polled: string[]; errors: { site: string; error: string }[] }
/** One pass over every gauge and sentinel, with an 8-day backfill the first time a series is seen. */
export async function pollSensors(): Promise<PollResult> { throw new Error('not built yet'); }
