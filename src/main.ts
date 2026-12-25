import qrcode from 'qrcode-generator';
import type { ClientEvent } from './client';
import { Coach, TOUR } from './coach';
import { courtDefs } from './court';
import * as E from './engine';
import { Lesson, lessonSession } from './lesson';
import { cleanCode, newCode } from './net';
import type { Cmd, Pace, View } from './protocol';
import { getName, hostGame, joinGame, remembered, setName, type Session } from './session';
import { Table } from './table';
import { dot, esc, stillCard, TEAM_COLORS } from './ui';
import rulesHtml from './rules.html?raw';
import './style.css';

/** Övningsversionen körs där WebRTC är avstängt. Den visar bara spel mot datorn. */
const DEMO = !!import.meta.env.VITE_DEMO;

document.body.insertAdjacentHTML('afterbegin', courtDefs);
const app = document.getElementById('app')!;
let session: Session | null = null;
let table: Table | null = null;
let coach: Coach | null = null;
let notice = '';
let splash: ReturnType<typeof setTimeout> | undefined;
let shownRound = 0;

const dialog = document.createElement('dialog');
document.body.append(dialog);
dialog.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t === dialog || t.closest('[data-close]')) dialog.close();
});
const openDialog = (html: string) => {
  dialog.innerHTML = html;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
};
const showRules = () =>
  openDialog(`${rulesHtml}${session ? '' : '<button data-learn="lesson">Prova nybörjarrundan</button><button data-learn="tour">Visa hur bordet ser ut</button>'}<button class="primary" data-close>Stäng</button>`);
dialog.addEventListener('click', (e) => {
  const what = (e.target as HTMLElement).closest<HTMLElement>('[data-learn]')?.dataset.learn;
  if (!what) return;
  dialog.close();
  if (what === 'solo') return start(() => hostGame(null, getName() || 'Du', onEvent), true);
  learn(what === 'tour');
});

function setHash(hash: string) {
  try {
    history.replaceState(null, '', location.pathname + location.search + hash);
  } catch {
    /* inbäddad sida utan egen adress */
  }
}

// ---- Startsidan ----

function home() {
  const code = DEMO ? '' : cleanCode(location.hash.slice(1));
  const fan = [0, 27, 15, 42, 12]
    .map((c, i) => stillCard(c, `--i:${i - 2}`))
    .join('');
  app.innerHTML = `<main class="home">
    <div class="poster">
      ${scenery}
      <h1>Hets</h1>
      <div class="fan" aria-hidden="true">${fan}</div>
    </div>
    <form class="panel" id="start">
      ${notice ? `<p class="notice">${esc(notice)}</p>` : ''}
      <label for="name">Ditt namn</label>
      <input id="name" maxlength="16" autocomplete="nickname" value="${esc(getName())}" placeholder="Skriv ditt namn" />
      ${DEMO ? '' : code.length === 5
        ? `<button class="primary" data-go="join">Gå med i spel ${esc(code)}</button>
           <button type="button" data-go="other">Något annat</button>`
        : `<button class="primary" type="button" data-go="host">Skapa spel</button>
           <div class="join"><input id="code" aria-label="Spelkod" placeholder="Spelkod" maxlength="5" autocapitalize="characters" autocomplete="off" spellcheck="false" /><button data-go="join">Gå med</button></div>`}
      <div class="two-up"><button type="button" data-go="learn">Lär dig spela</button>
      <button type="button" class="${DEMO ? 'primary' : ''}" data-go="solo">Öva mot datorn</button></div>
      <button type="button" class="link" data-go="rules">Så spelar man</button>
      <p class="fine">${DEMO
        ? 'Det här är övningsversionen. Spel med vänner kräver att appen ligger på en egen webbadress.'
        : 'Spelet går direkt mellan er över WebRTC, utan spelserver.'}</p>
    </form></main>`;
  notice = '';
  const form = document.getElementById('start') as HTMLFormElement;
  const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? '';
  const go = (what: string) => {
    if (what === 'rules') return showRules();
    if (what === 'other') {
      setHash('');
      return home();
    }
    const name = val('name');
    if (name) setName(name);
    if (what === 'learn') return learn();
    if (what === 'solo') return start(() => hostGame(null, name || 'Du', onEvent), true);
    if (!name) {
      document.getElementById('name')!.focus();
      return hintBox('Skriv ditt namn först.');
    }
    if (what === 'host') return start(() => hostGame(newCode(), name, onEvent));
    const c = code.length === 5 ? code : cleanCode(val('code'));
    if (c.length !== 5) {
      document.getElementById('code')!.focus();
      return hintBox('Spelkoden är fem bokstäver.');
    }
    start(() => joinGame(c, name, onEvent));
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const b = (e as SubmitEvent).submitter?.dataset.go;
    go(b ?? (DEMO ? 'solo' : 'join'));
  });
  form.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[type=button][data-go]');
    if (b) go(b.dataset.go!);
  });
  function hintBox(text: string) {
    let p = form.querySelector('.notice');
    if (!p) {
      p = document.createElement('p');
      p.className = 'notice';
      form.prepend(p);
    }
    p.textContent = text;
  }
}

