import { getLetter } from '../handler.ts';

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  return getLetter((await params).token);
}
