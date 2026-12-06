/** `/?key=<key>`, the link the server prints as it starts: a matching key is set as the `lamproom_key` cookie, then `/`. */
import { NextResponse, type NextRequest } from 'next/server';
import { isKey } from './app/api/flows/key.ts';

export function proxy(request: NextRequest) {
  const key = request.nextUrl.searchParams.get('key') ?? undefined;
  if (!isKey(key)) return NextResponse.next();
  const home = NextResponse.redirect(new URL('/', request.url));
  // A year, so a browser restart does not ask for the link again; the key itself never changes.
  home.cookies.set({ name: 'lamproom_key', value: key!, httpOnly: true, sameSite: 'strict', path: '/', maxAge: 365 * 24 * 3600 });
  return home;
}

export const config = { matcher: [{ source: '/', has: [{ type: 'query', key: 'key' }] }] };
