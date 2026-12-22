import { rankOf, suitOf, type Card } from './engine';

/**
 * Figurerna på de klädda korten. Varje symbol är en halv figur (66 × 63) som
 * speglas. Färgerna --k1 och --k2 kommer från kortets färg i style.css.
 */
const SKIN = '#f2cda6';
const INK = '#1c1a1b';
const GOLD = '#f5b52e';
const face = `<path fill="${SKIN}" d="M26 18h20v13q0 11-10 11t-10-11z"/>
  <path fill="none" stroke="${INK}" stroke-width="1.400" stroke-linecap="round" d="M29 23.500q2.500-1.800 5 0M39 23.500q2.500-1.800 5 0M36.500 25v5.500h-2"/>
  <path fill="${INK}" d="M30.300 25.200h2.600v2.600h-2.600zM40.300 25.200h2.600v2.600h-2.600z"/>`;
const mouth = '<path stroke="#b23a2c" stroke-width="1.800" stroke-linecap="round" d="M33.500 35.500h5"/>';
const robe = '<path fill="var(--k1)" d="M2 64Q3 43 22 40L36 47 50 40Q64 43 66 64z"/>';

const KING = `${robe}
  <path fill="var(--k2)" d="M29 44h14v20H29z"/><path fill="${GOLD}" d="M34.500 46h3v18h-3z"/>
  <path fill="#fff" stroke="${INK}" stroke-width=".8" d="M20 38Q36 54 52 38l5 7Q36 62 15 45z"/>
  <path stroke="${INK}" stroke-width="1.800" stroke-linecap="round" d="M22 44.500v2.500M29 49v2.500M36 50.500v2.500M43 49v2.500M50 44.500v2.500"/>
  <path fill="#7a4a26" d="M23 16h26v18q0 5-4 8H27q-4-3-4-8z"/>${face}
  <path fill="#7a4a26" d="M25 30q5 3 11 1 6 2 11-1 1 17-11 21Q24 47 25 30z"/>${mouth}
  <path fill="${GOLD}" stroke="${INK}" stroke-width="1" stroke-linejoin="round" d="M22 19L19 4l8.500 6L36 1l8.500 9L53 4l-3 15z"/>
  <path fill="var(--k1)" d="M22 14.500h28v2.800H22z"/>
  <path fill="${GOLD}" stroke="${INK}" stroke-width=".8" d="M8 26h3.600v38H8z"/><circle cx="9.800" cy="22" r="5" fill="var(--k2)" stroke="${INK}" stroke-width=".8"/>
  <path fill="${SKIN}" d="M5 50h10v7H5z"/>`;

const QUEEN = `<path fill="#c98a2b" d="M20 22Q20 6 36 6t16 16q0 14 5 25H15q5-11 5-25z"/>${robe}
  <path fill="#fff" d="M25 41l11 23 11-23-11 6z"/><path fill="var(--k2)" d="M31 50h10l-5 14z"/>
  <path fill="none" stroke="${GOLD}" stroke-width="2.400" d="M23 41l13 24 13-24"/>${face}
  <path fill="#c98a2b" d="M25 24q1-9 11-10 10 1 11 10l1-10-12-6-12 6z"/>${mouth}
  <circle cx="29.500" cy="32.500" r="1.900" fill="#e58d78"/><circle cx="43" cy="32.500" r="1.900" fill="#e58d78"/>
  <path fill="${GOLD}" stroke="${INK}" stroke-width="1" stroke-linejoin="round" d="M24 13l-1-8 6 3.500 7-7 7 7L49 5l-1 8q-12-5-24 0z"/><circle cx="36" cy="7.500" r="2" fill="var(--k1)"/>
  <circle cx="36" cy="45.500" r="3" fill="${GOLD}" stroke="${INK}" stroke-width=".8"/>
  <path fill="none" stroke="#2f7d4c" stroke-width="2" d="M9 62Q12 48 9 36"/><path fill="#2f7d4c" d="M10 47q8-6 9 0-4 4-9 0z"/>
  <path fill="#f08c1a" stroke="${INK}" stroke-width=".6" d="M9 25a3.500 3.500 0 0 1 3.500 3.500 3.500 3.500 0 0 1 0 6 3.500 3.500 0 0 1-7 0 3.500 3.500 0 0 1 0-6A3.500 3.500 0 0 1 9 25z"/>
  <path fill="${SKIN}" d="M5 53h9v7H5z"/>`;

const JACK = `${robe}
  <path fill="var(--k2)" d="M22 40l14 24 14-24-14 7z"/><path fill="#fff" d="M28 41l8 9 8-9-8 4z"/>
  <path fill="#d9a441" d="M23 17h26v15l-4 4H27l-4-4z"/>${face}${mouth}
  <path fill="#d9a441" d="M25 18h22v4q-6-2-11-2t-11 2z"/>
  <path fill="var(--k1)" stroke="${INK}" stroke-width="1" d="M21 18Q19 5 34 5t18 13q-15-5-31 0z"/>
  <path fill="var(--k2)" d="M20.500 18.500q15.500-6 32 0v-3.600q-16.500-6-32 0z"/>
  <path fill="#fff" stroke="${INK}" stroke-width=".8" d="M47 12Q50 1 62 1q0 10-13 14z"/>
  <path fill="#8a5a34" stroke="${INK}" stroke-width=".7" d="M8 22h3.600v42H8z"/>
  <path fill="#c3ccd2" stroke="${INK}" stroke-width=".9" d="M11.600 23q8-1 9-5 3 9 0 18-2-5-9-5z"/><path fill="${SKIN}" d="M5 50h10v7H5z"/>`;

const symbol = (id: string, half: string) =>
  `<symbol id="${id}" viewBox="0 0 66 126"><g id="${id}h">${half}</g><use href="#${id}h" transform="rotate(180 33 63)"/>
  <path stroke="${INK}" stroke-width="1" d="M0 63h66"/></symbol>`;

/** Läggs in i sidan en gång. */
export const courtDefs = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${symbol('f11', JACK)}${symbol('f12', QUEEN)}${symbol('f13', KING)}</svg>`;

export const courtSvg = (c: Card) =>
  rankOf(c) > 10
    ? `<span class="court k${suitOf(c)}"><svg viewBox="0 0 66 126" aria-hidden="true"><use href="#f${rankOf(c)}"/></svg></span>`
    : '';
