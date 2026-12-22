import { joinRoom } from 'trystero';
import type { ToClient, ToHost } from './protocol';

/**
 * WebRTC via Trystero. Publika Nostr-reläer används bara för att webbläsarna
 * ska hitta varandra. Själva spelet går direkt mellan spelarna.
 */
const APP_ID = 'hets-kortspel-webrtc-1';

/**
 * Valfria TURN-servrar för nät där direktkontakt inte går (vissa mobilnät och
 * företagsnät). Exempel: [{ urls: 'turn:turn.example.com', username: 'u', credential: 'p' }]
 */
const TURN_SERVERS: { urls: string | string[]; username?: string; credential?: string }[] = [];

export type Wire = ToHost | ToClient;
export interface Net {
  send(peer: string, m: Wire): void;
  peers(): string[];
  close(): void;
}

export function connect(
  code: string,
  on: { join(peer: string): void; leave(peer: string): void; msg(peer: string, m: Wire): void; blocked(): void },
): Net {
  // Lokala tester kan peka ut ett eget relä: ?relay=ws://localhost:7777
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const relay = local ? new URLSearchParams(location.search).get('relay') : null;
  const room = joinRoom(
    {
      appId: APP_ID,
      password: code,
      identity: 'none',
      ...(TURN_SERVERS.length ? { turnConfig: TURN_SERVERS } : {}),
      ...(relay ? { relayConfig: { urls: [relay] } } : {}),
    },
    code,
  );
  const wire = room.makeAction<string>('hets');
  wire.onMessage((data, { peerId }) => {
    let m: Wire;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    on.msg(peerId, m);
  });
  room.onPeerJoin(({ peerId }) => on.join(peerId));
  room.onPeerLeave(({ peerId }) => on.leave(peerId));
  room.onError((e) => {
    console.warn('Anslutning:', e.code, e.message);
    if (e.code === 'peer-connect-failed') on.blocked();
  });
  return {
    send: (peer, m) => void wire.send(JSON.stringify(m), { target: peer }).catch(() => {}),
    peers: () => Object.keys(room.getPeers()),
    close: () => void room.leave(),
  };
}

const LETTERS = 'ABCDEFGHJKLMNPRSTUVXYZ';
export const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(5)), (n) => LETTERS[n % LETTERS.length]).join('');
export const cleanCode = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
