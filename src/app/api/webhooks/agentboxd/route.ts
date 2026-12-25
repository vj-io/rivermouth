import { after } from 'next/server';
import { receive } from './handler.ts';

export const POST = (request: Request): Promise<Response> => receive(request, after);
