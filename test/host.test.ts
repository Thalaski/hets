import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Client } from '../src/client';
import * as E from '../src/engine';
import { Host } from '../src/host';
import type { ToClient, ToHost, View } from '../src/protocol';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** Värd och klienter ihopkopplade med köer, så att testet styr när något kommer fram. */
function setup(names: string[]) {
  const up: [string, ToHost][] = [];
  const down: [string, ToClient][] = [];
  const events: Record<string, any[]> = {};
  let saved = '';
  const host = new Host('hemlig-' + names[0], (c, m) => down.push([c, structuredClone(m)]), (j) => (saved = j));
  const clients = Object.fromEntries(
    names.map((n) => [n, new Client((m) => up.push([n, structuredClone(m)]), (e) => (events[n] ??= []).push(e))]),
  );
  const flushUp = () => { while (up.length) host.receive(...up.shift()!); };
  const flushDown = () => { while (down.length) { const [c, m] = down.shift()!; clients[c]?.receive(m); } };
  const flush = () => { flushUp(); flushDown(); };
  names.forEach((n) => clients[n].join('hemlig-' + n, n));
  flush();
  return { host, clients, events, up, down, flush, flushUp, flushDown, saved: () => saved };
}

it('lobby, start, riktningsval och nedräkning', () => {
  const g = setup(['A', 'B']);
  expect(g.clients.B.view!.players.map((p) => [p.name, p.team])).toEqual([['A', 0], ['B', 1]]);
  g.clients.B.cmd({ c: 'start' }); // bara värden får starta
  g.flush();
  expect(g.clients.B.view!.phase).toBe('lobby');
  g.clients.A.cmd({ c: 'start' });
  g.flush();
  expect(g.clients.B.view!.phase).toBe('setup');
  g.clients.A.move({ k: 'dir', dir: 'left' });
  g.clients.B.move({ k: 'dir', dir: 'right' });
  g.flush();
  expect(g.clients.A.view!.phase).toBe('count');
  vi.advanceTimersByTime(3000);
  g.flush();
  expect(g.clients.A.view!.phase).toBe('play');
});

function playing(names: string[]) {
  const g = setup(names);
  g.clients.A.cmd({ c: 'start' });
  g.flush();
  names.forEach((n) => g.clients[n].move({ k: 'dir', dir: 'right' }));
  g.flush();
  vi.advanceTimersByTime(3000);
  g.flush();
  return g;
}

it('visar egna drag direkt och låter värden avgöra en krock', () => {
  const g = playing(['A', 'B']);
  const round = (g.host as any).s.round as E.Round;
  round.piles.push({ suit: 0, owners: [0] });
  for (const t of [0, 1]) round.fields[t]!.waste.push(1); // hjärter två hos båda
  (g.host as any).changed();
  g.flush();
  const m: E.Move = { k: 'play', src: { z: 'waste', card: 1 }, dst: { z: 'pile', p: 0 } };
  g.clients.B.move(m);
  g.clients.A.move(m);
  expect(g.clients.A.view!.piles[0].owners).toEqual([0, 0]);
  expect(g.clients.B.view!.piles[0].owners).toEqual([0, 1]);
  g.flush(); // B:s drag kom fram först
  expect(g.clients.A.view!.piles[0].owners).toEqual([0, 1]);
  expect(g.clients.A.view!.field!.waste.at(-1)).toBe(1);
  expect(g.events.A.at(-1)).toEqual({ e: 'reject', r: { ok: false, why: 'late', by: 1 } });
});

it('visar andra lags öppna kort men aldrig de dolda', () => {
  const g = playing(['A', 'B']);
  const v = g.clients.B.view as View;
  expect(v.field).toEqual((g.host as any).s.round.fields[1]);
  const f = (g.host as any).s.round.fields[0] as E.Field;
  const pub = v.pub[0]!;
  expect(pub.up).toEqual(f.up);
  expect(pub.tenCards).toEqual(f.tens);
  expect(pub.down).toEqual([0, 1, 2, 3, 4]);
  expect(Object.keys(pub).sort()).toEqual(['down', 'ready', 'stuck', 'tenCards', 'tens', 'up', 'waste']);
  const shown = [...pub.up.flat(), ...pub.tenCards];
  expect([...f.down.flat(), ...f.stock].some((c) => shown.includes(c))).toBe(false);
});

it('två spelare i samma lag delar kort', () => {
  const g = setup(['A', 'B', 'C']);
  g.clients.C.cmd({ c: 'team', team: 0 });
  g.clients.A.cmd({ c: 'start' });
  g.flush();
  expect(g.clients.C.view!.field).toEqual(g.clients.A.view!.field);
  expect(g.clients.C.view!.names).toEqual({ 0: 'A & C', 1: 'B' });
});

