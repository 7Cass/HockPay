import { DestroyRef, Signal, computed, inject, signal } from '@angular/core';

export interface CopyFeedback {
  readonly copied: Signal<boolean>;
  /** The browser refused every way there is: the text has to be taken by hand. */
  readonly failed: Signal<boolean>;
  copy(text: string): Promise<void>;
  clear(): void;
}

/** Copies text and says how it went. Call it from a component constructor. */
export function copyFeedback(): CopyFeedback {
  const state = signal<'copied' | 'failed' | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clear = () => {
    clearTimeout(timer);
    state.set(null);
  };
  inject(DestroyRef).onDestroy(() => clearTimeout(timer));

  return {
    copied: computed(() => state() === 'copied'),
    failed: computed(() => state() === 'failed'),
    clear,
    async copy(text) {
      clear();
      const done = await write(text);
      state.set(done ? 'copied' : 'failed');
      if (done) timer = setTimeout(clear, 1800);
    },
  };
}

/** The clipboard, and the old way when it is not there: outside HTTPS, or denied. */
async function write(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return writeBySelection(text);
  }
}

function writeBySelection(text: string): boolean {
  const focused = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.focus({ preventScroll: true });
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
