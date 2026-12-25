import { limit } from '../../../lib/rate-limit.ts';
import { postLetter } from './handler.ts';

export const POST = (request: Request): Promise<Response> => postLetter(request, limit);
