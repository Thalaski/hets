import type { Card, Field, Move, Outcome, Pile, Result, Score } from './engine';

export const MAX_PLAYERS = 8;
export type Phase = 'lobby' | 'setup' | 'count' | 'play' | 'end' | 'match';

export interface PlayerInfo {
  id: string;
  name: string;
  team: number | null;
  bot: boolean;
  on: boolean;
}

/** Det alla ser av ett lag under en runda, som när man sitter runt samma bord. */
export interface TeamPublic {
  tens: number;
  stuck: boolean;
  ready: boolean;
  /** Tiokorten ligger öppet. Nästa kort att spela ligger sist. */
  tenCards: Card[];
  up: Card[][];
  /** Antal dolda kort i varje hög. */
  down: number[];
  /** Översta uppvända kortet ur bläddringshögen. */
  waste: Card | null;
}

export const teamPublic = (f: Field): TeamPublic => ({
  tens: f.tens.length,
  stuck: f.stuck,
  ready: !!f.dir,
  tenCards: f.tens,
  up: f.up,
  down: f.down.map((d) => d.length),
  waste: f.waste.at(-1) ?? null,
});

/** Det en spelare får se. Andra lags dolda kort skickas aldrig ut. */
export interface View {
  you: string;
  host: string;
  phase: Phase;
  players: PlayerInfo[];
  target: number;
  pace: Pace;
  /** Lag som börjar med ett annat antal tiokort än tio. */
  tens: Record<number, number>;
  teams: number[];
  names: Record<number, string>;
  roundNo: number;
  history: Score[][];
  outcome: Outcome;
  /** Lag som spelar omspel, eller matchens vinnare när phase är 'match'. */
  leaders: number[];
  /** Millisekunder kvar av nedräkningen när meddelandet skickades. */
  goIn: number;
  stage: number;
  piles: Pile[];
  pub: (TeamPublic | null)[];
  field: Field | null;
}

export type Pace = 'lugn' | 'vanlig' | 'snabb';

export type Cmd =
  | { c: 'move'; round: number; m: Move }
  | { c: 'team'; team: number }
  | { c: 'leave' }
  // Bara värden:
  | { c: 'bot' }
  | { c: 'kick'; id: string }
  | { c: 'target'; n: number }
  | { c: 'pace'; pace: Pace }
  | { c: 'tens'; team: number; n: number }
  | { c: 'start' }
  | { c: 'abort' }
  | { c: 'lobby' };

export type ToHost = { t: 'join'; secret: string; name: string } | { t: 'cmd'; seq: number; cmd: Cmd };
export type ToClient =
  | { t: 'state'; v: View; ack: number; res?: { seq: number; r: Result } }
  | { t: 'no'; why: 'full' | 'kicked' };
