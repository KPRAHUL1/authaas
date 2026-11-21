import { once } from 'node:events';
import type { Response } from 'express';

/**
 * Streams a JSON document as a download: the small `head` fields first, then one large
 * array (`listKey`) written batch by batch, so exports never hold the whole audit log in
 * memory. A failure after the first byte ends the response without its closing brackets,
 * which no JSON parser accepts as a complete document.
 */
export async function streamJson(
  res: Response,
  filename: string,
  head: Record<string, unknown>,
  listKey: string,
  batches: AsyncIterable<unknown[]>,
) {
  res.status(200);
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="${filename}"`);
  res.setHeader('cache-control', 'no-store');
  const write = async (chunk: string) => {
    if (!res.write(chunk)) await once(res, 'drain');
  };
  try {
    await write(`${JSON.stringify(head).slice(0, -1)},${JSON.stringify(listKey)}:[`);
    let first = true;
    for await (const batch of batches) {
      for (const item of batch) {
        await write(`${first ? '' : ','}${JSON.stringify(item)}`);
        first = false;
      }
    }
    res.end(']}');
  } catch (err) {
    res.destroy(err as Error);
  }
}

/** Keyset pagination over a query ordered by (occurredAt, id). */
export async function* inBatches<T extends { id: string }>(
  page: (after: T | undefined) => Promise<T[]>,
): AsyncIterable<T[]> {
  let after: T | undefined;
  for (;;) {
    const rows = await page(after);
    if (rows.length === 0) return;
    yield rows;
    after = rows.at(-1);
  }
}