function start(make: () => Session, solo = false) {
  app.innerHTML = '';
  shownRound = 0;
  session = make();
  if (session.code) setHash('#' + session.code);
  if (solo) for (let i = 0; i < 2; i++) session.client.cmd({ c: 'bot' });
  void stayAwake();
  draw();
}

/** Nybörjarrundan, eller bara beskrivningen av bordet på samma upplägg. */
function learn(tourOnly = false) {
  const s = lessonSession(onEvent);
  start(() => s);
  if (tourOnly) {
    coach = new Coach(table!, TOUR, { done: () => quit() });
    return;
  }
  const { client } = s;
  coach = new Coach(table!, client.steps, {
    step: (i) => client.step(i),
    done: (complete) => {
      quit();
      if (!complete) return;
      openDialog(`<h2>Nu kan du spela Hets</h2><p>Öva mot datorn i din egen takt, eller skapa ett spel och bjud in vänner. Frågetecknet på bordet förklarar allt igen.</p>
        <button class="primary" data-learn="solo">Öva mot datorn</button><button data-close>Till startsidan</button>`);
    },
  });
  client.advance = () => coach?.next();
  client.nudge = () => coach?.nudge();
}

/** Förklara bordet mitt i ett spel. Spelet pausas inte. */
function tour() {
  if (!table || !session || session.client instanceof Lesson) return;
  coach?.close();
  coach = new Coach(table, TOUR, { done: () => (coach = null) });
}

function quit(why = '') {
  coach?.close();
  coach = null;
  const invited = session && !session.code ? location.hash : '';
  session?.leave();
  session = null;
  table?.destroy();
  table = null;
  clearTimeout(splash);
  splash = undefined;
  dialog.close();
  setHash(invited);
  notice = why;
  home();
}

function onEvent(e: ClientEvent | { e: 'link' }) {
  // Första svaret kan komma innan start() hunnit spara sessionen.
  if (!session) return void queueMicrotask(() => session && draw());
  if (e.e === 'no') return quit(e.why === 'full' ? 'Spelet är fullt.' : 'Värden tog bort dig från spelet.');
  if (e.e === 'reject') table?.rejected(e.r);
  draw();
}

// ---- Skärmar under spel ----

function setScreen(cls: string, html: string) {
  let el = app.querySelector<HTMLElement>(':scope > .screen');
  if (!html) return el?.remove();
  if (!el) {
    el = document.createElement('div');
    app.append(el);
  }
  el.className = `screen ${cls}`;
  if (el.dataset.h === html) return;
  el.dataset.h = html;
  const scroll = el.scrollTop;
  el.innerHTML = html;
  el.scrollTop = scroll;
}

