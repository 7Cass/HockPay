/**
 * A guard the code keeps on itself broke: a wiring or programming bug (an event
 * type left out of the catalog), or a row the system wrote in a shape it can no
 * longer read (an outbox payload without environment).
 *
 * Not a business rule a caller can break, so it does not extend `DomainError`:
 * the API filter keeps answering 500, and the worker job fails and retries as
 * it did with a plain `Error`. The type is there so no bare `Error` is thrown by
 * production code in core, and a log can tell this case apart.
 */
export class InternalInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InternalInvariantError';
  }
}
