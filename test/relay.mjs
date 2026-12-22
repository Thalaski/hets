// Minimalt Nostr-relä för lokala tester: node test/relay.mjs [port]
import { WebSocketServer } from 'ws';

export function startRelay(port = 7777) {
  const wss = new WebSocketServer({ port });
  const subs = new Map();
  const match = (f, e) =>
    (!f.kinds || f.kinds.includes(e.kind)) &&
    (!f.since || e.created_at >= f.since) &&
    Object.entries(f).every(([k, v]) => k[0] !== '#' || e.tags.some((t) => t[0] === k[1] && v.includes(t[1])));
  wss.on('connection', (ws) => {
    subs.set(ws, new Map());
    ws.on('close', () => subs.delete(ws));
    ws.on('message', (raw) => {
      const [type, a, ...rest] = JSON.parse(raw);
      if (type === 'REQ') {
        subs.get(ws).set(a, rest);
        ws.send(JSON.stringify(['EOSE', a]));
      } else if (type === 'CLOSE') subs.get(ws).delete(a);
      else if (type === 'EVENT') {
        ws.send(JSON.stringify(['OK', a.id, true, '']));
        for (const [peer, s] of subs)
          for (const [id, filters] of s) if (filters.some((f) => match(f, a))) peer.send(JSON.stringify(['EVENT', id, a]));
      }
    });
  });
  return wss;
}
if (process.argv[1] === new URL(import.meta.url).pathname) startRelay(Number(process.argv[2]) || 7777);
