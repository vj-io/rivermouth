/** EPA ECHO Clean Water Act facility search. Written against fixtures/api/echo.*.json. Owner: senses. */
import { z } from 'zod';
import { clean, getJson, SourceError } from './http.ts';

const BASE = 'https://echodata.epa.gov/echo/cwa_rest_services';
/** name, permit id, permit status, SNC status, quarters in non-compliance, in violation now, quarters in SNC */
const COLUMNS = '1,2,53,100,103,104,105';

export const reportUrl = (npdesId: string) => `https://echo.epa.gov/detailed-facility-report?fid=${encodeURIComponent(npdesId)}`;

const search = z.object({ Results: z.object({ QueryID: z.string(), QueryRows: z.coerce.number() }) });
const text = z.string().nullable().optional();
const rows = z.object({
  Results: z.object({
    Facilities: z.array(z.object({
      SourceID: z.string(), CWPName: text, CWPPermitStatusDesc: text, CWPSNCStatus: text,
      CWPQtrsWithNC: text, CWPViolStatus: text, CWPQtrsWithSNC: text,
    })),
  }),
});

export interface Compliance {
  name: string | null;
  /** permit status as ECHO words it, e.g. Effective, Terminated */
  status: string | null;
  /** of the last twelve quarters */
  quartersInNonCompliance: number | null;
  quartersInSignificantNonCompliance: number | null;
  /** ECHO's current significant non-compliance text */
  significant: boolean | null;
  inViolationNow: boolean | null;
  reportUrl: string;
}

const num = (s: string | null | undefined) => (s == null || s === '' || !Number.isFinite(Number(s)) ? null : Number(s));
const str = (s: string | null | undefined) => (s ? clean(s) : null);

export function parseRows(body: unknown): Record<string, Compliance> {
  const p = rows.safeParse(body);
  if (!p.success) throw new SourceError('ECHO answered in a shape that was not expected');
  return Object.fromEntries(p.data.Results.Facilities.map((f) => {
    const inViolationNow = f.CWPViolStatus === 'Yes' ? true : f.CWPViolStatus === 'No' ? false : null;
    return [f.SourceID, {
    name: str(f.CWPName),
    status: str(f.CWPPermitStatusDesc),
    quartersInNonCompliance: num(f.CWPQtrsWithNC),
    quartersInSignificantNonCompliance: num(f.CWPQtrsWithSNC),
    // ECHO puts text here (the kind of violation) only for a significant one, and null otherwise.
    significant: f.CWPSNCStatus ? true : inViolationNow === null ? null : false,
    inViolationNow,
    reportUrl: reportUrl(f.SourceID),
  }];
  }));
}

/** Ids ECHO does not know are simply absent from the result. */
export async function compliance(npdesIds: string[]): Promise<Record<string, Compliance>> {
  const out: Record<string, Compliance> = {};
  for (let i = 0; i < npdesIds.length; i += 100) {
    const pid = npdesIds.slice(i, i + 100).join(',');
    const found = search.safeParse(await getJson(`${BASE}.get_facilities?${new URLSearchParams({ output: 'JSON', p_pid: pid })}`));
    if (!found.success) throw new SourceError('ECHO answered in a shape that was not expected');
    const { QueryID, QueryRows } = found.data.Results;
    let got = 0;
    for (let page = 1; got < QueryRows; page++) {
      const part = parseRows(await getJson(`${BASE}.get_qid?${new URLSearchParams({ output: 'JSON', qid: QueryID, pageno: String(page), qcolumns: COLUMNS })}`));
      const n = Object.keys(part).length;
      if (!n) break;
      got += n;
      Object.assign(out, part);
    }
    // Part of an answer would leave terminated permits looking current.
    if (got < QueryRows) throw new SourceError('ECHO did not send every record it found');
  }
  return out;
}
