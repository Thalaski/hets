import * as E from './engine';
import { asRound } from './client';
import type { Session } from './session';
import type { TeamPublic } from './protocol';
import { cardClass, cardName, esc, faceHtml, miniCard, stillCard, TEAM_COLORS } from './ui';

interface Spot {
  x: number;
  y: number;
  /** Skala relativt kortbredden i det egna fältet. */
  s: number;
  z: number;
  /** Lutning i grader, runt en punkt strax under kortet. */
  r?: number;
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
const HINT_WAIT = 5000;
/** Solfjädern med vändkort: varje kort bakåt lutar så här många grader och sticker upp så här mycket av korthöjden. */
const FAN = { tilt: 6, rise: 0.27 };

/** Spelbordet. Varje kort är ett element som glider till sin plats när läget ändras. */
export class Table {
  readonly el = document.createElement('div');
  private felt: HTMLElement;
  private cards = new Map<string, HTMLElement>();
  private drag: Drag | null = null;
  private sel: E.Src | null = null;
  private hint: E.Card | null = null;
  /** När nästa tryck på Jag är fast ger en ledtråd. 0 = ingen väntan pågår. */
  private hintAt = 0;
  private hintTimer: ReturnType<typeof setTimeout> | undefined;
  /** Anropas när bordet ritats om, så att guiden kan flytta med. */
  onLayout: (() => void) | null = null;
  private spots = new Map<string, Spot>();
  private cw = 60;
  private cols: Rect[] = [];
  private shared: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private own: Rect = { x: 0, y: 0, w: 0, h: 0 };
  /** Plats för motspelarnas fält på breda skärmar. h = 0 när de inte ryms. */
  private rivals: Rect = { x: 0, y: 0, w: 0, h: 0 };
  /** Är översikten över motspelarna öppen? */
  private overview = false;
  private round = -1;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private ro: ResizeObserver;

