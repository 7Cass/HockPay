import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PanelShot } from './panel-shot';

/** Quem dá nome ao que aparece na linha do tempo do painel. */
const TIMELINE = readFileSync(
  join(
    process.cwd(),
    '../../packages/core/src/application/use-cases/get-payment-timeline.use-case.ts',
  ),
  'utf8',
);

describe('PanelShot', () => {
  function render() {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(PanelShot);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('says what the timeline still says: if this breaks, take the picture again', () => {
    const alt = render().querySelector('img')!.alt;
    const named = /^A linha do tempo [^:]+: (.+)\.$/.exec(alt)?.[1].split(', ') ?? [];

    expect(named).toHaveLength(6);
    expect(named.filter((title) => !TIMELINE.includes(`title: '${title}'`))).toEqual([]);
  });

  // A foto traz as datas: paga em 29/12, liberada em 31/12 à meia-noite.
  it('releases the money when a new store does: if this breaks, take the picture again', () => {
    const terms = readFileSync(
      join(process.cwd(), '../../packages/core/src/domain/value-objects/commercial-terms.vo.ts'),
      'utf8',
    );

    expect(/\[PaymentMethod\.PIX\]: \{[^}]*releaseDays: (\d+)/.exec(terms)?.[1]).toBe('2');
    expect(render().querySelector('figcaption')?.textContent).toContain('dois dias depois');
  });

  it('points at pictures that exist', () => {
    const files = [...render().querySelectorAll('source, img')].map(
      (el) => el.getAttribute('srcset')!.split(' ')[0],
    );

    expect(files).toHaveLength(3);
    expect(files.filter((file) => !existsSync(join(process.cwd(), 'public', file)))).toEqual([]);
  });
});
