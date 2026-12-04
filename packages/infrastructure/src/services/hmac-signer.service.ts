import * as crypto from 'crypto';
import { IHmacSignerPort } from '@hockpay/core';

/**
 * Implementation of IHmacSignerPort using Node.js crypto module.
 */
export class HmacSignerService implements IHmacSignerPort {
  sign(secret: string, payload: Record<string, unknown>, timestamp: number): string {
    const payloadString = JSON.stringify(payload);
    const signatureBase = `${secret}${timestamp}${payloadString}`;

    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(signatureBase);
    const hash = hmac.digest('hex');

    return `sha256=${hash}`;
  }

  verify(
    secret: string,
    payload: Record<string, unknown>,
    timestamp: number,
    signature: string,
  ): boolean {
    const expected = Buffer.from(this.sign(secret, payload, timestamp));
    const received = Buffer.from(signature);

    // timingSafeEqual throws on buffers of different length. A signature of
    // the wrong size is simply not the right one; the length is not secret.
    if (received.length !== expected.length) {
      return false;
    }

    return crypto.timingSafeEqual(received, expected);
  }
}
