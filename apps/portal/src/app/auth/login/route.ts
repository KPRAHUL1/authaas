import { redirect } from 'next/navigation';
import { authClient } from '@/lib/auth';
import { loginStore } from '@/lib/session';

export async function GET() {
  const { url, transaction } = await (await authClient()).startLogin();
  await loginStore.set(transaction);
  redirect(url);
}
