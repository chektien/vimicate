import { expect, it } from 'vitest';
import { RenderStackManager } from '../../node_modules/@shopify/flash-list/dist/recyclerview/RenderStackManager';

type Sync = Parameters<RenderStackManager['sync']>;
const letters = ['a', 'b', 'c', 'd'];
const span = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, offset) => first + offset);

/** Row indices the list would draw after showing each step's rows. */
function drawnRows(...steps: [rows: string, first: number, last: number][]) {
  const manager = new RenderStackManager();
  for (const [rows, first, last] of steps) manager.sync(index => rows[index]!, () => 'row', span(first, last) as unknown as Sync[2], rows.length);
  return [...manager.getRenderStack().values()].map(entry => entry.index);
}

it('stops drawing a removed row whose view another row cannot take', () => {
  // Row `b` keeps its own view, so the view that showed the last row stayed on
  // an index past the end. Reading its layout then closed the app.
  expect(drawnRows(['abcd', 1, 3], ['bd', 0, 0]).every(index => index < 2)).toBe(true);
  // The same leftover could also draw one row twice.
  expect(drawnRows(['abc', 0, 2], ['cd', 1, 1])).toEqual([...new Set(drawnRows(['abc', 0, 2], ['cd', 1, 1]))]);
});

it('draws each existing row at most once after any change of up to four rows', () => {
  const orders = (length: number): string[] => length ? orders(length - 1).flatMap(rows => letters.filter(letter => !rows.includes(letter)).map(letter => rows + letter)) : [''];
  const all = [1, 2, 3, 4].flatMap(orders);
  const wrong: string[] = [];
  for (const before of ['abcd', 'abc', 'ab', 'a']) for (const after of all) {
    for (let first = 0; first < before.length; first += 1) for (let at = 0; at < after.length; at += 1) for (let to = at; to < after.length; to += 1) {
      const drawn = drawnRows([before, first, before.length - 1], [after, at, to]);
      if (drawn.some(index => index >= after.length) || new Set(drawn).size !== drawn.length || span(at, to).some(index => !drawn.includes(index))) wrong.push(`${before}[${first}] -> ${after}[${at}-${to}] drew ${drawn}`);
    }
  }
  expect(wrong).toEqual([]);
});
