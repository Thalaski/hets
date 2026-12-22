import * as E from './engine';
import { asRound } from './client';
import type { Session } from './session';
import { cardClass, cardName, esc, faceHtml, TEAM_COLORS } from './ui';

interface Spot {
  x: number;
  y: number;
  /** Skala relativt kortbredden i det egna fältet. */
  s: number;
  z: number;
  back?: boolean;
}
interface Rect { x: number; y: number; w: number; h: number }
interface Drag {
  src: E.Src;
  id: number;
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  moving: boolean;
  keys: string[];
}

const RATIO = 1.42;
const GAP = 7;

/** Spelbordet. Varje kort är ett element som glider till sin plats när läget ändras. */
export class Table {
  readonly el = document.createElement('div');
  private felt: HTMLElement;
  private cards = new Map<string, HTMLElement>();
  private drag: Drag | null = null;
  private sel: E.Src | null = null;
  private hint: E.Card | null = null;
  private cw = 60;
  private cols: Rect[] = [];
  private shared: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private own: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private round = -1;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private lastStage = 0;
  private ro: ResizeObserver;

  constructor(
    private s: Session,
    private onMenu: () => void,
  ) {
    this.el.className = 'table';
    this.el.innerHTML = `
      <div class="chips"></div>
      <div class="felt"></div>
      <div class="bar"><button data-a="flip">Avbryt varvet</button><span class="stage"></span><button data-a="stuck">Jag är fast</button></div>
      <div class="toast" role="status"></div>`;
    this.felt = this.el.querySelector('.felt')!;
    this.el.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
      if (a === 'menu') this.onMenu();
      if (a === 'flip') this.act({ k: 'flip' });
      if (a === 'stuck') this.act({ k: 'stuck' });
      if (a === 'left' || a === 'right') this.act({ k: 'dir', dir: a });
    });
    this.felt.addEventListener('pointerdown', this.down);
    this.felt.addEventListener('pointermove', this.moveTo);
    this.felt.addEventListener('pointerup', this.up);
    this.felt.addEventListener('pointercancel', this.cancel);
    addEventListener('keydown', this.key);
    this.ro = new ResizeObserver(() => this.render(true));
    this.ro.observe(this.felt);
  }

  destroy() {
    removeEventListener('keydown', this.key);
    this.ro.disconnect();
    clearTimeout(this.toastTimer);
    this.el.remove();
  }

  toast(text: string, kind = '') {
    const t = this.el.querySelector<HTMLElement>('.toast')!;
    t.textContent = text;
    t.className = `toast show ${kind}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (t.className = 'toast'), kind === 'big' ? 2600 : 1700);
  }

  rejected(r: Exclude<E.Result, { ok: true }>) {
    if (r.why === 'late') {
      this.toast(`${this.s.client.view?.names[r.by] ?? 'Någon'} hann före!`, 'late');
      navigator.vibrate?.(60);
    } else if (r.why === 'canplay') {
      this.hint = r.card;
      this.toast(`Du är inte fast. Du kan lägga ${cardName(r.card)}.`);
      this.render();
      setTimeout(() => {
        this.hint = null;
        this.render();
      }, 2500);
    }
  }

  private act(m: E.Move): boolean {
    const r = this.s.client.move(m);
    if (!r.ok) this.rejected(r);
    else if (this.hint !== null) {
      this.hint = null;
      this.render();
    }
    return r.ok;
  }

  // ---- Uppritning ----

  render(instant = false) {
    const v = this.s.client.view;
    const W = this.felt.clientWidth;
    const H = this.felt.clientHeight;
    if (!v || !W || !H) return;
    const me = this.s.client.team;
    const f = v.field;

    if (v.roundNo !== this.round) {
      this.round = v.roundNo;
      this.lastStage = 0;
      this.sel = null;
      this.drag = null;
      for (const el of this.cards.values()) el.remove();
      this.cards.clear();
      this.felt.replaceChildren();
    }
    if (v.stage > this.lastStage && v.phase === 'play')
      this.toast(`Alla har fastnat. Nu gäller ${E.STAGE_NAMES[v.stage].toLowerCase()}.`, 'big');
    this.lastStage = v.stage;

    this.chips();
    this.measure(W, H, v.pub.filter(Boolean).length, !!f);
    const { cw, own } = this;
    const ch = cw * RATIO;
    const spots = new Map<string, Spot>();
    const slots: { cls: string; x: number; y: number; s: number; text?: string; act?: string }[] = [];
    let slotsHtml = '';

    // Gemensamma fältet: plats för alla ess som finns i rundan.
    const n = v.pub.filter(Boolean).length * 4;
    const g = this.sharedGrid(n);
    for (let i = 0; i < n; i++) slots.push({ cls: 'pile', ...g.at(i), s: g.s });
    v.piles.forEach((p, i) => {
      const len = p.owners.length;
      for (let k = Math.max(0, len - 2); k < len; k++)
        spots.set(`${p.owners[k]}:${p.suit * 13 + k}`, { ...g.at(i), s: g.s, z: k });
    });

    // Egna fältet.
    const legal = this.legalCols();
    if (f && me !== null) {
      const top = own.y;
      const rowY = own.y + own.h - ch;
      const colH = rowY - top - 12;
      this.cols = f.up.map((up, c) => {
        const x = own.x + c * (cw + GAP);
        slots.push({ cls: `col ${legal.includes(c) ? 'legal' : ''}`, x, y: top, s: 1 });
        const dn = f.down[c].length;
        const dStep = ch * 0.1;
        const room = colH - ch - dn * dStep;
        const uStep = up.length > 1 ? Math.min(ch * 0.29, room / (up.length - 1)) : 0;
        f.down[c].forEach((card, i) => spots.set(`${me}:${card}`, { x, y: top + i * dStep, s: 1, z: i, back: true }));
        up.forEach((card, i) => spots.set(`${me}:${card}`, { x, y: top + dn * dStep + i * uStep, s: 1, z: dn + i }));
        return { x, y: top, w: cw, h: colH };
      });
      const right = own.x + own.w;
      const stockX = right - cw;
      const wasteX = stockX - cw - GAP;
      const fan = wasteX - own.x - GAP;
      const tStep = f.tens.length > 1 ? Math.min(cw * 0.5, (fan - cw) / (f.tens.length - 1)) : 0;
      f.tens.forEach((card, i) => spots.set(`${me}:${card}`, { x: own.x + i * tStep, y: rowY, s: 1, z: i }));
      f.waste.slice(-3).forEach((card, i) => spots.set(`${me}:${card}`, { x: wasteX, y: rowY, s: 1, z: i }));
      slots.push({ cls: 'waste', x: wasteX, y: rowY, s: 1 });
      slots.push({
        cls: `stock ${f.stock.length ? 'full' : ''}`, x: stockX, y: rowY, s: 1, act: 'draw',
        text: f.stock.length ? String(f.stock.length) : f.waste.length ? 'Vänd' : '',
      });
      slotsHtml = v.phase === 'setup' && !f.dir
        ? `<div class="ask" style="left:${own.x}px;width:${own.w}px;bottom:${H - rowY + 10}px"><p>Från vilket håll tar du tiokorten?</p><button data-a="left">Vänster</button><button data-a="right">Höger</button></div>`
        : '';
      this.stockAt = { x: stockX, y: rowY };
    } else this.cols = [];

    const under = slots
      .map((o) => `<div class="slot ${o.cls}" ${o.act ? `data-act="${o.act}" role="button" aria-label="Vänd kort"` : ''}
        style="width:${cw}px;height:${ch}px;--t:${me === null ? '#0000' : TEAM_COLORS[me]};transform:translate(${o.x}px,${o.y}px) scale(${o.s})">${o.text ?? ''}</div>`)
      .join('') + slotsHtml;
    let bg = this.felt.querySelector<HTMLElement>('.under');
    if (!bg) {
      bg = document.createElement('div');
      bg.className = 'under';
      this.felt.prepend(bg);
    }
    if (bg.dataset.h !== under) {
      bg.dataset.h = under;
      bg.innerHTML = under;
    }

    // Meddelanden läggs i mellanrummet ovanför nedre kortraden, där de inte skymmer något.
    this.el.style.setProperty('--toast', `${f ? H - (own.y + own.h - ch) + 58 : H / 2}px`);
    this.felt.style.setProperty('--cw', `${cw}px`);
    this.felt.style.setProperty('--ch', `${ch}px`);
    this.placeCards(spots, instant);
    this.el.querySelector('.stage')!.textContent = f ? E.STAGE_NAMES[v.stage] : '';
    const playing = v.phase === 'play' && !!f;
    this.el.querySelector<HTMLButtonElement>('[data-a=flip]')!.disabled = !playing || !f!.stock.length;
    const stuck = this.el.querySelector<HTMLButtonElement>('[data-a=stuck]')!;
    stuck.disabled = !playing || f!.stuck;
    stuck.textContent = f?.stuck ? 'Väntar på de andra' : 'Jag är fast';
    const others = v.pub.filter((p, t) => p && t !== me);
    stuck.classList.toggle('urge', playing && !f!.stuck && others.every((p) => p!.stuck));
  }

  private stockAt = { x: 0, y: 0 };

  private placeCards(spots: Map<string, Spot>, instant: boolean) {
    const v = this.s.client.view!;
    const me = this.s.client.team;
    for (const [key, el] of this.cards)
      if (!spots.has(key)) {
        el.remove();
        this.cards.delete(key);
      }
    const fresh: [HTMLElement, Spot][] = [];
    const selected = this.sel ? this.runKeys(this.sel) : [];
    for (const [key, spot] of spots) {
      const [t, c] = key.split(':').map(Number);
      let el = this.cards.get(key);
      if (!el) {
        el = document.createElement('div');
        el.dataset.key = key;
        el.style.setProperty('--t', TEAM_COLORS[t]);
        el.innerHTML = faceHtml(c);
        this.cards.set(key, el);
        this.felt.append(el);
        if (!instant) {
          // Nya kort kommer från sin ägares hög: den egna bläddringshögen eller lagets skylt.
          const from = t === me ? { ...this.stockAt, s: 1 } : this.chipSpot(t);
          if (v.phase !== 'setup' || t !== me) {
            el.style.transform = `translate(${from.x}px,${from.y}px) scale(${from.s})`;
            fresh.push([el, spot]);
          }
        }
      }
      el.className = `card ${cardClass(c)} ${spot.back ? 'back' : ''} ${spot.s < 1 ? 'inpile' : ''} ${selected.includes(key) ? 'sel' : ''} ${t === me && c === this.hint ? 'hint' : ''}`;
      if (this.drag?.moving && this.drag.keys.includes(key)) continue;
      if (!fresh.some(([x]) => x === el)) this.put(el, spot, instant);
    }
    if (fresh.length) {
      void this.felt.offsetWidth; // startläget måste ritas innan korten börjar glida
      for (const [el, spot] of fresh) this.put(el, spot, false);
    }
  }

  private put(el: HTMLElement, p: Spot, instant: boolean) {
    const tf = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${p.s.toFixed(3)})`;
    if (el.dataset.tf === tf && !el.dataset.held) {
      el.style.zIndex = String(p.z);
      return;
    }
    delete el.dataset.held;
    el.dataset.tf = tf;
    el.style.transition = instant ? 'none' : '';
    el.style.transform = tf;
    if (instant) el.style.zIndex = String(p.z);
    else {
      el.style.zIndex = String(500 + p.z);
      setTimeout(() => el.dataset.tf === tf && !el.dataset.held && (el.style.zIndex = String(p.z)), 200);
    }
  }

  private chips() {
    const v = this.s.client.view!;
    const me = this.s.client.team;
    const tot = E.totals(v.history);
    const inRound = v.pub.flatMap((p, t) => (p ? [t] : []));
    const html = inRound
      .map((t) => {
        const p = v.pub[t]!;
        const on = v.players.some((x) => x.team === t && x.on);
        const note = !on ? 'borta' : p.stuck ? 'fast' : v.phase === 'setup' ? (p.ready ? 'redo' : 'väljer') : `${tot.get(t)?.points ?? 0} p`;
        return `<div class="chip ${t === me ? 'me' : ''} ${p.tens <= 3 ? 'hot' : ''}" data-t="${t}" style="--t:${TEAM_COLORS[t]}">
          <b title="Tiokort kvar">${p.tens}</b><span><em>${esc(v.names[t] ?? '')}</em><small>${note}</small></span></div>`;
      })
      .join('');
    const box = this.el.querySelector<HTMLElement>('.chips')!;
    const full = `<div class="row ${inRound.length > 4 ? 'many' : ''}">${html}</div><button data-a="menu" aria-label="Meny"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>`;
    if (box.dataset.h !== full) {
      box.dataset.h = full;
      box.innerHTML = full;
    }
  }

  private chipSpot(t: number) {
    const chip = this.el.querySelector(`.chip[data-t="${t}"]`)?.getBoundingClientRect();
    const f = this.felt.getBoundingClientRect();
    return chip ? { x: chip.left - f.left + 6, y: chip.top - f.top, s: 0.35 } : { x: 0, y: 0, s: 0.35 };
  }

  private measure(W: number, H: number, teams: number, hasField: boolean) {
    const P = 10;
    const wide = W > H * 1.15 && W > 560;
    const fit = (w: number, h: number, share: number) => Math.min((w - 4 * GAP) / 5, (h * share) / (RATIO * 3.75), 104);
    if (!hasField) {
      this.cw = 70;
      this.shared = { x: P, y: P, w: W - 2 * P, h: H - 2 * P };
      return;
    }
    if (wide) {
      const w = Math.min(W * 0.5, 620) - P;
      this.cw = fit(w, H - 2 * P, 1);
      const ow = Math.min(w, this.cw * 5 + GAP * 4 + this.cw * 0.6);
      this.own = { x: W - P - ow, y: P, w: ow, h: Math.min(H - 2 * P, this.cw * RATIO * 5.2) };
      this.shared = { x: P, y: P, w: W - ow - P * 4, h: H - 2 * P };
    } else {
      const w = Math.min(W - 2 * P, 620);
      this.cw = fit(w, H - 2 * P, teams > 4 ? 0.62 : 0.68);
      const ow = Math.min(w, this.cw * 5 + GAP * 4 + (w > 420 ? this.cw * 0.6 : 0));
      const oh = Math.min((H - 2 * P) * 0.72, this.cw * RATIO * 4.6);
      this.own = { x: (W - ow) / 2, y: H - 4 - oh, w: ow, h: oh };
      this.shared = { x: P, y: P, w: W - 2 * P, h: H - oh - P * 2 - 8 };
    }
  }

  /** Största kortstorlek som ryms för n högar i det gemensamma fältet. */
  private sharedGrid(n: number) {
    const { x, y, w, h } = this.shared;
    let best = { s: 0, k: 1 };
    for (let k = 2; k <= n; k++) {
      const rows = Math.ceil(n / k);
      const cw = Math.min((w - (k - 1) * 6) / k, (h - (rows - 1) * 6) / rows / RATIO, this.cw * 0.96);
      if (cw / this.cw > best.s + 0.001) best = { s: cw / this.cw, k };
    }
    const { s, k } = best;
    const cw = this.cw * s;
    const rows = Math.ceil(n / k);
    const ox = x + (w - (k * cw + (k - 1) * 6)) / 2;
    const oy = y + (h - (rows * cw * RATIO + (rows - 1) * 6)) / 2;
    return { s, at: (i: number) => ({ x: ox + (i % k) * (cw + 6), y: oy + Math.floor(i / k) * (cw * RATIO + 6) }) };
  }

  // ---- Styrning ----

  private srcOf(target: EventTarget | null): E.Src | null {
    const el = (target as HTMLElement).closest<HTMLElement>('.card');
    const f = this.s.client.view?.field;
    if (!el || !f) return null;
    const [t, card] = el.dataset.key!.split(':').map(Number);
    if (t !== this.s.client.team) return null;
    if (f.tens.at(-1) === card) return { z: 'ten', card };
    if (f.waste.at(-1) === card) return { z: 'waste', card };
    const c = f.up.findIndex((u) => u.includes(card));
    return c < 0 ? null : { z: 'col', c, card };
  }

  private runKeys(src: E.Src): string[] {
    const v = this.s.client.view!;
    const up = src.z === 'col' ? v.field!.up[src.c] : [src.card];
    return up.slice(up.indexOf(src.card)).map((c) => `${this.s.client.team}:${c}`);
  }

  private legalCols(): number[] {
    const src = this.drag?.moving ? this.drag.src : this.sel;
    const f = this.s.client.view?.field;
    if (!src || !f) return [];
    return [0, 1, 2, 3, 4].filter((c) => !(src.z === 'col' && src.c === c) && E.fitsColumn(f, c, src.card));
  }

  private toShared(src: E.Src): boolean {
    if (this.runKeys(src).length !== 1) return false;
    const dst = E.sharedTarget(asRound(this.s.client.view!, this.s.client.team!), src.card);
    return !!dst && this.act({ k: 'play', src, dst });
  }

  private colAt(x: number, slack: number): number {
    return this.cols.findIndex((r) => x >= r.x - slack && x <= r.x + r.w + slack);
  }

  private down = (e: PointerEvent) => {
    const v = this.s.client.view;
    if (v?.phase !== 'play' || !v.field || this.drag || (e.target as HTMLElement).closest('button')) return;
    if ((e.target as HTMLElement).closest('[data-act=draw]')) {
      this.sel = null;
      this.act({ k: 'draw' });
      return;
    }
    const src = this.srcOf(e.target);
    if (!src) return this.tapGround(e);
    this.drag = { src, id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, moving: false, keys: this.runKeys(src) };
    this.felt.setPointerCapture(e.pointerId);
  };

  private moveTo = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    d.dx = e.clientX - d.x0;
    d.dy = e.clientY - d.y0;
    if (!d.moving) {
      if (Math.hypot(d.dx, d.dy) < 7) return;
      d.moving = true;
      this.sel = null;
      this.render();
    }
    d.keys.forEach((k, i) => {
      const el = this.cards.get(k);
      if (!el) return;
      el.dataset.held = '1';
      el.style.transition = 'none';
      el.style.zIndex = String(900 + i);
      el.style.transform = `translate(${d.dx}px, ${d.dy}px) ${el.dataset.tf ?? ''}`;
    });
  };

  private up = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    if (!d.moving) return this.tap(d.src);
    const f = this.felt.getBoundingClientRect();
    const x = e.clientX - f.left;
    const y = e.clientY - f.top;
    const inOwn = y >= this.own.y - 14 && x >= this.own.x - 14;
    if (!inOwn) this.toShared(d.src);
    else {
      const legal = this.legalFor(d.src);
      // Högen under fingret, annars närmaste tillåtna hög i närheten.
      let c = this.colAt(x, GAP / 2);
      if (!legal.includes(c)) c = legal.find((i) => Math.abs(this.cols[i].x + this.cw / 2 - x) < this.cw * 1.1) ?? -1;
      if (c >= 0) this.act({ k: 'play', src: d.src, dst: { z: 'col', c } });
    }
    this.render();
  };

  private legalFor(src: E.Src) {
    this.sel = src;
    const l = this.legalCols();
    this.sel = null;
    return l;
  }

  private cancel = () => {
    this.drag = null;
    this.render();
  };

  /** Tryck: lägg i gemensamma fältet om det går, annars markera och välj hög. */
  private tap(src: E.Src) {
    if (this.sel) {
      const was = this.sel;
      if (src.z === 'col' && this.legalCols().includes(src.c)) {
        this.sel = null;
        this.act({ k: 'play', src: was, dst: { z: 'col', c: src.c } });
        return this.render();
      }
      this.sel = null;
      if (was.card === src.card) return this.render();
    }
    if (!this.toShared(src)) this.sel = src;
    this.render();
  }

  private tapGround(e: PointerEvent) {
    if (!this.sel) return;
    const f = this.felt.getBoundingClientRect();
    const c = this.colAt(e.clientX - f.left, 2);
    const y = e.clientY - f.top;
    if (this.legalCols().includes(c) && y >= this.own.y && y <= this.cols[c].y + this.cols[c].h)
      this.act({ k: 'play', src: this.sel, dst: { z: 'col', c } });
    this.sel = null;
    this.render();
  }

  private key = (e: KeyboardEvent) => {
    if (e.code !== 'Space' || document.querySelector('dialog[open]')) return;
    if (this.s.client.view?.phase !== 'play') return;
    e.preventDefault();
    if (!e.repeat) this.act({ k: 'draw' });
  };
}
