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
