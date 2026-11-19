import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { authClient } from '@/lib/auth';
import { safeReturnTo } from '@/lib/return-to';
import { loginStore } from '@/lib/session';

export async function GET(req: NextRequest) {
  const { url, transaction } = await (await authClient()).startLogin();
  await loginStore.set({
    ...transaction,
    returnTo: safeReturnTo(req.nextUrl.searchParams.get('returnTo')),
  });
  redirect(url);
}
