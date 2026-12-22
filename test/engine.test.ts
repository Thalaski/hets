import { describe, expect, it } from 'vitest';
import * as E from '../src/engine';

const H = 0, R = 13, S = 26, K = 39; // färgernas startindex
const c = (suit: number, rank: number) => suit + rank - 1;
export const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const field = (o: Partial<E.Field> = {}): E.Field => ({
  down: [[], [], [], [], []],
  up: [[c(S, 13)], [c(K, 13)], [c(H, 13)], [c(R, 13)], [c(S, 11)]],
  tens: [c(H, 5), c(H, 9)], stock: [], waste: [], drawn: false, stuck: false, dir: 'right', ...o,
});
const round = (...fields: E.Field[]): E.Round => ({ stage: 0, piles: [], fields });

describe('given', () => {
  it('lägger 15 kort i fem högar, 10 tiokort och 27 att bläddra', () => {
    const f = E.deal(rng(1));
    expect(f.down.map((x) => x.length)).toEqual([4, 3, 2, 1, 0]);
    expect(f.up.map((x) => x.length)).toEqual([1, 1, 1, 1, 1]);
    expect(f.tens.length).toBe(10);
    expect(f.stock.length).toBe(27);
    expect(new Set([...f.down, ...f.up, f.tens, f.stock].flat()).size).toBe(52);
  });
  it('vänder tiokortens ordning när laget väljer vänster, bara en gång', () => {
    const r = round(field({ dir: null }));
    E.apply(r, 0, { k: 'dir', dir: 'left' });
    expect(r.fields[0]!.tens).toEqual([c(H, 9), c(H, 5)]);
    expect(E.apply(r, 0, { k: 'dir', dir: 'right' }).ok).toBe(false);
  });
});

describe('egna fältet', () => {
  it('bygger nedåt i varannan färg', () => {
    const f = field({ tens: [c(H, 5), c(H, 10)] });
    const r = round(f);
    expect(E.apply(r, 0, { k: 'play', src: { z: 'ten', card: c(H, 10) }, dst: { z: 'col', c: 0 } }).ok).toBe(false);
    expect(E.apply(r, 0, { k: 'play', src: { z: 'ten', card: c(H, 10) }, dst: { z: 'col', c: 4 } }).ok).toBe(true);
    expect(f.up[4]).toEqual([c(S, 11), c(H, 10)]);
  });
  it('flyttar en rad och vänder kortet under', () => {
    const f = field({ down: [[c(H, 2)], [], [], [], []], up: [[c(H, 12), c(S, 11)], [c(K, 13)], [], [], []] });
    const r = round(f);
    expect(E.apply(r, 0, { k: 'play', src: { z: 'col', c: 0, card: c(H, 12) }, dst: { z: 'col', c: 1 } }).ok).toBe(true);
    expect(f.up[1]).toEqual([c(K, 13), c(H, 12), c(S, 11)]);
    expect(f.up[0]).toEqual([c(H, 2)]);
  });
  it('fyller hål med vilket kort som helst', () => {
    const r = round(field({ up: [[], [c(K, 13)], [], [], []] }));
    expect(E.apply(r, 0, { k: 'play', src: { z: 'ten', card: c(H, 9) }, dst: { z: 'col', c: 0 } }).ok).toBe(true);
  });
});

describe('gemensamma fältet', () => {
  it('börjar med ess och bygger uppåt i färg', () => {
    const r = round(field({ waste: [c(H, 3), c(S, 2), c(H, 2), c(H, 1)] }));
    const w = (card: number, dst: E.Dst) => E.apply(r, 0, { k: 'play', src: { z: 'waste', card }, dst });
    expect(w(c(H, 1), { z: 'new' }).ok).toBe(true);
    expect(w(c(H, 2), { z: 'pile', p: 0 }).ok).toBe(true);
    expect(w(c(S, 2), { z: 'pile', p: 0 }).ok).toBe(false);
    expect(r.piles).toEqual([{ suit: 0, owners: [0, 0] }]);
  });
  it('den som kommer tvåa till samma plats får tillbaka kortet', () => {
    const a = field({ tens: [c(H, 9), c(H, 2)] });
    const b = field({ tens: [c(H, 9), c(H, 2)] });
    const r = round(a, b);
    r.piles.push({ suit: 0, owners: [0] });
    const m: E.Move = { k: 'play', src: { z: 'ten', card: c(H, 2) }, dst: { z: 'pile', p: 0 } };
    expect(E.apply(r, 1, m).ok).toBe(true);
    expect(E.apply(r, 0, m)).toEqual({ ok: false, why: 'late', by: 1 });
    expect(a.tens.length).toBe(2);
  });
});

