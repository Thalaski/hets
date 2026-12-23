# Hets

Kortspelet Hets för 2–8 spelare i webbläsaren. Bygger på
[Norrländska hetsförbundets regler](https://norrlandskahetsforbundet.wordpress.com/hur-man-spelar/).

Appen är en enda statisk `index.html`. Det finns ingen spelserver: den som skapar spelet är värd, och de andra
kopplar upp sig direkt mot värdens webbläsare över WebRTC. Publika Nostr-reläer används bara för att webbläsarna ska
hitta varandra (via [Trystero](https://github.com/dmotz/trystero)).

    npm install
    npm run dev      # utveckling
    npm test         # regler, värd och klient
    npm run build    # dist/index.html, lägg den på valfri https-adress
    npm run e2e      # tre spelare över riktig WebRTC mot ett lokalt relä (kräver Chrome)

| Fil | Ansvar |
| --- | --- |
| `src/engine.ts` | Reglerna. Ren logik utan nätverk och DOM. |
| `src/host.ts` | Värden: avgör allt, rundor, poäng, datorspelare. |
| `src/client.ts` | Spelaren: visar egna drag direkt och rättar sig efter värden. |
| `src/net.ts` | WebRTC. Här läggs TURN-servrar till vid behov. |
| `src/table.ts` | Spelbordet: layout, animation, tryck och dragning. |
| `src/court.ts` | Figurerna på knekt, dam och kung. |
| `src/coach.ts` | Guiden som pekar ut delar av bordet, och beskrivningen av bordet. |
| `src/lesson.ts` | Nybörjarrundan: bestämt upplägg och ett drag i taget. |
| `src/main.ts` | Startsida, lobby, poäng och meny. |

## Protokollet

`public/protokoll/` är en fristående sida för att föra protokoll när man spelar med riktiga kort. Den publiceras på
`/protokoll/`, delar ingen kod med spelet och sparar matcherna i webbläsaren (`localStorage`, nyckeln `hetsprotokoll`).
Statistiken räknas fram ur de sparade matcherna, så äldre sparat format måste fortsätta gå att läsa. `npm run test:protokoll` provkör den.

## Bra att veta

- Värdens flik måste vara öppen. Laddas den om återupptas spelet i samma flik.
- Utan TURN-server kan vissa mobilnät och företagsnät stoppa direktkontakten.
- Värden har ingen nätverksfördröjning och därmed en liten fördel när två lägger samtidigt.
- Matchen vinns vid minst 100 poäng, enligt sidan Fler regler och turneringsreglerna.
- I sista steget när alla fastnat vänds ett kort i taget. Alternativet att ta högen i handen finns inte med.
- Straffreglerna för turneringar finns inte med.
