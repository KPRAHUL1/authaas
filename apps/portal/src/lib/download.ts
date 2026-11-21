import 'server-only';
import { NextResponse } from 'next/server';
import { env } from './env';

/**
 * Passes a streamed API download (JSON export) through to the browser without buffering it.
 * An error (no permission, rate limit) sends the browser back to `fallback` instead.
 */
export function passThroughDownload(res: Response, fallback: string) {
  if (!res.ok || !res.body) {
    return NextResponse.redirect(`${env.origin}${fallback}?export=failed`, 303);
  }
  return new NextResponse(res.body, {
    headers: {
      'content-type': res.headers.get('content-type') ?? 'application/json',
      'content-disposition': res.headers.get('content-disposition') ?? 'attachment',
      'cache-control': 'no-store',
    },
  });
}
