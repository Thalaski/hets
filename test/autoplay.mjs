/** Spelar i sidan med vanliga tryck: lägg det som passar, annars vänd, annars säg till att du är fast. */
export const autoplay = (page, ms = 12) =>
  page.evaluate((ms) => {
    HTMLElement.prototype.setPointerCapture = () => {};
    const $ = (q) => document.querySelector(q);
    const hit = (el, dx = 8, dy = 8) => {
      // Kort trycks där de landar, inte där de råkar vara medan de glider.
      const [, tx, ty] = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(el.dataset.tf ?? '') ?? [];
      const f = $('.felt').getBoundingClientRect();
      const r = tx ? { x: f.x + Number(tx), y: f.y + Number(ty) } : el.getBoundingClientRect();
      const o = { bubbles: true, pointerId: 1, clientX: r.x + dx, clientY: r.y + dy };
      el.dispatchEvent(new PointerEvent('pointerdown', o));
      $('.felt').dispatchEvent(new PointerEvent('pointerup', o));
    };
    const x = (e) => Math.round(e.getBoundingClientRect().x);
    let dry = 0;
    let turn = 0;
    window.auto = setInterval(() => {
      const stock = $('.slot.stock');
      if (!stock || $('.screen.shout, .screen.over')) return;
      const rowY = $('.slot.waste').getBoundingClientRect().y - 5;
      const cards = [...document.querySelectorAll('.card[data-key]:not(.inpile):not(.back)')].filter((c) => !c.dataset.tf?.includes('rotate(-')).sort((a, b) => a.style.zIndex - b.style.zIndex);
      const low = cards.filter((c) => c.getBoundingClientRect().y > rowY);
      const wasteX = x($('.slot.waste'));
      const tops = new Map(cards.filter((c) => !low.includes(c)).map((c) => [x(c), c]));
      const wasteTop = low.filter((c) => x(c) > wasteX - 3).at(-1);
      const ten = low.filter((c) => x(c) < wasteX - 3).at(-1);
      const hinted = $('.card.hint');
      const tries = [ten, wasteTop, ...tops.values()].filter(Boolean);
      const go = (c) => {
        const before = [...document.querySelectorAll('.card[data-key]')].map((e) => e.dataset.key + e.dataset.tf).join();
        hit(c);
        const legal = $('.slot.col.legal');
        if ($('.card.sel') && legal) {
          const r = legal.getBoundingClientRect();
          const top = [...tops.values()].find((t) => Math.abs(x(t) - r.x) < 3);
          hit(top ?? legal);
        }
        const s = $('.card.sel');
        if (s) hit(s);
        return before !== [...document.querySelectorAll('.card[data-key]')].map((e) => e.dataset.key + e.dataset.tf).join();
      };
      if (hinted && go(hinted)) return void (dry = 0);
      const c = tries[turn++ % (tries.length + 1)];
      if (c) {
        const inRow = low.includes(c);
        if (inRow ? go(c) : (hit(c), $('.card.sel') ? (hit($('.card.sel')), false) : true)) dry = 0;
        return;
      }
      hit(stock);
      if (++dry > 11) {
        dry = 9;
        // Flytta en hel rad till en annan hög, annars säg till att du är fast.
        const bases = new Map();
        for (const c of cards) if (!low.includes(c) && !bases.has(x(c))) bases.set(x(c), c);
        for (const b of bases.values()) {
          hit(b);
          const onto = $('.card.sel') && [...document.querySelectorAll('.slot.col.legal')].map((l) => tops.get(x(l))).find(Boolean);
          if (onto) {
            hit(onto);
            dry = 0;
            return;
          }
          if ($('.card.sel')) hit($('.card.sel'));
        }
        $('[data-a=stuck]:not(:disabled)')?.click();
      }
    }, ms);
  }, ms);
