import { expect, it } from 'vitest';
import * as E from '../src/engine';
import { Lesson } from '../src/lesson';

it('nybörjarrundan går att spela från början till slut', () => {
  const l = new Lesson(() => {});
  let at = 0;
  l.advance = () => l.step(++at);
  const all = (f: E.Field) => [...f.down.flat(), ...f.up.flat(), ...f.tens, ...f.stock, ...f.waste];
  const f0 = l.view!.field!;
  expect(new Set(all(f0)).size).toBe(52);
  expect(f0.down.map((d) => d.length)).toEqual([0, 1, 2, 3, 4]);
  expect([f0.tens.length, f0.stock.length]).toEqual([10, 27]);

  while (at < l.steps.length - 1) {
    if (l.steps[at].go) { l.step(++at); continue; }
    const before = at;
    expect(l.move({ k: 'stuck' }).ok).toBe(false); // fel drag släpps inte igenom
    expect(at).toBe(before);
    const r: E.Round = { stage: 0, piles: l.view!.piles, fields: [l.view!.field] };
    const moves: E.Move[] = [{ k: 'draw' }, ...E.readyMoves(r, 0)];
    for (const m of moves) if (at === before) l.move(m);
    expect(at, l.steps[before].title).toBe(before + 1);
  }
  expect(l.view!.field!.tens).toEqual([]);
  expect(l.view!.piles).toEqual([{ suit: 0, owners: [0, 0, 1] }]);
});
