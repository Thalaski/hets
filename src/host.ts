import * as E from './engine';
import { MAX_PLAYERS, teamPublic, type Cmd, type Pace, type Phase, type PlayerInfo, type ToClient, type ToHost, type View } from './protocol';

interface Player extends PlayerInfo {
  secret: string;
  conn: string | null;
  ack: number;
}

/** Allt som behövs för att återuppta spelet om värdens sida laddas om. */
interface Saved {
  hostSecret: string;
  phase: Phase;
  players: Player[];
  target: number;
  pace: Pace;
  tens: Record<number, number>;
  teams: number[];
  names: Record<number, string>;
  roundNo: number;
  history: E.Score[][];
  outcome: E.Outcome;
  leaders: number[];
  round: E.Round | null;
}

const COUNTDOWN = 3000;
const PACE_MS: Record<Pace, number> = { lugn: 3200, vanlig: 2000, snabb: 1100 };
const BOT_NAMES = ['Gun-Britt', 'Sture', 'Ann-Sofi', 'Holger', 'Majvor', 'Torvald', 'Siv'];

/**
 * Värden: den enda kopian av sanningen. Körs i webbläsaren hos den som skapade
 * spelet. Drag behandlas i den ordning de kommer fram, så den som är först på
 * en plats i det gemensamma fältet får den.
 */
export class Host {
  private s: Saved;
  private goAt = 0;
  private goTimer: ReturnType<typeof setTimeout> | undefined;
  private botTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private closed = false;

  constructor(
    hostSecret: string,
    private send: (conn: string, m: ToClient) => void,
    private save: (json: string) => void = () => {},
    saved?: string | null,
    private rnd: () => number = Math.random,
  ) {
    this.s = saved
      ? (JSON.parse(saved) as Saved)
      : {
          hostSecret, phase: 'lobby', players: [], target: 100, pace: 'vanlig', tens: {}, teams: [], names: {},
          roundNo: 0, history: [], outcome: null, leaders: [], round: null,
        };
    for (const p of this.s.players) if (!p.bot) Object.assign(p, { on: false, conn: null, ack: 0 });
    this.s.tens ??= {};
    // Nedräkningen före rundan börjar om. Den som följer när alla fastnat hoppas över.
    if (this.s.phase === 'count') this.s.phase = this.s.round!.stage ? 'play' : 'setup';
    if (this.s.phase === 'play') this.wakeBots();
  }

  receive(conn: string, m: ToHost) {
    if (this.closed || !m || typeof m !== 'object') return;
    if (m.t === 'join') this.join(conn, m);
    else if (m.t === 'cmd' && Number.isSafeInteger(m.seq) && m.cmd && typeof m.cmd === 'object') {
      const p = this.s.players.find((x) => x.conn === conn);
      if (!p || m.seq <= p.ack) return;
      p.ack = m.seq;
      const r = this.run(p, m.cmd);
      this.changed(p, r && !r.ok ? { seq: m.seq, r } : undefined);
    }
  }

  disconnect(conn: string) {
    const p = this.s.players.find((x) => x.conn === conn);
    if (!p) return;
    p.conn = null;
    p.on = false;
    if (this.s.phase === 'lobby') this.s.players = this.s.players.filter((x) => x !== p || this.isHost(p));
    this.changed();
  }

  close() {
    this.closed = true;
    clearTimeout(this.goTimer);
    for (const t of this.botTimers.values()) clearTimeout(t);
  }

  private isHost(p: Player) {
    return p.secret === this.s.hostSecret;
  }

