/** Regelmotorn för Hets. Ren logik: inget nätverk, ingen DOM, ingen klocka. */

/** Kort 0..51. Färg = c / 13 (hjärter, ruter, spader, klöver), valör 1..13. */
export type Card = number;
export const suitOf = (c: Card) => Math.floor(c / 13);
export const rankOf = (c: Card) => (c % 13) + 1;
export const isRed = (c: Card) => suitOf(c) < 2;

/** Antal kort per vändning: [första i varvet, resten]. Nästa steg när alla fastnat. */
export const STAGES: readonly (readonly [number, number])[] = [
  [3, 3],
  [2, 3],
  [2, 2],
  [1, 2],
  [1, 1],
];
export const STAGE_NAMES = ['Tre, tre', 'Två, tre', 'Två, två', 'Ett, två', 'Ett, ett'];

export interface Field {
  down: Card[][];
  up: Card[][];
  /** Tiokortshögen, nästa kort att spela ligger sist. */
  tens: Card[];
  /** Bläddringshögen, nästa kort att vända ligger sist. */
  stock: Card[];
  /** Uppvända kort, spelbart kort ligger sist. */
  waste: Card[];
  /** Har varvets första vändning gjorts? */
  drawn: boolean;
  stuck: boolean;
  dir: 'left' | 'right' | null;
}

/** En hög i det gemensamma fältet. owners[i] är laget som lade valör i + 1. */
export interface Pile {
  suit: number;
  owners: number[];
}

export interface Round {
  stage: number;
  piles: Pile[];
  /** Index = lagets nummer. null = laget spelar inte rundan. */
  fields: (Field | null)[];
}

export type Src =
  | { z: 'ten'; card: Card }
  | { z: 'waste'; card: Card }
  | { z: 'col'; c: number; card: Card };
export type Dst = { z: 'col'; c: number } | { z: 'pile'; p: number } | { z: 'new' };
export type Move =
  | { k: 'draw' }
  | { k: 'flip' }
  | { k: 'stuck' }
  | { k: 'dir'; dir: 'left' | 'right' }
  | { k: 'play'; src: Src; dst: Dst };
export type PlayMove = Extract<Move, { k: 'play' }>;

export type Result =
  | { ok: true }
  | { ok: false; why: 'illegal' }
  /** Någon annan hann först till samma plats. */
  | { ok: false; why: 'late'; by: number }
  /** Laget påstod sig ha fastnat men kan fortfarande lägga. */
  | { ok: false; why: 'canplay'; card: Card };

const ILLEGAL: Result = { ok: false, why: 'illegal' };
const OK: Result = { ok: true };
const last = <T>(a: readonly T[]): T | undefined => a[a.length - 1];

