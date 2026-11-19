import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OtpService } from '../src/modules/identity/index.js';
import { createTestApp, type TestApp } from './helpers.js';

describe('one-time codes', () => {
  let t: TestApp;
  let otp: OtpService;
  const target = { type: 'EMAIL' as const, value: 'ada@example.com', userId: 'u1' };
  const lastCode = () => t.sent.at(-1)!.text.match(/\b(\d{6})\b/)![1]!;

  beforeAll(async () => {
    t = await createTestApp();
    otp = t.app.get(OtpService);
  });
  afterAll(() => t.app.close());
  beforeEach(() => t.reset());

  it('verifies the delivered code exactly once', async () => {
    await otp.send('k1', target, 'test');
    const code = lastCode();
    await expect(otp.verify('k1', code)).resolves.toEqual(target);
    await expect(otp.verify('k1', code)).rejects.toMatchObject({ code: 'otp_invalid' });
  });

  it('never stores the code in plaintext', async () => {
    await otp.send('k2', target, 'test');
    const stored = await t.redis.hgetall('otp:k2');
    expect(JSON.stringify(stored)).not.toContain(lastCode());
  });

  it('locks out after 5 wrong attempts, even if the right code comes next', async () => {
    await otp.send('k3', target, 'test');
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++)
      await expect(otp.verify('k3', wrong)).rejects.toMatchObject({ code: 'otp_invalid' });
    await expect(otp.verify('k3', code)).rejects.toMatchObject({ code: 'otp_invalid' });
  });

  it('a new code invalidates the previous one', async () => {
    await otp.send('k4', target, 'test');
    const first = lastCode();
    await otp.send('k4', target, 'test');
    if (first !== lastCode())
      await expect(otp.verify('k4', first)).rejects.toMatchObject({ code: 'otp_invalid' });
    await expect(otp.verify('k4', lastCode())).resolves.toEqual(target);
  });

  it('codes are scoped to their key', async () => {
    await otp.send('k5', target, 'test');
    await expect(otp.verify('other-key', lastCode())).rejects.toMatchObject({
      code: 'otp_invalid',
    });
  });
});
