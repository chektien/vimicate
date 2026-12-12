/**
 * The first line a link fragment names. Accepts `#L12` and the GitHub-style
 * ranges `#L12-L18` and `#L12-18` that runtimes such as Antigravity write.
 * The Files viewer opens at one line, so a range opens at its start. Any other
 * fragment, or a range that ends before it starts, names no line (0).
 */
export function lineFragmentStart(fragment: string) {
  const match = fragment.match(/^#L(\d+)(?:-L?(\d+))?$/i);
  if (!match) return 0;
  const start = Number(match[1]);
  const end = match[2] === undefined ? start : Number(match[2]);
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start > 0 && end >= start ? start : 0;
}
