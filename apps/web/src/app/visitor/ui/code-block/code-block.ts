import { Component, ElementRef, computed, input, viewChild } from '@angular/core';
import { copyFeedback } from '../copy-feedback';
import { CopyIcon } from '../copy-icon';

interface Token {
  readonly text: string;
  readonly kind: 'plain' | 'str' | 'comment';
}

/** Just enough highlighting for a landing: comments dim, string literals lit. */
function tokenize(line: string): readonly Token[] {
  if (/^\s*(#|\/\/)/.test(line)) return [{ text: line, kind: 'comment' }];
  return line
    .split(/("[^"]*"|`[^`]*`)/)
    .filter(Boolean)
    .map((text) => ({ text, kind: /^["`]/.test(text) ? 'str' : 'plain' }));
}

/**
 * Something to paste, whole: the copy button takes exactly what is on screen.
 * What comes back, when there is something, is printed on a slip of paper.
 */
@Component({
  selector: 'app-code-block',
  imports: [CopyIcon],
  templateUrl: './code-block.html',
  styleUrl: './code-block.css',
})
export class CodeBlock {
  /** Where it goes: the terminal, or a file of the application. */
  readonly place = input.required<string>();
  /** What it does, for whoever hears the button without seeing the code. */
  readonly does = input.required<string>();
  readonly code = input.required<string>();
  /** The status and the news of the answer. */
  readonly answer = input<{ readonly status: string; readonly says: string } | null>(null);

  protected readonly lines = computed(() => this.code().split('\n').map(tokenize));
  protected readonly clipboard = copyFeedback();

  private readonly text = viewChild.required<ElementRef<HTMLElement>>('text');

  /** When the browser says no, the code is left selected, one shortcut away. */
  protected async copy(): Promise<void> {
    await this.clipboard.copy(this.code());
    if (this.clipboard.failed()) getSelection()?.selectAllChildren(this.text().nativeElement);
  }
}
