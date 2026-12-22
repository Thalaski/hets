import type { Field, Move, Outcome, Pile, Result, Score } from './engine';

export const MAX_PLAYERS = 8;
export type Phase = 'lobby' | 'setup' | 'count' | 'play' | 'end' | 'match';

export interface PlayerInfo {
  id: string;
  name: string;
  team: number | null;
  bot: boolean;
  on: boolean;
}

/** Det alla får veta om ett lag under en runda. */
export interface TeamPublic {
  tens: number;
  stuck: boolean;
  ready: boolean;
}

/** Det en spelare får se. Andra lags kort skickas aldrig ut. */
export interface View {
  you: string;
  host: string;
  phase: Phase;
  players: PlayerInfo[];
  target: number;
  pace: Pace;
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
  | { c: 'start' }
  | { c: 'abort' }
  | { c: 'lobby' };

export type ToHost = { t: 'join'; secret: string; name: string } | { t: 'cmd'; seq: number; cmd: Cmd };
export type ToClient =
  | { t: 'state'; v: View; ack: number; res?: { seq: number; r: Result } }
  | { t: 'no'; why: 'full' | 'kicked' };