function draw() {
  const s = session;
  if (!s) return;
  const v = s.client.view;
  if (!v) {
    const [head, text] = {
      connecting: ['Letar efter spelet', 'Det brukar ta några sekunder. Kontrollera att värden har spelet öppet.'],
      ok: ['Ansluter', ''],
      lost: ['Tappade kontakten', 'Försöker igen.'],
      blocked: ['Nätet släpper inte igenom', 'Era nät tillåter inte direktkontakt. Prova att båda sitter på samma wifi, eller byt mellan wifi och mobilnät.'],
    }[s.link];
    return setScreen('wait', `<div class="panel"><h2>${head} ${esc(s.code)}</h2><p>${text}</p><button data-cmd="quit">Avbryt</button></div>`);
  }
  if (v.phase === 'lobby') {
    coach?.close();
    coach = null;
    table?.destroy();
    table = null;
    shownRound = 0;
    return setScreen('lobby', lobbyHtml(s, v));
  }
  if (!table) {
    table = new Table(s, menu, tour);
    app.prepend(table.el);
  }
  table.render();

  if (s.link === 'lost') return setScreen('over', `<div class="panel"><h2>Tappade kontakten med värden</h2><p>Försöker igen. Spelet fortsätter där ni var när värden är tillbaka.</p><button data-cmd="quit">Lämna spelet</button></div>`);
  if (v.phase === 'count') {
    const why = v.stage ? `<p>Alla har fastnat<br>Nu gäller ${E.STAGE_NAMES[v.stage].toLowerCase()}</p>` : '';
    setScreen('count', `${why}<div><b>3</b><b>2</b><b>1</b></div>`);
    return;
  }
  if (v.phase === 'end' || v.phase === 'match') {
    coach?.close();
    coach = null;
    if (shownRound === v.roundNo) return setScreen('over', scoreHtml(s, v));
    // Visa ropet först, sedan ställningen.
    if (splash === undefined) {
      navigator.vibrate?.([80, 40, 160]);
      splash = setTimeout(() => {
        splash = undefined;
        shownRound = v.roundNo;
        draw();
      }, v.outcome?.end === 'hets' ? 1700 : 1100);
    }
    const o = v.outcome;
    return setScreen('shout', o?.end === 'hets'
      ? `<b style="--t:${TEAM_COLORS[o.team]}">Hets!</b><span>${esc(v.names[o.team])}</span>`
      : '<b>Död omgång</b>');
  }
  const seat = s.client.team === null && v.phase !== 'setup'
    ? `<div class="panel"><p>Du tittar på. Välj ett lag att spela med:</p>${v.teams.map((t) => `<button data-cmd="team" data-v="${t}">${dot(t)} ${esc(v.names[t])}</button>`).join('')}</div>` : '';
  setScreen('seat', seat);
}

/** Är de avancerade inställningarna utfällda? */
let advanced = false;

const tensOf = (v: View, t: number) => v.tens[t] ?? E.TENS.normal;

/** Handikapp: antal tiokort per lag. Bara värden kan ändra, men alla ser vad som gäller. */
function handicapHtml(v: View, teams: number[]): string {
  const step = (t: number, n: number, label: string, name: string) =>
    `<button data-cmd="tens" data-v="${t}:${n}" aria-label="${label} för ${name}" ${n < E.TENS.min || n > E.TENS.max ? 'disabled' : ''}>${label === 'Färre tiokort' ? '−' : '+'}</button>`;
  const rows = teams
    .map((t) => {
      const name = esc(v.players.filter((p) => p.team === t).map((p) => p.name).join(' & '));
      const n = tensOf(v, t);
      return `<div class="set"><span>${dot(t)} ${name}</span><div class="stepper">${step(t, n - 1, 'Färre tiokort', name)}<output>${n}</output>${step(t, n + 1, 'Fler tiokort', name)}</div></div>`;
    })
    .join('');
  return `<section class="adv"><h3>Antal tiokort</h3><p class="fine">Tio är det vanliga. Färre gör det lättare för spelaren, fler gör det svårare.</p>${rows}</section>`;
}