describe('bläddring', () => {
  const stock = () => [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]; // 0 vänds först
  it('vänder tre åt gången och börjar om i samma ordning', () => {
    const f = field({ stock: stock() });
    const r = round(f);
    E.apply(r, 0, { k: 'draw' });
    expect(f.waste).toEqual([0, 1, 2]);
    for (let i = 0; i < 3; i++) E.apply(r, 0, { k: 'draw' });
    expect(f.waste.length).toBe(10);
    E.apply(r, 0, { k: 'draw' });
    expect(f.stock).toEqual(stock());
    expect(f.waste).toEqual([]);
  });
  it('två, tre: två först och sedan tre, även om de två första spelats', () => {
    const f = field({ stock: stock() });
    const r = { ...round(f), stage: 1 };
    E.apply(r, 0, { k: 'draw' });
    expect(f.waste).toEqual([0, 1]);
    f.waste = [];
    E.apply(r, 0, { k: 'draw' });
    expect(f.waste).toEqual([2, 3, 4]);
  });
  it('avbrutet varv gör högens sista kort spelbart', () => {
    const f = field({ stock: stock() });
    const r = round(f);
    E.apply(r, 0, { k: 'draw' });
    E.apply(r, 0, { k: 'flip' });
    expect(f.waste.at(-1)).toBe(9);
    E.apply(r, 0, { k: 'draw' });
    expect(f.stock).toEqual(stock());
  });
  it('räknar ut vilka kort som går att nå', () => {
    const r = round(field({ stock: stock() }));
    expect(E.reachable(r, 0).sort((a, b) => a - b)).toEqual([2, 5, 8, 9]);
  });
});

describe('när alla fastnar', () => {
  const dead = () => field({ up: [[c(S, 13)], [c(K, 13)], [c(H, 13)], [c(R, 13)], [c(S, 7)]] });
  it('nekar den som fortfarande kan lägga', () => {
    const r = round(field({ tens: [c(H, 10)] }));
    expect(E.apply(r, 0, { k: 'stuck' })).toEqual({ ok: false, why: 'canplay', card: c(H, 10) });
  });
  it('byter bläddring steg för steg och slutar som död omgång', () => {
    const r = round(dead(), dead());
    for (let stage = 0; stage < 5; stage++) {
      expect(r.stage).toBe(stage);
      expect(E.apply(r, 0, { k: 'stuck' }).ok).toBe(true);
      expect(E.settle(r)).toBe(null);
      expect(E.apply(r, 1, { k: 'stuck' }).ok).toBe(true);
      expect(E.settle(r)).toEqual(stage === 4 ? { end: 'dead' } : null);
    }
    expect(E.scoreRound(r, { end: 'dead' }).map((s) => s.points)).toEqual([0, 0]);
  });
  it('väcker ett lag som kan spela igen', () => {
    const r = round(dead(), dead());
    E.apply(r, 0, { k: 'stuck' });
    r.piles.push({ suit: 0, owners: [1, 1, 1, 1, 1, 1, 1, 1] }); // hjärter 9 passar nu
    E.settle(r);
    expect(r.fields[0]!.stuck).toBe(false);
  });
  it('räknar frånvarande lag som fastnade', () => {
    const r = round(dead(), dead());
    E.apply(r, 0, { k: 'stuck' });
    E.settle(r, [1]);
    expect(r.stage).toBe(1);
  });
});

describe('hets och poäng', () => {
  it('avslutar rundan, fyller hål och räknar poäng', () => {
    const r = round(field({ tens: [] }), field({ up: [[], [], [c(H, 13)], [c(R, 13)], [c(S, 7)]], tens: [1, 2, 3] }));
    r.piles.push({ suit: 0, owners: [0, 1, 0] });
    const o = E.settle(r)!;
    expect(o).toEqual({ end: 'hets', team: 0 });
    expect(E.scoreRound(r, o)).toEqual([
      { team: 0, shared: 2, tens: 0, points: 2, hets: true },
      { team: 1, shared: 1, tens: 1, points: -1, hets: false },
    ]);
  });
  it('avgör matchen på poäng, sedan hets, annars omspel', () => {
    const s = (team: number, points: number, hets = false): E.Score => ({ team, points, hets, shared: 0, tens: 0 });
    expect(E.leaders([[s(0, 99), s(1, 50)]], 100, [0, 1])).toEqual([]);
    expect(E.leaders([[s(0, 100), s(1, 104)]], 100, [0, 1])).toEqual([1]);
    expect(E.leaders([[s(0, 100, true), s(1, 100)]], 100, [0, 1])).toEqual([0]);
    expect(E.leaders([[s(0, 100), s(1, 100), s(2, 90)]], 100, [0, 1, 2])).toEqual([0, 1]);
  });
});

it('spelar hela rundor utan att tappa kort eller köra fast', () => {
  const ends = { hets: 0, dead: 0 };
  for (let seed = 0; seed < 300; seed++) {
    const rnd = rng(seed);
    const teams = [0, 1, 2, 3].slice(0, 2 + (seed % 3));
    const r = E.newRound(teams, rnd);
    let o: E.Outcome = null;
    let n = 0;
    while (!o) {
      expect(++n).toBeLessThan(20000);
      const t = teams[Math.floor(rnd() * teams.length)];
      const f = r.fields[t]!;
      if (f.stuck) continue;
      const m: E.Move = E.readyMoves(r, t)[0] ?? (E.findMove(r, t) ? { k: 'draw' } : { k: 'stuck' });
      expect(E.apply(r, t, m).ok).toBe(true);
      o = E.settle(r);
      for (const u of teams) {
        const g = r.fields[u]!;
        const own = [...g.down, ...g.up, g.tens, g.stock, g.waste].flat().length;
        expect(own + E.sharedCount(r, u)).toBe(52);
      }
    }
    ends[o.end]++;
  }
  expect(ends.hets).toBeGreaterThan(200);
  console.log(ends);
}, 60000);
