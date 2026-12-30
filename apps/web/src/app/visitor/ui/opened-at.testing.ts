import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';

/** For the specs: the page opened at another address. The rest of the document is the real one. */
export function openedAt(hostname: string): void {
  if (hostname === location.hostname) return;
  const there = new Proxy(document, {
    get: (target, key) => {
      if (key === 'location') {
        return {
          hostname,
          host: hostname,
          origin: `https://${hostname}`,
          pathname: '/',
          search: '',
        };
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
  TestBed.overrideProvider(DOCUMENT, { useValue: there });
}
