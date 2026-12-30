import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LINKS } from '../../domain/links';
import { OpeningLink } from '../opening-link/opening-link';
import { OutLink } from '../out-link/out-link';
import { WAY_SAYS, wayIn } from '../way-in';

/** The landing's footer: the fine print, and the links to the code and the account. */
@Component({
  selector: 'app-site-footer',
  imports: [RouterLink, OpeningLink, OutLink],
  templateUrl: './site-footer.html',
  styleUrl: './site-footer.css',
})
export class SiteFooter {
  protected readonly way = wayIn();
  protected readonly says = WAY_SAYS;
  protected readonly project = [
    { href: LINKS.repo, label: 'Código no GitHub' },
    { href: LINKS.runbook, label: 'Guia completo' },
    { href: LINKS.events, label: 'Eventos e webhooks' },
    { href: LINKS.problem, label: 'Relatar um problema' },
  ];
}
