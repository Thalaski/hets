import type { Table } from './table';

export interface Step {
  /** Delar av bordet som ska synas tydligt. Se Table.region. */
  at: string[];
  title?: string;
  text: string;
  /** Knappens text. Saknas den går steget vidare först när spelaren gjort draget. */
  go?: string;
}

/** Guiden: släcker ned bordet runt det den berättar om och visar en ruta med text. */
export class Coach {
  private el = document.createElement('div');
  private box: HTMLElement;
  private i = 0;

  constructor(
    private table: Table,
    private steps: Step[],
    private on: { done(complete: boolean): void; step?(i: number): void },
  ) {
    this.el.className = 'coach';
    this.el.innerHTML = '<svg aria-hidden="true"><path/></svg><div class="say" role="status"></div>';
    this.box = this.el.querySelector('.say')!;
    this.box.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      if (b.dataset.to === 'end') this.finish(false);
      else this.show(this.i + (b.dataset.to === 'back' ? -1 : 1));
    });
    table.el.append(this.el);
    table.onLayout = () => this.place();
    this.show(0);
  }

  next() {
    this.show(this.i + 1);
  }

  /** Spelaren gjorde något annat än det steget gäller. */
  nudge() {
    this.box.classList.remove('nudge');
    void this.box.offsetWidth;
    this.box.classList.add('nudge');
  }

  close() {
    this.table.onLayout = null;
    this.el.remove();
  }

  private finish(complete: boolean) {
    this.close();
    this.on.done(complete);
  }

  private show(i: number) {
    if (i >= this.steps.length) return this.finish(true);
    this.i = i;
    this.on.step?.(i);
    const s = this.steps[i];
    // Tillbaka finns bara mellan steg som inte ändrar bordet.
    const back = i > 0 && this.steps.every((x) => x.go);
    this.box.innerHTML = `${s.title ? `<h3>${s.title}</h3>` : ''}<p>${s.text}</p><div>
      <span>${i + 1} av ${this.steps.length}</span>
      ${back ? '<button data-to="back">Tillbaka</button>' : ''}
      ${i < this.steps.length - 1 ? '<button class="link" data-to="end">Avsluta</button>' : ''}
      ${s.go ? `<button class="primary" data-to="next">${s.go}</button>` : ''}</div>`;
    this.place();
  }

  private place() {
    const W = this.table.el.clientWidth;
    const H = this.table.el.clientHeight;
    const rects = this.steps[this.i].at.flatMap((n) => this.table.region(n) ?? []);
    const P = 5;
    const hole = (r: { x: number; y: number; w: number; h: number }) => {
      const [x, y, w, h] = [r.x - P, r.y - P, r.w + 2 * P, r.h + 2 * P];
      return `M${x + 8} ${y}h${w - 16}q8 0 8 8v${h - 16}q0 8 -8 8h${16 - w}q-8 0 -8 -8v${16 - h}q0 -8 8 -8z`;
    };
    this.el.querySelector('path')!.setAttribute('d', `M-9 -9H${W + 9}V${H + 9}H-9z${rects.map(hole).join('')}`);

    // Lägg rutan där den skymmer minst av det som visas.
    const bw = Math.min(400, W - 20);
    this.box.style.width = `${bw}px`;
    const bh = this.box.offsetHeight;
    const spots = [];
    for (const y of [10, (H - bh) / 2, H - bh - 10]) for (const x of [(W - bw) / 2, 10, W - bw - 10]) spots.push({ x, y });
    for (const r of rects) {
      const x = Math.max(10, Math.min(W - bw - 10, r.x + r.w / 2 - bw / 2));
      spots.push({ x, y: r.y + r.h + 14 }, { x, y: r.y - bh - 14 });
    }
    const cover = (p: { x: number; y: number }) =>
      rects.reduce((n, r) => {
        const w = Math.min(p.x + bw, r.x + r.w) - Math.max(p.x, r.x);
        const h = Math.min(p.y + bh, r.y + r.h) - Math.max(p.y, r.y);
        return n + (w > 0 && h > 0 ? w * h : 0);
      }, 0);
    const near = (p: { x: number; y: number }) =>
      rects.length ? Math.min(...rects.map((r) => Math.abs(p.y + bh / 2 - r.y - r.h / 2) + Math.abs(p.x + bw / 2 - r.x - r.w / 2))) : 0;
    const best = spots
      .filter((p) => p.y >= 6 && p.y + bh <= H - 6)
      .sort((a, b) => cover(a) - cover(b) || near(a) - near(b))[0] ?? { x: 10, y: 10 };
    this.box.style.transform = `translate(${best.x}px, ${best.y}px)`;
  }
}

/** Beskrivningen av bordet. Går att öppna när som helst under en runda. */
export const TOUR: Step[] = [
  { at: ['chips'], title: 'Motspelarna', go: 'Nästa', text: 'Siffran är hur många tiokort de har kvar. Tryck på ett namn för att se alla deras kort.' },
  { at: ['shared'], title: 'Gemensamma fältet', go: 'Nästa', text: 'Här lägger alla. Varje hög börjar med ett ess och byggs uppåt i samma färg till kung. Pricken visar vem som lade kortet.' },
  { at: ['cols'], title: 'Dina fem högar', go: 'Nästa', text: 'Bygg nedåt i varannan röd och svart. Bara det nedersta kortet kan gå till gemensamma fältet, men du får flytta en hel rad mellan högarna.' },
  { at: ['tens'], title: 'Tiokorten', go: 'Nästa', text: 'De här ska bort. Bara kortet längst till höger går att spela. När de är slut är det hets och rundan är över.' },
  { at: ['waste', 'stock'], title: 'Bläddringshögen', go: 'Nästa', text: 'Tryck på högen med baksidan upp för att vända kort. Det främsta av de uppvända går att spela, och bakom ser du vilka som är på tur. När högen är slut trycker du för att börja om.' },
  { at: ['flip'], title: 'Avbryt varvet', go: 'Nästa', text: 'Vänder upp resten av bläddringshögen på en gång. Du får spela det sista kortet innan du börjar om.' },
  { at: ['stage'], title: 'Poäng och bläddring', go: 'Nästa', text: 'Dina poäng i matchen, och hur många kort du vänder: först i varvet och sedan varje gång.' },
  { at: ['stuck'], title: 'Jag är fast', go: 'Nästa', text: 'Tryck när du inte kan lägga något. När alla är fast vänds färre kort åt gången. Kan du fortfarande lägga får du veta det, och efter fem sekunder kan du be om en ledtråd.' },
  { at: ['menu'], title: 'Hjälp och meny', go: 'Klar', text: 'Frågetecknet öppnar den här beskrivningen igen. I menyn finns reglerna.' },
];
