import { Client, type ClientEvent } from './client';
import { Host, newId } from './host';
import { connect, type Net } from './net';
import type { ToClient, ToHost } from './protocol';

export type Link = 'connecting' | 'ok' | 'lost' | 'blocked';

const store = {
  get(s: () => Storage, k: string) {
    try {
      return s().getItem(k);
    } catch {
      return null;
    }
  },
  set(s: () => Storage, k: string, v: string | null) {
    try {
      if (v === null) s().removeItem(k);
      else s().setItem(k, v);
    } catch {
      /* lagring avstängd: spelet fungerar ändå, men kan inte återupptas */
    }
  },
};
const tab = () => sessionStorage;
const disk = () => localStorage;

export const getName = () => store.get(disk, 'hets-namn') ?? '';
export const setName = (n: string) => store.set(disk, 'hets-namn', n);

/** Fliken minns vilket spel den är med i, så att en omladdning hittar tillbaka. */
export const remembered = (): { code: string; host: boolean } | null =>
  JSON.parse(store.get(tab, 'hets-spel') ?? 'null');

function secret(): string {
  let s = store.get(tab, 'hets-hemlighet');
  if (!s) {
    s = newId() + newId();
    store.set(tab, 'hets-hemlighet', s);
  }
  return s;
}

export interface Session {
  code: string | null;
  isHost: boolean;
  link: Link;
  client: Client;
  leave(): void;
}

type Listener = (e: ClientEvent | { e: 'link' }) => void;

/** Skapa ett spel. code = null ger ett övningsspel helt utan nätverk. */
export function hostGame(code: string | null, name: string, on: Listener, resume = false): Session {
  const ME = 'värd';
  let net: Net | null = null;
  const me = secret();
  const queue: ToClient[] = [];
  const toClient = (m: ToClient) => {
    // Samma väg som för övriga spelare: kopiera och leverera asynkront.
    queue.push(structuredClone(m));
    queueMicrotask(() => client.receive(queue.shift()!));
  };
  const client = new Client((m) => host.receive(ME, structuredClone(m)), on);
  const host = new Host(
    me,
    (conn, m) => (conn === ME ? toClient(m) : net?.send(conn, m)),
    code ? (json) => store.set(tab, 'hets-läge', json) : undefined,
    resume ? store.get(tab, 'hets-läge') : null,
  );
  if (code) {
    store.set(tab, 'hets-spel', JSON.stringify({ code, host: true }));
    net = connect(code, {
      join() {},
      leave: (p) => host.disconnect(p),
      msg: (p, m) => host.receive(p, m as ToHost),
      blocked() {},
    });
  }
  client.join(me, name);
  return {
    code, isHost: true, link: 'ok', client,
    leave() {
      host.close();
      net?.close();
      if (code) store.set(tab, 'hets-spel', null);
    },
  };
}

export function joinGame(code: string, name: string, on: Listener): Session {
  let hostPeer: string | null = null;
  const me = secret();
  const setLink = (l: Link) => {
    if (s.link === l) return;
    s.link = l;
    on({ e: 'link' });
  };
  const client = new Client((m) => hostPeer && net.send(hostPeer, m), on);
  const hello = (p: string) => net.send(p, { t: 'join', secret: me, name });
  const net: Net = connect(code, {
    // Vi vet inte vem som är värd. Bara värden svarar på en anslutning.
    join: (p) => !hostPeer && hello(p),
    leave(p) {
      if (p !== hostPeer) return;
      hostPeer = null;
      setLink('lost');
    },
    msg(p, m) {
      if (m?.t !== 'state' && m?.t !== 'no') return;
      if (!hostPeer) {
        hostPeer = p;
        client.reset();
        setLink('ok');
      }
      if (p === hostPeer) client.receive(m);
    },
    blocked: () => !hostPeer && setLink('blocked'),
  });
  const retry = setInterval(() => {
    if (!hostPeer) net.peers().forEach(hello);
  }, 3000);
  store.set(tab, 'hets-spel', JSON.stringify({ code, host: false }));
  const s: Session = {
    code, isHost: false, link: 'connecting', client,
    leave() {
      client.cmd({ c: 'leave' });
      clearInterval(retry);
      store.set(tab, 'hets-spel', null);
      setTimeout(() => net.close(), 300);
    },
  };
  return s;
}
