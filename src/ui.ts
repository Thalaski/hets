import { courtSvg } from './court';
import { isRed, rankOf, suitOf, type Card } from './engine';

export const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Kn', 'D', 'K'];
const SUITS = ['hjärter', 'ruter', 'spader', 'klöver'];
const RANK_WORDS = ['', 'ess', 'två', 'tre', 'fyra', 'fem', 'sex', 'sju', 'åtta', 'nio', 'tio', 'knekt', 'dam', 'kung'];
export const cardName = (c: Card) => `${SUITS[suitOf(c)]} ${RANK_WORDS[rankOf(c)]}`;

export const suitSvg = (s: number) => `<svg viewBox="0 0 32 32" aria-hidden="true"><use href="#s${s}"/></svg>`;

export const faceHtml = (c: Card) =>
  `<span class="ix"><b class="${RANKS[rankOf(c)].length > 1 ? 'two' : ''}">${RANKS[rankOf(c)]}</b>${suitSvg(suitOf(c))}</span>${courtSvg(c) || `<span class="big">${suitSvg(suitOf(c))}</span>`}`;

export const cardClass = (c: Card) => (isRed(c) ? 'red' : 'blk');

/** Ett kort som bild, för affischer och listor. */
export const stillCard = (c: Card, style = '') =>
  `<span class="card still ${cardClass(c)}" style="${style}">${faceHtml(c)}</span>`;

/** Minsta möjliga kort: valör över färg. */
export const miniCard = (c: Card | null | undefined, cls = '') =>
  c === null || c === undefined
    ? `<i class="mini none ${cls}"></i>`
    : `<i class="mini ${cardClass(c)} ${cls}"><b class="${RANKS[rankOf(c)].length > 1 ? 'two' : ''}">${RANKS[rankOf(c)]}</b>${suitSvg(suitOf(c))}</i>`;

/** Ett färgvärde per lag. Kortens baksida och märke. */
export const TEAM_COLORS = ['#1d63a8', '#e39a1c', '#2f7d4c', '#7d4aa3', '#20949b', '#d05a86', '#4a4f58', '#93a12a'];
export const dot = (t: number) => `<i class="dot" style="--t:${TEAM_COLORS[t]}"></i>`;
