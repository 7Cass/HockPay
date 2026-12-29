import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LINKS } from '../../domain/links';

/** The landing's footer: the fine print, and the links to the page, the code and the account. */
@Component({
  selector: 'app-site-footer',
  imports: [RouterLink],
  templateUrl: './site-footer.html',
  styleUrl: './site-footer.css',
})
export class SiteFooter {
  readonly links = input.required<readonly { readonly href: string; readonly label: string }[]>();

  protected readonly project = [
    { href: LINKS.repo, label: 'Código no GitHub' },
    { href: LINKS.events, label: 'Eventos e webhooks' },
    { href: LINKS.runbook, label: 'Como rodar' },
  ];
}
