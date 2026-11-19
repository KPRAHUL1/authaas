const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';

async function messageIds(to: string): Promise<string[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
  return ((await res.json()) as { messages: { ID: string }[] }).messages.map((m) => m.ID);
}

/** Runs `send`, then returns the text of the first email to `to` that arrived afterwards. */
export async function mailSentBy(to: string, send: () => Promise<void>): Promise<string> {
  const before = new Set(await messageIds(to));
  await send();
  for (let i = 0; i < 40; i++) {
    const id = (await messageIds(to)).find((m) => !before.has(m));
    if (id) {
      return ((await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()) as { Text: string })
        .Text;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No email delivered to ${to}`);
}

export const otpFrom = (text: string) => text.match(/\b(\d{6})\b/)![1]!;