function lobbyHtml(s: Session, v: View): string {
  const mine = s.client.team;
  const teams = [...new Set(v.players.map((p) => p.team))].filter((t): t is number => t !== null).sort((a, b) => a - b);
  const free = [0, 1, 2, 3, 4, 5, 6, 7].find((t) => !teams.includes(t));
  const alone = v.players.filter((p) => p.team === mine).length === 1;
  const rows = teams
    .map((t) => {
      const who = v.players
        .filter((p) => p.team === t)
        .map((p) => `<span class="who">${esc(p.name)}${p.bot ? ' <small>dator</small>' : p.id === v.host && s.code ? ' <small>värd</small>' : ''}${
          s.isHost && p.id !== v.host ? `<button class="x" data-cmd="kick" data-v="${p.id}" aria-label="Ta bort ${esc(p.name)}">×</button>` : ''}</span>`)
        .join('');
      const odd = tensOf(v, t) === E.TENS.normal ? '' : `<small>${tensOf(v, t)} tiokort</small>`;
      return `<li style="--t:${TEAM_COLORS[t]}"><i class="cardback"></i><div>${who}${odd}</div>${
        t !== mine && s.code ? `<button data-cmd="team" data-v="${t}">Byt hit</button>` : ''}</li>`;
    })
    .join('');
  const url = location.href;
  const web = location.protocol.startsWith('http');
  const invite = s.code
    ? `<section class="invite"><div><p>Spelkod</p><strong>${esc(s.code)}</strong>${
        web ? '<button data-cmd="share">Dela länk</button>' : ''}</div>${web ? qr(url) : ''}</section>`
    : '';
  const pick = <T extends string | number>(cmd: string, now: T, all: [T, string][]) =>
    `<div class="pick" role="group">${all.map(([k, l]) => `<button data-cmd="${cmd}" data-v="${k}" aria-pressed="${k === now}" ${s.isHost ? '' : 'disabled'}>${l}</button>`).join('')}</div>`;
  const bots = v.players.some((p) => p.bot);
  return `<div class="panel">
    <h2>${s.code ? 'Samla spelarna' : 'Öva mot datorn'}</h2>
    ${s.link === 'lost' ? '<p class="notice">Tappade kontakten med värden. Försöker igen.</p>' : ''}
    ${invite}
    <ul class="teams">${rows}</ul>
    <div class="acts">
      ${s.isHost && v.players.length < 8 ? '<button data-cmd="bot">Lägg till datorspelare</button>' : ''}
      ${!alone && free !== undefined ? `<button data-cmd="team" data-v="${free}">Eget lag</button>` : ''}
    </div>
    <div class="set"><span>Spela till</span>${pick('target', v.target, [[30, '30'], [50, '50'], [100, '100']])}</div>
    ${bots ? `<div class="set"><span>Datorns takt</span>${pick('pace', v.pace, [['lugn', 'Lugn'], ['vanlig', 'Vanlig'], ['snabb', 'Snabb']])}</div>` : ''}
    ${s.isHost ? `<button class="link adv-toggle" data-cmd="advanced" aria-expanded="${advanced}">${advanced ? 'Dölj avancerat' : 'Avancerat'}</button>${advanced ? handicapHtml(v, teams) : ''}` : ''}
    ${s.isHost
      ? `<button class="primary" data-cmd="start" ${teams.length < 2 ? 'disabled' : ''}>${teams.length < 2 ? 'Minst två lag behövs' : 'Dela ut korten'}</button>`
      : '<p class="fine">Värden delar ut när alla är med.</p>'}
    <div class="acts"><button class="link" data-cmd="rules">Så spelar man</button><button class="link" data-cmd="quit">Lämna</button></div>
  </div>`;
}

function qr(text: string): string {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return `<svg class="qr" viewBox="-2 -2 ${n + 4} ${n + 4}" role="img" aria-label="QR-kod med länk till spelet"><path fill="#fff" d="M-2-2h${n + 4}v${n + 4}h-${n + 4}z"/><path d="${d}"/></svg>`;
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n).replace('-', '−'));

