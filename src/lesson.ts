import { Client, type ClientEvent } from './client';
import type { Step } from './coach';
import * as E from './engine';
import { teamPublic, type View } from './protocol';
import type { Session } from './session';

const H = 0;
const R = 13;
const S = 26;
const K = 39;
const card = (suit: number, rank: number) => suit + rank - 1;

const HEART_A = card(H, 1);
const HEART_2 = card(H, 2);
const HEART_3 = card(H, 3);
const HEART_10 = card(H, 10);
const DIAMOND_Q = card(R, 12);
const SPADE_J = card(S, 11);
const CLUB_9 = card(K, 9);
const CLUB_K = card(K, 13);
const RIVAL = 'Sture';

/** Lägger ut en hel kortlek där de namngivna korten hamnar på bestämda platser. */
function field(up: E.Card[], under: (E.Card | null)[], tens: (E.Card | null)[], stockTop: E.Card[], waste: E.Card[]): E.Field {
  const used = new Set([...up, ...under, ...tens, ...stockTop, ...waste]);
  const rest = Array.from({ length: 52 }, (_, i) => (i * 23 + 7) % 52).filter((c) => !used.has(c));
  const take = (c: E.Card | null) => c ?? rest.pop()!;
  const down = up.map((_, i) => Array.from({ length: i }, (_, k) => take(k === i - 1 ? under[i] : null)));
  return {
    down, up: up.map((c) => [c]), tens: tens.map(take), waste,
    stock: [...rest, ...stockTop.slice().reverse()], drawn: false, stuck: false, dir: 'right',
  };
}

const plays = (from: E.Src['z'], c: E.Card, to: 'col' | 'shared', col?: number) => (m: E.Move) =>
  m.k === 'play' && m.src.z === from && m.src.card === c &&
  (to === 'col' ? m.dst.z === 'col' && (col === undefined || m.dst.c === col) : m.dst.z !== 'col');

/** Ett steg som väntar på ett visst drag. before körs när steget visas. */
type LessonStep = Step & { want?: (m: E.Move) => boolean; before?: (r: E.Round) => void };

const none = [null, null, null, null];
const STEPS: LessonStep[] = [
  { at: ['tens'], title: 'Bli av med tiokorten', go: 'Nästa', text: 'Den som först spelar ut sina tio tiokort ropar hets och avslutar rundan. De spelas i ordning, från höger. Inför varje runda väljer du själv håll.' },
  { at: ['ten', 'col:1'], title: 'Bygg i dina högar', text: 'Högarna byggs nedåt i varannan röd och svart. Hjärter tio passar på spader knekt. Dra dit den, eller tryck på tian och sedan på knekten.', want: plays('ten', HEART_10, 'col', 1) },
  { at: ['shared', 'col:0'], title: 'Ess ska ut', text: 'I det gemensamma fältet lägger alla spelare. Högarna där börjar med ess. Tryck på hjärter ess så går det ut.', want: plays('col', HEART_A, 'shared') },
  { at: ['ten', 'col:0'], title: 'Fyll hålet', text: 'Ett hål får fyllas med vilket kort som helst. Passa på att bli av med ett tiokort: lägg klöver kung i hålet.', want: plays('ten', CLUB_K, 'col', 0) },
  { at: ['stock', 'waste'], title: 'Bläddra', text: 'Tryck på bläddringshögen. Du vänder tre kort, och det översta går att spela.', want: (m) => m.k === 'draw' },
  { at: ['shared', 'waste'], title: 'Bygg uppåt i samma färg', text: 'Hjärter två passar på hjärter ess i det gemensamma fältet. Tryck på den.', want: plays('waste', HEART_2, 'shared') },
  { at: ['col:1', 'col:2'], title: 'Vänd fram nya kort', text: 'Flytta klöver nio till hjärter tio, så vänds kortet under. Ligger det fler kort på följer hela raden med.', want: plays('col', CLUB_9, 'col', 1) },
  { at: ['shared', 'col:2'], title: 'Nu är det bråttom', text: 'Hjärter tre! Den passar på högen med hjärter. Lägg ut den.', want: plays('col', HEART_3, 'shared') },
  { at: ['chips', 'shared'], title: 'Först på plats gäller', go: 'Nästa', text: `${RIVAL} hade också hjärter tre och hann före, så du fick tillbaka din. Håll ett öga på motspelarnas kort, så ser du vad som är på väg ut.` },
  { at: ['stuck'], title: 'Om du kör fast', go: 'Nästa', text: 'Tryck på Jag är fast när inget går att lägga, inte ens efter ett helt varv. När alla är fast ändras bläddringen så att nya kort kommer fram.' },
  { at: ['ten', 'col:0'], title: 'Sista tiokortet', text: 'Vi spolar fram. Du har ett tiokort kvar: lägg ruter dam på klöver kung.', want: plays('ten', DIAMOND_Q, 'col', 0),
    before: (r) => {
      r.fields[0]!.tens = [DIAMOND_Q];
      r.fields[1]!.tens = r.fields[1]!.tens.slice(-3);
    } },
  { at: ['chips', 'cols'], title: 'Hets!', go: 'Klar', text: `Rundan är slut. Du får 1 poäng per kort du fått ut och 2 minuspoäng per tiokort du har kvar. ${RIVAL} hade tre kvar och får 6 minus. Först till 100 vinner.` },
];