export function shuffled(rnd: () => number): Card[] {
  const d = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

/** Antal tiokort. Färre är ett försprång, fler ett handikapp. Resten hamnar i bläddringshögen. */
export const TENS = { normal: 10, min: 3, max: 15 };

export function deal(rnd: () => number, tenCount = TENS.normal): Field {
  const d = shuffled(rnd);
  const down: Card[][] = [];
  const up: Card[][] = [];
  for (let i = 0; i < 5; i++) {
    down.push(d.splice(0, i)); // 1, 2, 3, 4, 5 kort från vänster
    up.push(d.splice(0, 1));
  }
  const tens = d.splice(0, tenCount);
  return { down, up, tens, stock: d, waste: [], drawn: false, stuck: false, dir: null };
}

export function newRound(teams: readonly number[], rnd: () => number, tens: Record<number, number> = {}): Round {
  const fields: (Field | null)[] = [];
  for (let i = 0; i <= Math.max(...teams); i++) fields.push(teams.includes(i) ? deal(rnd, tens[i]) : null);
  return { stage: 0, piles: [], fields };
}

/** Får kortet läggas på toppen av spelfältets hög? Tomt hål tar vilket kort som helst. */
export function fitsColumn(f: Field, c: number, card: Card): boolean {
  const top = last(f.up[c]);
  if (top === undefined) return f.down[c].length === 0;
  return isRed(top) !== isRed(card) && rankOf(top) === rankOf(card) + 1;
}

export function sharedTarget(r: Round, card: Card): Dst | null {
  if (rankOf(card) === 1) return { z: 'new' };
  const p = r.piles.findIndex((x) => x.suit === suitOf(card) && x.owners.length === rankOf(card) - 1);
  return p < 0 ? null : { z: 'pile', p };
}

function regather(f: Field) {
  f.stock = [...f.waste, ...f.stock.slice().reverse()].reverse();
  f.waste = [];
  f.drawn = false;
}

/** Utför ett drag för ett lag. Ändrar rundan bara om draget är giltigt. */
export function apply(r: Round, team: number, m: Move): Result {
  const f = r.fields[team];
  if (!f || !m || typeof m !== 'object') return ILLEGAL;
  switch (m.k) {
    case 'dir':
      if (f.dir || (m.dir !== 'left' && m.dir !== 'right')) return ILLEGAL;
      f.dir = m.dir;
      if (m.dir === 'left') f.tens.reverse();
      return OK;
    case 'draw': {
      if (!f.stock.length) {
        if (!f.waste.length) return ILLEGAL;
        regather(f);
        return OK;
      }
      const n = STAGES[r.stage][f.drawn ? 1 : 0];
      for (let i = 0; i < n && f.stock.length; i++) f.waste.push(f.stock.pop()!);
      f.drawn = true;
      return OK;
    }
    case 'flip':
      // Avbryt varvet: resten vänds upp, så att högens sista kort blir spelbart.
      if (!f.stock.length) return ILLEGAL;
      while (f.stock.length) f.waste.push(f.stock.pop()!);
      return OK;
    case 'stuck': {
      if (f.stuck) return ILLEGAL;
      const can = findMove(r, team);
      if (can) return { ok: false, why: 'canplay', card: can.src.card };
      f.stuck = true;
      return OK;
    }
    case 'play':
      return play(r, f, team, m);
    default:
      return ILLEGAL;
  }
}

function play(r: Round, f: Field, team: number, m: PlayMove): Result {
  const { src, dst } = m;
  if (!src || !dst) return ILLEGAL;
  const card = src.card;

  // Hitta korten som flyttas.
  let run = 1;
  if (src.z === 'ten') {
    if (last(f.tens) !== card) return ILLEGAL;
  } else if (src.z === 'waste') {
    if (last(f.waste) !== card) return ILLEGAL;
  } else if (src.z === 'col') {
    const up = f.up[src.c];
    const i = up ? up.indexOf(card) : -1;
    if (i < 0) return ILLEGAL;
    run = up.length - i;
  } else return ILLEGAL;

  // Kontrollera målet.
  if (dst.z === 'col') {
    if (!f.up[dst.c] || (src.z === 'col' && src.c === dst.c)) return ILLEGAL;
    if (!fitsColumn(f, dst.c, card)) return ILLEGAL;
  } else if (dst.z === 'pile') {
    const p = r.piles[dst.p];
    if (!p || run !== 1 || p.suit !== suitOf(card)) return ILLEGAL;
    const by = p.owners[rankOf(card) - 1];
    if (by !== undefined) return { ok: false, why: 'late', by };
    if (p.owners.length !== rankOf(card) - 1) return ILLEGAL;
  } else if (dst.z === 'new') {
    if (run !== 1 || rankOf(card) !== 1) return ILLEGAL;
  } else return ILLEGAL;

  // Flytta.
  let moved: Card[];
  if (src.z === 'ten') moved = [f.tens.pop()!];
  else if (src.z === 'waste') moved = [f.waste.pop()!];
  else {
    moved = f.up[src.c].splice(-run);
    if (!f.up[src.c].length && f.down[src.c].length) f.up[src.c].push(f.down[src.c].pop()!);
  }
  if (dst.z === 'col') f.up[dst.c].push(...moved);
  else if (dst.z === 'pile') r.piles[dst.p].owners.push(team);
  else r.piles.push({ suit: suitOf(card), owners: [team] });
  f.stuck = false;
  return OK;
}

/** Drag som går att göra nu och som för spelet framåt, bäst först. */
export function readyMoves(r: Round, team: number): PlayMove[] {
  const f = r.fields[team];
  if (!f) return [];
  const out: PlayMove[] = [];
  const add = (src: Src, dst: Dst | null) => dst && out.push({ k: 'play', src, dst });
  const cols = [0, 1, 2, 3, 4];
  const hole = cols.find((c) => !f.up[c].length && !f.down[c].length);
  const ten = last(f.tens);
  const waste = last(f.waste);

  if (ten !== undefined) {
    const src: Src = { z: 'ten', card: ten };
    add(src, sharedTarget(r, ten));
    for (const c of cols) if (c !== hole && fitsColumn(f, c, ten)) add(src, { z: 'col', c });
    if (hole !== undefined) add(src, { z: 'col', c: hole });
  }
  for (const c of cols) {
    const top = last(f.up[c]);
    if (top !== undefined) add({ z: 'col', c, card: top }, sharedTarget(r, top));
  }
  // Flytta en hel uppvänd rad till en annan hög: vänder ett kort eller skapar ett hål.
  for (const c of cols) {
    const base = f.up[c][0];
    if (base === undefined) continue;
    for (const d of cols)
      if (d !== c && f.up[d].length && fitsColumn(f, d, base)) add({ z: 'col', c, card: base }, { z: 'col', c: d });
  }
  if (waste !== undefined) {
    const src: Src = { z: 'waste', card: waste };
    add(src, sharedTarget(r, waste));
    for (const c of cols) if (fitsColumn(f, c, waste)) add(src, { z: 'col', c });
  }
  return out;
}

/** Kort som går att nå genom att bläddra vidare eller börja om varvet, utan att spela något. */
export function reachable(r: Round, team: number): Card[] {
  const f = r.fields[team]!;
  const [first, rest] = STAGES[r.stage];
  const out = new Set<Card>();
  const walk = (cards: Card[], drawn: boolean) => {
    for (let i = -1, d = drawn; i < cards.length - 1; d = true) {
      i = Math.min(i + (d ? rest : first), cards.length - 1);
      out.add(cards[i]);
    }
  };
  const stock = f.stock.slice().reverse();
  walk(stock, f.drawn);
  walk([...f.waste, ...stock], false);
  return [...out];
}

/** Något drag laget kan göra, nu eller längre fram i bläddringen. null = har fastnat. */
export function findMove(r: Round, team: number): PlayMove | null {
  const now = readyMoves(r, team)[0];
  if (now) return now;
  const f = r.fields[team];
  if (!f) return null;
  for (const card of reachable(r, team)) {
    const src: Src = { z: 'waste', card };
    const dst = sharedTarget(r, card);
    if (dst) return { k: 'play', src, dst };
    for (let c = 0; c < 5; c++) if (fitsColumn(f, c, card)) return { k: 'play', src, dst: { z: 'col', c } };
  }
  return null;
}

export type Outcome = { end: 'hets'; team: number } | { end: 'dead' } | null;

/**
 * Körs av värden efter varje drag. Väcker lag som kan spela igen, byter
 * bläddring när alla fastnat och avgör om rundan är slut.
 * absent = lag utan närvarande spelare, som räknas som fastnade.
 */
export function settle(r: Round, absent: readonly number[] = []): Outcome {
  const live = r.fields.flatMap((f, t) => (f ? [t] : []));
  const hets = live.find((t) => r.fields[t]!.tens.length === 0);
  if (hets !== undefined) {
    // De andra får täcka hål med tiokort, men inte bygga vidare.
    for (const t of live) {
      const f = r.fields[t]!;
      for (let c = 0; c < 5; c++)
        if (!f.up[c].length && !f.down[c].length && f.tens.length) f.up[c].push(f.tens.pop()!);
    }
    return { end: 'hets', team: hets };
  }
  for (const t of live) {
    const f = r.fields[t]!;
    if (f.stuck && findMove(r, t)) f.stuck = false;
  }
  if (live.every((t) => absent.includes(t))) return null;
  if (!live.every((t) => r.fields[t]!.stuck || absent.includes(t))) return null;
  if (r.stage === STAGES.length - 1) return { end: 'dead' };
  r.stage++;
  for (const t of live) {
    r.fields[t]!.stuck = false;
    regather(r.fields[t]!);
  }
  return null;
}

export interface Score {
  team: number;
  shared: number;
  tens: number;
  points: number;
  hets: boolean;
}

export function sharedCount(r: Round, team: number): number {
  return r.piles.reduce((n, p) => n + p.owners.filter((o) => o === team).length, 0);
}

/** +1 per kort i gemensamma fältet, -2 per kvarvarande tiokort. Död omgång ger 0. */
export function scoreRound(r: Round, o: NonNullable<Outcome>): Score[] {
  return r.fields.flatMap((f, team) => {
    if (!f) return [];
    const shared = sharedCount(r, team);
    const tens = f.tens.length;
    return [{ team, shared, tens, points: o.end === 'dead' ? 0 : shared - 2 * tens, hets: o.end === 'hets' && o.team === team }];
  });
}

export function totals(history: readonly Score[][]): Map<number, { points: number; hets: number }> {
  const m = new Map<number, { points: number; hets: number }>();
  for (const s of history.flat()) {
    const x = m.get(s.team) ?? { points: 0, hets: 0 };
    m.set(s.team, { points: x.points + s.points, hets: x.hets + (s.hets ? 1 : 0) });
  }
  return m;
}

/**
 * Lagen som leder när matchen kan avgöras. [] = ingen har nått målet,
 * ett lag = vinnaren, flera = omspel mellan dem.
 */
export function leaders(history: readonly Score[][], target: number, among: readonly number[]): number[] {
  const all = totals(history);
  const t = among.map((team) => ({ team, ...(all.get(team) ?? { points: 0, hets: 0 }) }));
  const best = Math.max(...t.map((x) => x.points));
  if (best < target) return [];
  const top = t.filter((x) => x.points === best);
  const hets = Math.max(...top.map((x) => x.hets));
  return top.filter((x) => x.hets === hets).map((x) => x.team);
}
