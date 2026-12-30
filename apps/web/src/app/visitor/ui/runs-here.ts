import { DOCUMENT, inject } from '@angular/core';
import { environment } from '../domain/api-contracts';

const THIS_COMPUTER = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Whether the page came out of the reader's own computer: whoever ran the project
 * is already past the first step. Call it from a component constructor.
 */
export function runsHere(): boolean {
  return THIS_COMPUTER.includes(inject(DOCUMENT).location.hostname);
}

/**
 * Whether the sign-up has an API to talk to from here. The project's own address is
 * the reader's computer: a page opened from somewhere else can only teach them to
 * bring one up. Call it from a component constructor.
 */
export function canSignUp(): boolean {
  return runsHere() || !THIS_COMPUTER.includes(new URL(environment.apiBaseUrl).hostname);
}