  constructor(
    private s: Session,
    private onMenu: () => void,
    private onHelp: () => void,
  ) {
    this.el.className = 'table';
    this.el.innerHTML = `
      <div class="chips"></div>
      <div class="felt"></div>
      <div class="bar"><button data-a="flip">Avbryt varvet</button><span class="stage"></span><button data-a="stuck">Jag är fast</button></div>
      <div class="toast" role="status"></div>
      <div class="overview" role="button" aria-label="Stäng översikten" hidden></div>`;
    this.felt = this.el.querySelector('.felt')!;
    this.el.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
      // Pekare på skyltarna tas om hand nedan. Här kommer bara tangentbordet.
      if (e.detail === 0 && a) this.top(a);

      if (a === 'flip') this.act({ k: 'flip' });
      if (a === 'stuck') this.act({ k: 'stuck' });
      if (a === 'left' || a === 'right') this.act({ k: 'dir', dir: a });
    });
    // Skyltarna ritas om hela tiden, även mellan att fingret sätts ned och lyfts,
    // så ett vanligt klick kan gå förlorat. Leta i stället upp knappen vid släppet.
    const chips = this.el.querySelector<HTMLElement>('.chips')!;
    let press: PointerEvent | null = null;
    chips.addEventListener('pointerdown', (e) => (press = e));
    chips.addEventListener('pointercancel', () => (press = null));
    chips.addEventListener('pointerup', (e) => {
      if (press && Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) < 12) {
        const a = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-a]')?.dataset.a;
        if (a) this.top(a);
      }
      press = null;
    });
    // Stäng bara på tryck som börjar i översikten, inte på det som öppnade den.
    const over = this.el.querySelector<HTMLElement>('.overview')!;
    let armed = false;
    over.addEventListener('pointerdown', () => (armed = true));
    over.addEventListener('click', () => {
      if (armed) this.top('look');
      armed = false;
    });
    this.felt.addEventListener('pointerdown', this.down);
    this.felt.addEventListener('pointermove', this.moveTo);
    this.felt.addEventListener('pointerup', this.up);
    this.felt.addEventListener('pointercancel', this.cancel);
    addEventListener('keydown', this.key);
    this.ro = new ResizeObserver(() => this.render(true));
    this.ro.observe(this.felt);
  }

  private top(a: string) {
    if (a === 'menu') this.onMenu();
    if (a === 'help') this.onHelp();
    if (a !== 'look') return;
    this.overview = !this.overview;
    this.render();
  }

  destroy() {
    removeEventListener('keydown', this.key);
    this.ro.disconnect();
    clearTimeout(this.toastTimer);
    clearTimeout(this.hintTimer);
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
    } else if (r.why === 'canplay') this.notStuck(r.card);
  }

  /** Första trycket svarar bara att det finns något. Fem sekunder senare går det att få veta vad. */
  private notStuck(card: E.Card) {
    if (this.hintAt && Date.now() >= this.hintAt) {
      this.resetHint();
      this.hint = card;
      const f = this.s.client.view?.field;
      const hidden = f && ![f.tens.at(-1), f.waste.at(-1), ...f.up.flat()].includes(card);
      this.toast(`${hidden ? 'Bläddra vidare. ' : ''}Du kan lägga ${cardName(card)}.`);
      this.render();
      setTimeout(() => {
        this.hint = null;
        this.render();
      }, 2500);
      return;
    }
    this.toast('Du är inte fast.');
    if (this.hintAt) return;
    this.hintAt = Date.now() + HINT_WAIT;
    this.hintTimer = setTimeout(() => this.render(), HINT_WAIT + 20);
  }

  private resetHint() {
    this.hintAt = 0;
    clearTimeout(this.hintTimer);
  }

  private act(m: E.Move): boolean {
    const r = this.s.client.move(m);
    if (r.ok && m.k === 'play') this.resetHint();
    if (!r.ok) this.rejected(r);
    else if (this.hint !== null) {
      this.hint = null;
      this.render();
    }
    return r.ok;
  }

  /** Var på bordet något finns, för guiden. */
  region(name: string): Rect | null {
    const base = this.el.getBoundingClientRect();
    const dom = (sel: string) => {
      const r = this.el.querySelector(sel)?.getBoundingClientRect();
      return r ? { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height } : null;
    };
    const { x: fx, y: fy } = dom('.felt')!;
    const { cw, own } = this;
    const ch = cw * RATIO;
    const f = this.s.client.view?.field;
    const cards = (list: E.Card[]) => {
      const at = list.flatMap((c) => this.spots.get(`${this.s.client.team}:${c}`) ?? []);
      if (!at.length) return null;
      const x = Math.min(...at.map((p) => p.x));
      const y = Math.min(...at.map((p) => p.y));
      return { x: fx + x, y: fy + y, w: Math.max(...at.map((p) => p.x)) + cw - x, h: Math.max(...at.map((p) => p.y)) + ch - y };
    };
    const [kind, n] = name.split(':');
    switch (kind) {
      case 'chips': return dom('.chips .row');
      case 'menu': return dom('.tools');
      case 'stage': return dom('.stage');
      case 'flip': case 'stuck': return dom(`[data-a=${kind}]`);
      case 'stock': return dom('.slot.stock');
      case 'waste': {
        const r = dom('.slot.waste');
        const behind = Math.min(2, Math.max(0, (f?.waste.length ?? 0) - 1));
        const [dx, dy] = [behind * cw * 0.19, behind * ch * FAN.rise];
        return r && { x: r.x - dx, y: r.y - dy, w: r.w + dx, h: r.h + dy };
      }
      case 'shared': return { ...this.shared, x: fx + this.shared.x, y: fy + this.shared.y };
      case 'tens': return f ? cards(f.tens) : null;
      case 'ten': return f ? cards(f.tens.slice(-1)) : null;
      case 'cols': return f ? { x: fx + own.x, y: fy + own.y, w: cw * 5 + GAP * 4, h: Math.min(own.h - ch - 14, ch * 2.3) } : null;
      case 'col': {
        const c = Number(n);
        return f ? cards([...f.down[c], ...f.up[c]]) ?? { x: fx + own.x + c * (cw + GAP), y: fy + own.y, w: cw, h: ch } : null;
      }
      default: return null;
    }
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
      this.sel = null;
      this.drag = null;
      this.resetHint();
      for (const el of this.cards.values()) el.remove();
      this.cards.clear();
      this.felt.replaceChildren();
    }

    const foes = v.pub.flatMap((p, t) => (p && t !== me ? [t] : []));
    this.measure(W, H, foes.length + 1, !!f);
    this.chips(foes);
    this.boards(foes, W, H);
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
        // Högen ovanför vändkorten lämnar plats åt solfjädern.
        const fanRoom = c === 3 ? ch * FAN.rise * 2 : 0;
        const room = colH - fanRoom - ch - dn * dStep;
        const uStep = up.length > 1 ? Math.min(ch * 0.29, room / (up.length - 1)) : 0;
        f.down[c].forEach((card, i) => spots.set(`${me}:${card}`, { x, y: top + i * dStep, s: 1, z: i, back: true }));
        up.forEach((card, i) => spots.set(`${me}:${card}`, { x, y: top + dn * dStep + i * uStep, s: 1, z: dn + i }));
        return { x, y: top, w: cw, h: colH };
      });
      const right = own.x + own.w;
      // På smala skärmar krymper bläddringshögen, så att solfjädern får plats.
      const ss = own.w < cw * 5.9 ? 0.82 : 1;
      const stockX = right - cw * ss;
      const stockY = rowY + (ch * (1 - ss)) / 2;
      const wasteX = stockX - cw - GAP;
      const fan = wasteX - own.x - cw * 0.2;
      // De tio närmast på tur ligger glest. Har laget fler läggs resten tätt under.
      const extra = Math.max(0, f.tens.length - 10);
      const tight = cw * 0.05;
      const tStep = f.tens.length > 1 ? Math.min(cw * 0.5, (fan - cw - extra * tight) / (f.tens.length - extra - 1)) : 0;
      f.tens.forEach((card, i) =>
        spots.set(`${me}:${card}`, { x: own.x + Math.min(i, extra) * tight + Math.max(0, i - extra) * tStep, y: rowY, s: 1, z: i }));
      // Vändkorten i solfjäder: det översta rakt, de som är på tur sedan snett bakom.
      const seen = f.waste.slice(-3);
      seen.forEach((card, i) =>
        spots.set(`${me}:${card}`, {
          x: wasteX, y: rowY - (seen.length - 1 - i) * ch * FAN.rise, s: 1, z: 20 + i, r: (i - seen.length + 1) * FAN.tilt,
        }));
      slots.push({ cls: 'waste', x: wasteX, y: rowY, s: 1 });
      slots.push({
        cls: `stock ${f.stock.length ? 'full' : ''}`, x: stockX, y: stockY, s: ss, act: 'draw',
        text: f.stock.length ? String(f.stock.length) : f.waste.length ? 'Vänd' : '',
      });
      slotsHtml = v.phase === 'setup' && !f.dir
        ? `<div class="ask" style="left:${own.x}px;width:${own.w}px;bottom:${H - rowY + 10}px"><p>Från vilket håll tar du tiokorten?</p><button data-a="left">Vänster</button><button data-a="right">Höger</button></div>`
        : '';
      this.stockAt = { x: stockX, y: stockY, s: ss };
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
    this.spots = spots;
    this.placeCards(spots, instant);
    const mine = me === null ? 0 : (E.totals(v.history).get(me)?.points ?? 0);
    this.el.querySelector('.stage')!.textContent = f ? `${mine} p · ${E.STAGE_NAMES[v.stage]}` : '';
    const playing = v.phase === 'play' && !!f;
    this.el.querySelector<HTMLButtonElement>('[data-a=flip]')!.disabled = !playing || !f!.stock.length;
    const stuck = this.el.querySelector<HTMLButtonElement>('[data-a=stuck]')!;
    stuck.disabled = !playing || f!.stuck;
    stuck.textContent = f?.stuck ? 'Väntar på de andra' : playing && this.hintAt && Date.now() >= this.hintAt ? 'Visa ledtråd' : 'Jag är fast';
    const others = v.pub.filter((p, t) => p && t !== me);
    stuck.classList.toggle('urge', playing && !f!.stuck && others.every((p) => p!.stuck));
    this.onLayout?.();
  }

  private stockAt = { x: 0, y: 0, s: 1 };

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
          const from = t === me ? this.stockAt : this.chipSpot(t);
          if (v.phase !== 'setup' || t !== me) {
            el.style.transition = 'none';
            el.style.transform = `translate(${from.x}px,${from.y}px) rotate(0deg) scale(${from.s})`;
            fresh.push([el, spot]);
          }
        }
      }
      el.className = `card ${cardClass(c)} ${spot.back ? 'back' : ''} ${spot.s < 1 ? 'inpile' : ''} ${spot.r ? 'peek' : ''} ${selected.includes(key) ? 'sel' : ''} ${t === me && c === this.hint ? 'hint' : ''}`;
      if (this.drag?.moving && this.drag.keys.includes(key)) continue;
      if (!fresh.some(([x]) => x === el)) this.put(el, spot, instant);
    }
    if (fresh.length) {
      void this.felt.offsetWidth; // startläget måste ritas innan korten börjar glida
      for (const [el, spot] of fresh) this.put(el, spot, false);
    }
  }

  private put(el: HTMLElement, p: Spot, instant: boolean) {
    // Korten har origo i övre vänstra hörnet. Flytta dem så att lutningen sker runt en punkt under kortet.
    const a = ((p.r ?? 0) * Math.PI) / 180;
    const px = this.cw / 2;
    const py = this.cw * RATIO * 1.25;
    const x = p.x + px - (px * Math.cos(a) - py * Math.sin(a));
    const y = p.y + py - (px * Math.sin(a) + py * Math.cos(a));
    const tf = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${p.r ?? 0}deg) scale(${p.s.toFixed(3)})`;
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

  private note(t: number): string {
    const v = this.s.client.view!;
    const p = v.pub[t]!;
    if (!v.players.some((x) => x.team === t && x.on)) return 'borta';
    if (p.stuck) return 'fast';
    if (v.phase === 'setup') return p.ready ? 'redo' : 'väljer';
    return `${E.totals(v.history).get(t)?.points ?? 0} p`;
  }

  /** Motspelarnas skyltar: tiokort kvar och de kort de kan spela just nu. */
  private chips(foes: number[]) {
    const v = this.s.client.view!;
    const minis = !this.rivals.h && (foes.length <= 3 || this.el.clientWidth / foes.length > 120);
    const html = foes
      .map((t) => {
        const p = v.pub[t]!;
        const row = minis
          ? `<span class="minis">${p.up.map((u) => miniCard(u.at(-1))).join('')}${miniCard(p.tenCards.at(-1), 'ten')}${miniCard(p.waste)}</span>` : '';
        return `<button class="chip ${p.tens <= 3 ? 'hot' : ''}" data-a="look" data-t="${t}" style="--t:${TEAM_COLORS[t]}" aria-label="Visa ${esc(v.names[t])}s kort">
          <b>${p.tens}</b><span class="nm"><em>${esc(v.names[t] ?? '')}</em><small>${this.note(t)}</small></span>${row}</button>`;
      })
      .join('');
    this.fill('.chips', `<div class="row ${foes.length > 4 ? 'many' : ''}">${html}</div><div class="tools"><button data-a="help" aria-label="Förklara bordet">?</button><button data-a="menu" aria-label="Meny"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button></div>`);
  }

  private fill(sel: string, html: string) {
    const box = this.el.querySelector<HTMLElement>(sel)!;
    if (box.dataset.h === html) return;
    box.dataset.h = html;
    box.innerHTML = html;
  }

  /** Motspelarnas hela fält: alltid synliga på breda skärmar, annars i översikten. */
  private boards(foes: number[], W: number, H: number) {
    const v = this.s.client.view!;
    const grid = (w: number, h: number, k: number) => {
      const rows = Math.ceil(foes.length / k);
      const bw = w / k - 14;
      const bh = h / rows - 38;
      const cw = Math.min(bw / 5.4, bh / (RATIO * 3.6), 74);
      return { cw, bh, html: foes.map((t) => `<div class="board"><p style="--t:${TEAM_COLORS[t]}"><b>${v.pub[t]!.tens}</b>${esc(v.names[t])}<small>${this.note(t)}</small></p>${board(v.pub[t]!, t, cw, Math.min(bh, cw * RATIO * 4.4))}</div>`).join('') };
    };
    let box = this.felt.querySelector<HTMLElement>('.rivals');
    if (!box) {
      box = document.createElement('div');
      box.className = 'rivals';
      this.felt.prepend(box);
    }
    const r = this.rivals;
    const side = r.h && foes.length ? grid(r.w, r.h, foes.length).html : '';
    box.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
    if (box.dataset.h !== side) {
      box.dataset.h = side;
      box.innerHTML = side;
    }
    const over = this.el.querySelector<HTMLElement>('.overview')!;
    if (!foes.length || v.phase === 'end' || v.phase === 'match') this.overview = false;
    over.hidden = !this.overview;
    if (!this.overview) return;
    const all = [1, 2, 3, 4].map((k) => grid(W - 20, H - 16, k)).reduce((a, b) => (b.cw > a.cw ? b : a));
    this.fill('.overview', all.html);
  }

  private chipSpot(t: number) {
    const chip = this.el.querySelector(`.chip[data-t="${t}"]`)?.getBoundingClientRect();
    const f = this.felt.getBoundingClientRect();
    return chip ? { x: chip.left - f.left + 6, y: chip.top - f.top, s: 0.35 } : { x: 0, y: 0, s: 0.35 };
  }

  private measure(W: number, H: number, teams: number, hasField: boolean) {
    const P = 10;
    const wide = W > H * 1.15 && W > 560;
    this.rivals = { x: 0, y: 0, w: 0, h: 0 };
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
      const left = W - ow - P * 4;
      const room = H - 2 * P;
      const show = teams <= 5 && room > 480 && left / (teams - 1) > 120;
      const bh = show ? room * 0.4 : 0;
      this.shared = { x: P, y: P, w: left, h: room - bh - (show ? 14 : 0) };
      this.rivals = { x: P, y: H - P - bh, w: left, h: bh };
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
    const el = (target as HTMLElement).closest<HTMLElement>('.card[data-key]');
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
    // Gå på plats i stället för element: ett kort på väg från högen ska inte ta emot nästa tryck.
    const st = this.region('stock');
    const box = this.el.getBoundingClientRect();
    const [x, y] = [e.clientX - box.left, e.clientY - box.top];
    if (st && x >= st.x && x <= st.x + st.w && y >= st.y && y <= st.y + st.h) {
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

/** Ett motspelarfält i smått: fem högar, tiokorten och det översta bläddrade kortet. */
function board(p: TeamPublic, team: number, cw: number, h: number): string {
  const ch = cw * RATIO;
  const step = cw * 1.09;
  const at = (x: number, y: number) => `left:${x.toFixed(1)}px;top:${y.toFixed(1)}px`;
  const rowY = h - ch;
  const colH = rowY - 6;
  const cols = p.up
    .map((up, c) => {
      const n = p.down[c];
      const d = ch * 0.09;
      const s = up.length > 1 ? Math.min(ch * 0.32, (colH - ch - n * d) / (up.length - 1)) : 0;
      const backs = Array.from({ length: n }, (_, i) => `<span class="card back still" style="${at(c * step, i * d)}"></span>`).join('');
      return backs + up.map((x, i) => stillCard(x, at(c * step, n * d + i * s))).join('');
    })
    .join('');
  const w = step * 4 + cw;
  const fan = p.tenCards.length > 1 ? Math.min(cw * 0.5, (w - cw * 2.2) / (p.tenCards.length - 1)) : 0;
  const tens = p.tenCards.map((x, i) => stillCard(x, at(i * fan, rowY))).join('');
  const waste = p.waste === null ? '' : stillCard(p.waste, at(w - cw, rowY));
  return `<div class="mat" style="--t:${TEAM_COLORS[team]};--cw:${cw.toFixed(1)}px;--ch:${ch.toFixed(1)}px;width:${w.toFixed(1)}px;height:${h.toFixed(1)}px">${cols}${tens}${waste}</div>`;
}