  private join(conn: string, m: { secret: string; name: string }) {
    if (typeof m.secret !== 'string' || m.secret.length < 8) return;
    const name = String(m.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Spelare';
    let p = this.s.players.find((x) => !x.bot && x.secret === m.secret);
    if (!p) {
      if (this.s.players.length >= MAX_PLAYERS) return this.send(conn, { t: 'no', why: 'full' });
      p = {
        id: newId(), secret: m.secret, name, bot: false, on: true, conn, ack: 0,
        team: this.s.phase === 'lobby' ? this.freeTeam() : null,
      };
      this.s.players.push(p);
    }
    Object.assign(p, { conn, on: true, ack: 0, name });
    this.changed();
  }

  private freeTeam() {
    for (let t = 0; ; t++) if (!this.s.players.some((p) => p.team === t)) return t;
  }

  private run(p: Player, cmd: Cmd): E.Result | void {
    const s = this.s;
    switch (cmd.c) {
      case 'move':
        return cmd.round === s.roundNo && p.team !== null ? this.move(p.team, cmd.m) : { ok: false, why: 'illegal' };
      case 'team': {
        const t = cmd.team;
        if (!Number.isInteger(t) || t < 0 || t >= MAX_PLAYERS) return;
        if (s.phase === 'lobby' || (p.team === null && s.teams.includes(t))) p.team = t;
        return;
      }
      case 'leave':
        if (!this.isHost(p)) this.remove(p);
        return;
    }
    if (!this.isHost(p)) return;
    switch (cmd.c) {
      case 'bot':
        if (s.phase === 'lobby' && s.players.length < MAX_PLAYERS) {
          const name = BOT_NAMES.find((n) => !s.players.some((x) => x.name === n))!;
          s.players.push({ id: newId(), secret: '', name, bot: true, on: true, conn: null, ack: 0, team: this.freeTeam() });
        }
        return;
      case 'kick': {
        const x = s.players.find((q) => q.id === cmd.id);
        if (!x || this.isHost(x)) return;
        if (x.conn) this.send(x.conn, { t: 'no', why: 'kicked' });
        this.remove(x);
        return;
      }
      case 'target':
        if (s.phase === 'lobby' && [30, 50, 100].includes(cmd.n)) s.target = cmd.n;
        return;
      case 'pace':
        if (cmd.pace in PACE_MS) s.pace = cmd.pace;
        return;
      case 'tens': {
        const { team, n } = cmd;
        if (s.phase !== 'lobby' || !Number.isInteger(n) || n < E.TENS.min || n > E.TENS.max) return;
        if (!s.players.some((x) => x.team === team)) return;
        if (n === E.TENS.normal) delete s.tens[team];
        else s.tens[team] = n;
        return;
      }
      case 'start':
        if (s.phase === 'lobby') {
          s.teams = [...new Set(s.players.flatMap((x) => (x.team === null ? [] : [x.team])))].sort((a, b) => a - b);
          if (s.teams.length < 2) return;
          s.names = Object.fromEntries(
            s.teams.map((t) => [t, s.players.filter((x) => x.team === t).map((x) => x.name).join(' & ')]),
          );
          Object.assign(s, { history: [], roundNo: 0, leaders: [], outcome: null });
          this.deal(s.teams);
        } else if (s.phase === 'end') this.deal(s.leaders.length > 1 ? s.leaders : s.teams);
        return;
      case 'abort':
        if (s.round && ['setup', 'count', 'play'].includes(s.phase)) this.finish({ end: 'dead' });
        return;
      case 'lobby':
        if (s.phase === 'lobby') return;
        clearTimeout(this.goTimer);
        s.players = s.players.filter((x) => x.on);
        for (const x of s.players) x.team ??= this.freeTeam();
        Object.assign(s, { phase: 'lobby', round: null, history: [], outcome: null, leaders: [], roundNo: 0 });
    }
  }

  private remove(p: Player) {
    clearTimeout(this.botTimers.get(p.id));
    this.s.players = this.s.players.filter((x) => x !== p);
  }

  private deal(teams: number[]) {
    const s = this.s;
    s.round = E.newRound(teams, this.rnd, s.tens);
    s.roundNo++;
    s.outcome = null;
    s.phase = 'setup';
    for (const p of s.players)
      if (p.bot && p.team !== null) E.apply(s.round, p.team, { k: 'dir', dir: this.rnd() < 0.5 ? 'left' : 'right' });
  }

  private move(team: number, m: E.Move): E.Result {
    const { round, phase } = this.s;
    const allowed = phase === 'play' ? m?.k !== 'dir' : phase === 'setup' && m?.k === 'dir';
    return round && allowed ? E.apply(round, team, m) : { ok: false, why: 'illegal' };
  }

  /** Lag i rundan som saknar närvarande spelare. */
  private absent(): number[] {
    return (this.s.round?.fields ?? []).flatMap((f, t) =>
      f && !this.s.players.some((p) => p.team === t && p.on) ? [t] : [],
    );
  }

  private finish(o: NonNullable<E.Outcome>) {
    const s = this.s;
    clearTimeout(this.goTimer);
    const among = s.leaders.length > 1 ? s.leaders : s.teams;
    s.history.push(E.scoreRound(s.round!, o));
    s.outcome = o;
    const lead = E.leaders(s.history, s.target, among);
    s.leaders = lead;
    s.phase = lead.length === 1 ? 'match' : 'end';
  }

  /** Gemensam avslutning på varje händelse: regler, timers, sparning och utskick. */
  private changed(who?: Player, res?: { seq: number; r: E.Result }) {
    const s = this.s;
    if (s.phase === 'setup') {
      const gone = this.absent();
      if (s.round!.fields.every((f, t) => !f || f.dir || gone.includes(t)) && gone.length < s.teams.length) {
        this.countDown();
      }
    } else if (s.phase === 'play') {
      const { stage } = s.round!;
      const o = E.settle(s.round!, this.absent());
      if (o) this.finish(o);
      // Alla har fastnat och bläddringen har bytts: ge alla en chans att hinna med.
      else if (s.round!.stage !== stage) this.countDown();
    } else if (s.phase === 'lobby') {
      // Handikappet följer laget, så ett tomt lag ska inte lämna det efter sig.
      for (const t of Object.keys(s.tens)) if (!s.players.some((p) => p.team === Number(t))) delete s.tens[Number(t)];
    }
    this.save(JSON.stringify(s));
    for (const p of s.players)
      if (p.conn) this.send(p.conn, { t: 'state', v: this.view(p), ack: p.ack, ...(p === who && res ? { res } : {}) });
  }

  private countDown() {
    this.s.phase = 'count';
    this.goAt = Date.now() + COUNTDOWN;
    clearTimeout(this.goTimer);
    this.goTimer = setTimeout(() => {
      this.s.phase = 'play';
      this.wakeBots();
      this.changed();
    }, COUNTDOWN);
  }

  private view(p: Player): View {
    const s = this.s;
    const r = s.round;
    return {
      you: p.id,
      host: s.players.find((x) => this.isHost(x))?.id ?? '',
      phase: s.phase,
      players: s.players.map(({ id, name, team, bot, on }) => ({ id, name, team, bot, on })),
      target: s.target,
      pace: s.pace,
      tens: s.tens,
      teams: s.teams,
      names: s.names,
      roundNo: s.roundNo,
      history: s.history,
      outcome: s.outcome,
      leaders: s.leaders,
      goIn: s.phase === 'count' ? Math.max(0, this.goAt - Date.now()) : 0,
      stage: r?.stage ?? 0,
      piles: r?.piles ?? [],
      pub: (r?.fields ?? []).map((f) => f && teamPublic(f)),
      field: (p.team !== null && r?.fields[p.team]) || null,
    };
  }

  private wakeBots() {
    for (const p of this.s.players) if (p.bot) this.botSoon(p, 1);
  }

  private botSoon(p: Player, factor: number) {
    clearTimeout(this.botTimers.get(p.id));
    const ms = PACE_MS[this.s.pace] * factor * (0.6 + this.rnd() * 0.8);
    this.botTimers.set(p.id, setTimeout(() => this.botTurn(p), ms));
  }

  private botTurn(p: Player) {
    const { round, phase } = this.s;
    if (this.closed || phase !== 'play' || !round || p.team === null) return;
    const f = round.fields[p.team];
    if (!f) return;
    if (f.stuck) return this.botSoon(p, 1);
    const now = E.readyMoves(round, p.team)[0];
    const m: E.Move = now ?? (E.findMove(round, p.team) ? { k: 'draw' } : { k: 'stuck' });
    this.move(p.team, m);
    this.botSoon(p, now ? 1 : 0.45);
    this.changed();
  }
}

export const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
};
