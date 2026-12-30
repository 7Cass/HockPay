/** The second press of a double click comes sooner than this. */
const DOUBLE_CLICK = 500;

/**
 * For buttons that take each other's place under the pointer: says whether this
 * press is a new one, or only the second half of a double click on the last.
 */
export function freshPress(): () => boolean {
  let last = -Infinity;
  return () => {
    const now = performance.now();
    if (now - last < DOUBLE_CLICK) return false;
    last = now;
    return true;
  };
}
