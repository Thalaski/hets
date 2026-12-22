import * as E from './engine';
import type { Cmd, ToClient, ToHost, View } from './protocol';

export type ClientEvent =
  | { e: 'view' }
  | { e: 'reject'; r: Exclude<E.Result, { ok: true }> }
  | { e: 'no'; why: 'full' | 'kicked' };

/**
 * Spelarens sida. Egna drag visas direkt och skickas till värden. När svaret
 * kommer läggs obekräftade drag ovanpå värdens läge, så ett kort som kom för
 * sent glider tillbaka av sig självt.
 */
export class Client {
  view: View | null = null;
  private base: View | null = null;
  private pending: { seq: number; m: E.Move }[] = [];
  private seq = 0;

  constructor(
    private send: (m: ToHost) => void,
    private emit: (e: ClientEvent) => void,
  ) {}

  /** Anslutningen är ny: börja om numreringen. */
  reset() {
    this.seq = 0;
    this.pending = [];
  }

  join(secret: string, name: string) {
    this.reset();
    this.send({ t: 'join', secret, name });
  }

  get team(): number | null {
    return this.view?.players.find((p) => p.id === this.view!.you)?.team ?? null;
  }

  cmd(cmd: Cmd) {
    this.send({ t: 'cmd', seq: ++this.seq, cmd });
  }

  /** Gör ett drag. Returnerar motorns svar på spelarens egen bild av läget. */
  move(m: E.Move): E.Result {
    const v = this.view;
    if (!v?.field || this.team === null) return { ok: false, why: 'illegal' };
    const r = predict(v, this.team, m);
    if (!r.ok) return r;
    this.cmd({ c: 'move', round: v.roundNo, m });
    this.pending.push({ seq: this.seq, m });
    this.emit({ e: 'view' });
    return r;
  }

  receive(msg: ToClient) {
    if (msg.t === 'no') return this.emit({ e: 'no', why: msg.why });
    if (msg.t !== 'state') return;
    const prev = this.base;
    this.base = msg.v;
    const fresh = !prev || prev.roundNo !== msg.v.roundNo || !['setup', 'play'].includes(msg.v.phase);
    this.pending = fresh ? [] : this.pending.filter((p) => p.seq > msg.ack);
    this.view = structuredClone(msg.v);
    const team = this.team;
    if (team !== null) this.pending = this.pending.filter((p) => predict(this.view!, team, p.m).ok);
    this.emit({ e: 'view' });
    if (msg.res && !msg.res.r.ok) this.emit({ e: 'reject', r: msg.res.r });
  }
}

/** Kör motorn på en spelares vy, där bara det egna lagets fält är känt. */
export function asRound(v: View, team: number): E.Round {
  const fields: (E.Field | null)[] = [];
  for (let i = 0; i <= team; i++) fields.push(i === team ? v.field : null);
  return { stage: v.stage, piles: v.piles, fields };
}

function predict(v: View, team: number, m: E.Move): E.Result {
  const r = E.apply(asRound(v, team), team, m);
  const pub = v.pub[team];
  if (r.ok && pub && v.field) Object.assign(pub, { tens: v.field.tens.length, stuck: v.field.stuck, ready: !!v.field.dir });
  return r;
}
