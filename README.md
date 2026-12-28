# Byabsayi

A real-time, multiplayer web version of the Indian "Business" board game, run by an authoritative Node.js + Socket.io server.

**Status:** Milestone 3 - a complete game in the browser, on desktop and phones, with trading and computer players.

## Run

Needs Node 22 or newer.

```sh
npm install
npm run dev        # server on 3001 and client on http://localhost:5173, both reloading
npm run build      # compile shared and server, and bundle the client
npm start          # run the built game on http://localhost:3001
npm test           # unit and socket tests
npm run typecheck
npm run test:e2e   # builds, then plays full games, trades and bot games in Chrome (several minutes)
```

`npm start` serves the client from `client/dist` when it has been built. `GET /health` reports whether the server is up. `npm run dev` does not watch `shared/` for the server; restart it after changing shared code.

**Trying two players on one computer:** tabs in the same browser share one seat, so a second tab takes over from the first. Use a private window or another browser for the second player.

**Playing from a phone on the same network:** run `npm run build && npm start` and open `http://<this computer's address>:3001` on every device. Open it by that address on the host too, so the invitation link works for the others.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3001` | HTTP and WebSocket port |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed browser origins, comma-separated. Not needed when the server serves the client |
| `SERVER_URL` | `http://localhost:3001` | Where the client's development server forwards sockets |

## Building

A player who owns all three cities of a colour, none of them mortgaged, can build there on their turn. Each city goes from one to three houses, then a factory, then a hotel, and each step replaces what stood before.

| Colour | House | Factory | Hotel |
| --- | --- | --- | --- |
| Brown | ₹500 | ₹750 | ₹1,000 |
| Sky | ₹800 | ₹1,200 | ₹1,600 |
| Pink | ₹1,000 | ₹1,500 | ₹2,000 |
| Orange | ₹1,200 | ₹1,800 | ₹2,400 |
| Red | ₹1,500 | ₹2,250 | ₹3,000 |
| Blue | ₹2,000 | ₹3,000 | ₹4,000 |

- Cities of a colour are built up and sold down evenly, never more than one step apart.
- The bank has 24 houses, 10 factories and 10 hotels. When it has none of a kind left, nobody can build that kind until one is returned.
- Selling pays half of what the top building cost. It is always allowed, even when the bank has too few smaller buildings to put back.

## Trading

The player whose turn it is can trade with anyone once they have moved (**Trade**, beside **End turn**), and anyone can make them an offer. A deal can include cash, deeds and jail-free cards, and each side must give something. The other player accepts, declines or counters.

- A city cannot be traded while any city of its colour has buildings. Mortgaged deeds change hands as they are, with no fee.
- There is one open offer at a time from one player to another; a new one replaces it. Each player may send 6 offers every 15 seconds.
- An offer closes when the turn moves on, either player leaves, or anything it promises is spent, sold, mortgaged or redeemed. Offers never extend the turn's clock.

## Bots

The host can add bots in the waiting room, one at a time or to fill every seat, so one person can start a game alone. Bots buy, bid, build, trade and get out of debt by the same rules as people, and see only what every player sees. They answer offers within a few seconds and leave their own offers open for 30.

- A bot never becomes host, never keeps a room open and never replaces a player who is away.
- The clock runs while someone who is still in the game is connected. Once every person is out, the bots play on for anyone still watching.

## Layout

- `shared/` - types, constants, board, building cost and card data (validated on load), and the socket contract in `src/types/events.ts`
- `server/src/engine/` - the rules as a pure function, `applyAction(state, action, deps)`; no I/O, timers or mutation
- `server/src/bots/` - what a bot does next, as a pure function of the public state
- `server/src/rooms/` - seats, the single deadline timer per room, the bots' timer, room lifetimes, and the allowlist that builds public state
- `server/src/sockets/` - payload validation, rate limits and event handlers
- `client/src/net/` - the connection: seats, reconnecting, and sending moves
- `client/src/store.ts` - the latest state from the server, plus what is still being animated
- `client/src/game/` - board geometry, animation timeline, and which deed buttons to enable (the server always decides)
- `client/src/components/` - screens, board, dice and panels
- `shared/src/rules.ts` - rules the server enforces and the client and bots consult, such as whether a trade or a building is possible
- `e2e/` - the browser tests: `run.ts` works out a seeded game in the engine, then repeats it through the interface; `controls.ts`, `trade.ts` and `bots.ts` cover the rest

Rooms live in memory, so restarting the server ends every game.

Room create/join/rejoin attempts are limited per client address. Behind a reverse proxy all clients share the proxy's address, so raise or replace that limit before deploying that way.

`SIM_GAMES=400 npm test` runs a deeper random-game consistency check. `BOT_GAMES=100 BOT_STATS=1 npx vitest run server/test/bots.test.ts --reporter=verbose` plays more games between bots and prints how they went.

The browser tests need Chrome at `/usr/bin/google-chrome`, or set `CHROME` to its path. `E2E_SHOTS=<folder>` saves screenshots of every screen.
