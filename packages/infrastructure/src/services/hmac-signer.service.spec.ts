import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { HmacSignerService } from './hmac-signer.service';

describe('HmacSignerService.verify', () => {
  const signer = new HmacSignerService();
  const payload = { id: 'evt-1', type: 'payment.confirmed' };
  const timestamp = 1770000000;

  it('accepts the signature it produced', () => {
    const signature = signer.sign('whsec_secret', payload, timestamp);

    expect(signer.verify('whsec_secret', payload, timestamp, signature)).toBe(true);
  });

  it('rejects a signature of the same length but a different value', () => {
    const signature = signer.sign('whsec_other', payload, timestamp);

    expect(signer.verify('whsec_secret', payload, timestamp, signature)).toBe(false);
  });

  it('rejects a signature of a different length instead of throwing', () => {
    // timingSafeEqual throws a RangeError on buffers of different length; a
    // caller passing a header straight through would turn that into a 500.
    expect(signer.verify('whsec_secret', payload, timestamp, 'sha256=short')).toBe(false);
    expect(signer.verify('whsec_secret', payload, timestamp, '')).toBe(false);
  });
});

/**
 * Integrators copy this one out of the docs, and the landing shows the same. It
 * once said to sign the body alone, which refuses every real webhook.
 */
describe('the recipe published in docs/EVENTS.md', () => {
  const secret = 'whsec_secret';
  const payload = { id: 'evt-1', type: 'payment.confirmed', data: { payerName: 'João' } };
  const body = JSON.stringify(payload);
  const isFromHockpay = publishedRecipe(secret);

  const now = () => Math.floor(Date.now() / 1000);
  const signedAt = (timestamp: number) => ({
    'x-hockpay-timestamp': String(timestamp),
    'x-hockpay-signature': new HmacSignerService().sign(secret, payload, timestamp),
  });

  it('accepts what the server signs, as text or as bytes', () => {
    expect(isFromHockpay(signedAt(now()), body)).toBe(true);
    expect(isFromHockpay(signedAt(now()), Buffer.from(body))).toBe(true);
  });

  it('refuses a changed body, an old delivery and one without the headers', () => {
    expect(isFromHockpay(signedAt(now()), body.replace('evt-1', 'evt-2'))).toBe(false);
    expect(isFromHockpay(signedAt(now() - 600), body)).toBe(false);
    expect(isFromHockpay({}, body)).toBe(false);
  });
});

type Recipe = (headers: Record<string, string>, body: string | Buffer) => boolean;

function publishedRecipe(secret: string): Recipe {
  const doc = readFileSync(resolve(__dirname, '../../../../docs/EVENTS.md'), 'utf8');
  const code = /^```js\n([\s\S]*?)^```/m.exec(doc)?.[1];
  if (!code) throw new Error('docs/EVENTS.md has no recipe in ```js');

  const script = code.replace(/^import .*$/m, '').replace('export function', 'function');
  return runInNewContext(`${script}\nisFromHockpay;`, {
    createHmac,
    timingSafeEqual,
    Buffer,
    process: { env: { HOCKPAY_WEBHOOK_SECRET: secret } },
  }) as Recipe;
}