it('släpper in en spelare igen med samma kort, även efter att värden laddat om', () => {
  const g = playing(['A', 'B']);
  const before = g.clients.B.view!.field;
  g.host.disconnect('B');
  g.flush();
  expect(g.clients.A.view!.players[1].on).toBe(false);
  g.host.close();
  const out: [string, ToClient][] = [];
  const host2 = new Host('x', (c, m) => out.push([c, structuredClone(m)]), undefined, g.saved());
  host2.receive('ny', { t: 'join', secret: 'hemlig-B', name: 'B' });
  const m = out.at(-1)![1] as Extract<ToClient, { t: 'state' }>;
  expect(m.v.field).toEqual(before);
  host2.close();
});

it('räknar ned tre sekunder när alla har fastnat', () => {
  const g = playing(['A', 'B']);
  const round = (g.host as any).s.round as E.Round;
  for (const f of round.fields)
    Object.assign(f!, { up: [[38], [51], [12], [25], [32]], down: [[], [], [], [], []], tens: [4, 8], stock: [], waste: [] });
  (g.host as any).changed();
  g.flush();
  g.clients.A.move({ k: 'stuck' });
  g.flush();
  expect(g.clients.A.view!.phase).toBe('play');
  g.clients.B.move({ k: 'stuck' });
  g.flush();
  expect([g.clients.A.view!.phase, g.clients.A.view!.stage]).toEqual(['count', 1]);
  vi.advanceTimersByTime(2900);
  g.flush();
  expect(g.clients.A.view!.phase).toBe('count');
  // Laddar värden om mitt i ska rundan fortsätta, inte börja om med riktningsvalet.
  const again = new Host('x', () => {}, undefined, g.saved());
  expect((again as any).s.phase).toBe('play');
  again.close();
  vi.advanceTimersByTime(100);
  g.flush();
  expect(g.clients.A.view!.phase).toBe('play');
});

it('handikapp: värden väljer antal tiokort per lag', () => {
  const g = setup(['A', 'B', 'C']);
  g.clients.B.cmd({ c: 'tens', team: 1, n: 5 }); // bara värden får ändra
  g.clients.A.cmd({ c: 'tens', team: 0, n: 15 });
  g.clients.A.cmd({ c: 'tens', team: 2, n: 7 });
  g.clients.A.cmd({ c: 'tens', team: 1, n: 99 });
  g.flush();
  expect(g.clients.B.view!.tens).toEqual({ 0: 15, 2: 7 });
  g.host.disconnect('C'); // ett tomt lag lämnar inget handikapp efter sig
  g.clients.A.cmd({ c: 'start' });
  g.flush();
  expect(g.clients.B.view!.tens).toEqual({ 0: 15 });
  expect(g.clients.B.view!.pub.map((p) => p!.tens)).toEqual([15, 10]);
  const f = g.clients.A.view!.field!;
  expect([f.tens.length, f.stock.length]).toEqual([15, 22]);
});

it('tål skräp från nätet', () => {
  const g = playing(['A', 'B']);
  const junk: any[] = [null, 1, {}, { t: 'cmd' }, { t: 'cmd', seq: 1e6, cmd: null }];
  const cmds: any[] = [{}, { c: 'move', round: 1 }, { c: 'move', round: 1, m: { k: 'play' } },
    { c: 'move', round: 1, m: { k: 'play', src: { z: 'col', c: 99, card: 1 }, dst: { z: 'col', c: -1 } } },
    { c: 'move', round: 1, m: { k: 'play', src: { z: 'waste' }, dst: { z: 'pile', p: 'x' } } }, { c: 'team', team: 1e9 }];
  junk.forEach((j) => g.host.receive('B', j));
  cmds.forEach((cmd, i) => g.host.receive('B', { t: 'cmd', seq: 2e6 + i, cmd }));
  g.flush();
  expect(g.clients.B.view!.phase).toBe('play');
});

it('datorspelare spelar en hel match till målet', () => {
  const g = setup(['A']);
  for (let i = 0; i < 3; i++) g.clients.A.cmd({ c: 'bot' });
  g.clients.A.cmd({ c: 'target', n: 30 });
  g.clients.A.cmd({ c: 'pace', pace: 'snabb' });
  g.clients.A.cmd({ c: 'start' });
  g.flush();
  let rounds = 0;
  while (g.clients.A.view!.phase !== 'match' && rounds++ < 60) {
    g.clients.A.move({ k: 'dir', dir: 'right' });
    g.flush();
    for (let i = 0; i < 4000 && !['end', 'match'].includes(g.clients.A.view!.phase); i++) {
      vi.advanceTimersByTime(500);
      g.flush();
      const v = g.clients.A.view!;
      if (v.phase === 'play' && !v.field!.stuck) {
        const r: E.Round = { stage: v.stage, piles: v.piles, fields: [v.field] };
        g.clients.A.move(E.readyMoves(r, 0)[0] ?? (E.findMove(r, 0) ? { k: 'draw' } : { k: 'stuck' }));
        g.flush();
      }
    }
    if (g.clients.A.view!.phase === 'end') { g.clients.A.cmd({ c: 'start' }); g.flush(); }
  }
  const v = g.clients.A.view!;
  expect(v.phase).toBe('match');
  expect(v.leaders.length).toBe(1);
  expect(E.totals(v.history).get(v.leaders[0])!.points).toBeGreaterThanOrEqual(30);
});