function scoreHtml(s: Session, v: View): string {
  const tot = E.totals(v.history);
  const last = v.history.at(-1) ?? [];
  const order = [...v.teams].sort((a, b) => (tot.get(b)?.points ?? 0) - (tot.get(a)?.points ?? 0) || (tot.get(b)?.hets ?? 0) - (tot.get(a)?.hets ?? 0));
  const rows = order
    .map((t) => {
      const r = last.find((x) => x.team === t);
      const p = tot.get(t)?.points ?? 0;
      const why = !r ? 'stod över' : v.outcome?.end === 'dead' ? 'inga poäng' : `${r.shared} kort ute, ${r.tens} tiokort kvar`;
      return `<li style="--t:${TEAM_COLORS[t]}"><div class="line"><b>${esc(v.names[t])}</b><span>${r ? signed(r.points) : ''}</span><strong>${signed(p).replace('+', '')}</strong></div>
        <div class="bar2"><i style="width:${Math.max(0, Math.min(100, (p / v.target) * 100))}%"></i></div>
        <small>${why}${r?.hets ? ' · ropade hets' : ''}</small></li>`;
    })
    .join('');
  const won = v.phase === 'match';
  const title = won ? `${esc(v.names[v.leaders[0]])} vinner!`
    : v.leaders.length > 1 ? `Omspel mellan ${v.leaders.map((t) => esc(v.names[t])).join(' och ')}` : `Efter runda ${v.roundNo}`;
  return `<div class="panel score"><h2>${title}</h2><ol>${rows}</ol>
    ${s.isHost
      ? won ? '<button class="primary" data-cmd="lobby">Ny match</button>' : '<button class="primary" data-cmd="start">Nästa runda</button>'
      : `<p class="fine">Värden startar ${won ? 'en ny match' : 'nästa runda'}.</p>`}
    <p class="fine">Först till ${v.target}</p></div>`;
}

function menu() {
  const s = session!;
  const v = s.client.view!;
  const active = ['setup', 'count', 'play'].includes(v.phase);
  openDialog(`<h2>${s.code ? `Spel ${esc(s.code)}` : 'Övningsspel'}</h2>
    ${s.client instanceof Lesson || !active ? '' : '<button data-cmd="tour">Förklara bordet</button>'}
    <button data-cmd="rules">Så spelar man</button>
    ${s.isHost && active ? '<button data-cmd="abort">Avbryt rundan utan poäng</button>' : ''}
    ${s.isHost ? '<button data-cmd="lobby">Avsluta matchen</button>' : ''}
    <button data-cmd="quit">${s.isHost && s.code ? 'Stäng spelet för alla' : 'Lämna spelet'}</button>
    <button class="primary" data-close>Spela vidare</button>`);
}

document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
  if (!b || !session) return;
  const v = b.dataset.v ?? '';
  const c = b.dataset.cmd!;
  if (c === 'rules') return showRules();
  if (c === 'tour') {
    dialog.close();
    return tour();
  }
  if (c === 'quit') return quit();
  if (c === 'share') return void share(b);
  if (c === 'advanced') {
    advanced = !advanced;
    return draw();
  }
  if (c === 'tens') {
    const [team, n] = v.split(':').map(Number);
    return session.client.cmd({ c: 'tens', team, n });
  }
  const cmds: Record<string, Cmd> = {
    bot: { c: 'bot' }, start: { c: 'start' }, abort: { c: 'abort' }, lobby: { c: 'lobby' },
    kick: { c: 'kick', id: v }, team: { c: 'team', team: Number(v) }, target: { c: 'target', n: Number(v) }, pace: { c: 'pace', pace: v as Pace },
  };
  session.client.cmd(cmds[c]);
  if (dialog.open) dialog.close();
});

async function share(b: HTMLElement) {
  const url = location.href;
  try {
    if (navigator.share) return await navigator.share({ title: 'Hets', text: 'Spela Hets med mig', url });
    await navigator.clipboard.writeText(url);
    b.textContent = 'Länken är kopierad';
  } catch (err) {
    if ((err as Error).name !== 'AbortError') openDialog(`<h2>Länk till spelet</h2><p class="url">${esc(url)}</p><button class="primary" data-close>Stäng</button>`);
  }
}

/** Håll skärmen tänd. Slocknar värdens skärm stannar spelet för alla. */
let lock: WakeLockSentinel | null = null;
async function stayAwake() {
  try {
    if (session && (!lock || lock.released)) lock = await navigator.wakeLock.request('screen');
  } catch {
    /* stöds inte eller nekades */
  }
}
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void stayAwake());