/**
 * Nybörjarrundan: ett bestämt upplägg utan nätverk och värd. Bara draget som
 * steget gäller går att göra.
 */
export class Lesson extends Client {
  readonly steps: Step[] = STEPS;
  /** Sätts av den som visar guiden. */
  advance = () => {};
  nudge = () => {};
  private round: E.Round;
  private at = 0;

  constructor(private notify: (e: ClientEvent) => void) {
    super(() => {}, notify);
    this.round = {
      stage: 0,
      piles: [],
      fields: [
        field([HEART_A, SPADE_J, CLUB_9, card(R, 4), card(S, 8)], [null, null, HEART_3, null, null],
          [DIAMOND_Q, ...none, null, null, null, CLUB_K, HEART_10], [card(K, 6), card(R, 9), HEART_2], []),
        field([card(S, 12), card(R, 7), card(K, 5), card(H, 9), card(S, 4)], [null, ...none],
          [...none, null, card(K, 10)], [], [HEART_3]),
      ],
    };
    this.show();
  }

  step(i: number) {
    this.at = i;
    if (!STEPS[i].before) return;
    STEPS[i].before!(this.round);
    this.show();
    this.notify({ e: 'view' });
  }

  override cmd() {}

  override move(m: E.Move): E.Result {
    const { want } = STEPS[this.at];
    if (!want?.(m)) {
      this.nudge();
      return { ok: false, why: 'illegal' };
    }
    // Motspelaren hinner alltid först med hjärter tre.
    if (m.k === 'play' && m.src.card === HEART_3)
      E.apply(this.round, 1, { k: 'play', src: { z: 'waste', card: HEART_3 }, dst: m.dst });
    const r = E.apply(this.round, 0, m);
    this.show();
    this.notify({ e: 'view' });
    if (r.ok || r.why === 'late') this.advance();
    return r;
  }

  private show() {
    const r = this.round;
    this.view = structuredClone<View>({
      you: 'du', host: '', phase: 'play', target: 100, pace: 'lugn', tens: {}, teams: [0, 1], names: { 0: 'Du', 1: RIVAL },
      players: [
        { id: 'du', name: 'Du', team: 0, bot: false, on: true },
        { id: 'sture', name: RIVAL, team: 1, bot: true, on: true },
      ],
      roundNo: 1, history: [], outcome: null, leaders: [], goIn: 0, stage: 0,
      piles: r.piles, pub: r.fields.map((f) => f && teamPublic(f)), field: r.fields[0],
    });
  }
}

export const lessonSession = (on: (e: ClientEvent) => void): Session & { client: Lesson } => ({
  code: null, isHost: false, link: 'ok', client: new Lesson(on), leave() {},
});
