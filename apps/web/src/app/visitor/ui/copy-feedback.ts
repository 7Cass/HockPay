import { DestroyRef, Signal, inject, signal } from '@angular/core';

export interface CopyFeedback {
  readonly copied: Signal<boolean>;
  copy(text: string): Promise<void>;
  clear(): void;
}

/** Copies text and says so for a moment. Call it from a component constructor. */
export function copyFeedback(): CopyFeedback {
  const copied = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clear = () => {
    clearTimeout(timer);
    copied.set(false);
  };
  inject(DestroyRef).onDestroy(() => clearTimeout(timer));

  return {
    copied: copied.asReadonly(),
    clear,
    async copy(text) {
      clear();
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        return;
      }
      copied.set(true);
      timer = setTimeout(clear, 1800);
    },
  };
}