const spruce = (x: number, y: number, h: number, c: string) => {
  const w = h * 0.42;
  const tier = (t: number, b: number, k: number) => `M${x} ${y - h * t}Q${x + w * k * 0.3} ${y - h * (b + 0.12)} ${x + w * k} ${y - h * b}Q${x} ${y - h * (b - 0.07)} ${x - w * k} ${y - h * b}Q${x - w * k * 0.3} ${y - h * (b + 0.12)} ${x} ${y - h * t}z`;
  return `<path fill="${c}" d="${tier(1, 0.62, 0.45)}${tier(0.8, 0.36, 0.72)}${tier(0.58, 0.08, 1)}M${x - 3} ${y}v${-h * 0.1}h6v${h * 0.1}z"/>`;
};
const scenery = `<svg class="scene" viewBox="0 0 800 520" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#173a54"/><stop offset=".62" stop-color="#4f7f93"/><stop offset="1" stop-color="#f0b98f"/></linearGradient>
  <linearGradient id="sn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#b9d3e2"/></linearGradient></defs>
  <path fill="url(#sky)" d="M0 0h800v520H0z"/>
  <path fill="#7fa3b1" d="M0 330Q120 235 230 290T470 262T800 300V520H0z"/>
  <path fill="#dbe8ee" d="M96 268Q120 250 140 254L160 276 138 270 120 282zM420 266Q455 250 480 256L500 274 470 268 450 278z"/>
  ${[[40, 372, 120], [96, 384, 150], [700, 380, 160], [762, 376, 124], [650, 374, 104], [250, 368, 90], [205, 372, 112]].map(([x, y, h]) => spruce(x, y, h, '#2f5a5c')).join('')}
  <path fill="url(#sn)" d="M0 372Q200 340 420 366T800 358V520H0z"/>
  <g><path fill="#8f2d1f" d="M470 268h190v112H470z"/><path fill="#6f2117" d="M590 268h70v112h-70z"/>
  <path stroke="#7a2519" stroke-width="2" d="${Array.from({ length: 11 }, (_, i) => `M${482 + i * 17} 268v112`).join('')}"/>
  <path fill="#2f2a2c" d="M452 272l40-66h146l40 66z"/><path fill="#fff" d="M448 274q-4-10 6-20l34-52q4-6 12-6h132q8 0 12 6l36 54q8 12 2 18-10 6-22-2-14 8-30 0-18 8-36 0-20 8-38 0-18 8-38 0-18 8-34 0-14 8-36 2z"/>
  <path fill="#5c3a30" d="M606 176h22v34h-22z"/><path fill="#fff" d="M602 170h30v10h-30z"/>
  <path fill="#fff" d="M466 268h9v112h-9zM586 268h8v112h-8zM655 268h9v112h-9zM496 292h72v56h-72zM612 296h28v84h-28z"/>
  <path fill="#ffc861" d="M502 298h27v44h-27zM535 298h27v44h-27z"/><path fill="#fff" d="M502 318h60v4h-60z"/><path fill="#3a5f55" d="M617 301h18v79h-18z"/></g>
  <path fill="#ffd98a" opacity=".55" d="M490 382h84l30 40H462z"/>
  <path fill="url(#sn)" d="M0 410Q180 372 380 412T800 396V520H0z"/>
  ${[[150, 436, 176], [56, 452, 214], [748, 440, 196]].map(([x, y, h]) => spruce(x, y, h, '#17383b')).join('')}
  <path fill="#e9f2f6" d="M0 452Q210 420 420 456T800 446V520H0z"/>
</svg>`;

const back = remembered();
const wanted = cleanCode(location.hash.slice(1));
if (!DEMO && back && (!wanted || wanted === back.code))
  start(() => (back.host ? hostGame(back.code, getName() || 'Värd', onEvent, true) : joinGame(back.code, getName() || 'Spelare', onEvent)));
else home();
addEventListener('hashchange', () => !session && home());
