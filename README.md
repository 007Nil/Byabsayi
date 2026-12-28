# Byabsayi

A real-time, multiplayer web version of the Indian "Business" board game, run by an authoritative Node.js + Socket.io server.

**Status:** a complete game for 2 to 6 players in the browser, on desktop and phones, with trading, live auctions, computer players, and houses, factories and hotels.

## Run

Needs Node 22 or newer.

```sh
npm install
npm run dev        # server on 3001 and client on http://localhost:5173, both reloading
npm run build      # compile shared and server, and bundle the client
npm start          # run the built game on http://localhost:3001
npm run start:prod # the same with NODE_ENV=production; see Production
npm test           # unit and socket tests
npm run typecheck
npm run test:e2e   # builds, then plays full games, trades and bot games in Chrome (several minutes)
npm run test:load  # builds, then loads a local production server up to 500 rooms (about ten minutes)
```

`npm start` serves the client from `client/dist` when it has been built. `GET /health` reports whether the server is up. `npm run dev` does not watch `shared/` for the server; restart it after changing shared code.

**Trying two players on one computer:** tabs in the same browser share one seat, so a second tab takes over from the first. Use a private window or another browser for the second player.

**Playing from a phone on the same network:** run `npm run build && HOST=0.0.0.0 npm start` and open `http://<this computer's address>:3001` on every device. Open it by that address on the host too, so the invitation link works for the others.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3001` | HTTP and WebSocket port |
| `HOST` | `127.0.0.1` | Address to listen on. Only this machine can connect by default, which is right behind a reverse proxy. `0.0.0.0` lets the local network in |
| `PUBLIC_ORIGIN` | none | Where players open the game, such as `https://game.example`. Named in the content security policy; with `https` it also turns on HSTS |
| `TRUST_PROXY_HOPS` | `0` | Reverse proxies in front of the server. `0` ignores `X-Forwarded-For` |
| `CORS_ORIGIN` | `http://localhost:5173`, or none with `NODE_ENV=production` | Other sites whose pages may connect, comma-separated. The page the server itself serves always may |
| `SERVER_URL` | `http://127.0.0.1:3001` | Where the client's development server forwards sockets |

## Production

[docs/deploy.md](docs/deploy.md) goes through a whole deployment with nginx, systemd and Let's Encrypt, with the game at `/byabsayi/`, and how to update it. The rest of this section applies to any setup.

Run **exactly one** instance: rooms live in the memory of one process. Restarting or updating it ends every game, so pick a quiet moment; the home screen warns players of this.

```sh
npm ci && npm run build    # needs the development packages
npm ci --omit=dev          # then drop them; dist/ stays
```

Run it as an ordinary user, never root, listening only on the machine itself:

```sh
HOST=127.0.0.1 TRUST_PROXY_HOPS=1 PUBLIC_ORIGIN=https://game.example npm run start:prod
```

A service manager should instead set `NODE_ENV=production` and run `node server/dist/index.js` directly, so that its stop signal reaches the server. Shutdown is forced after 10 seconds.

HTTPS comes from a reverse proxy in front, which must pass WebSockets through. With Caddy instead of nginx, a complete Caddyfile, with certificates and WebSockets handled by Caddy:

```
game.example {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3001
}
```

**Proxy hops.** Limits are counted per client address, so the server has to know which address is the player's. Set `TRUST_PROXY_HOPS` to the number of proxies that each add an address to `X-Forwarded-For`: 1 for nginx or Caddy alone, 2 with a CDN in front of it (Caddy must then be told to trust the CDN, or it discards what the CDN sent). Too low, and all players share one proxy's limits. Too high, and players can invent addresses to escape the limits.

To check it, restart the server, open the game from a phone on mobile data and create a room. The server logs `First connection counted as ...` once per start. That must be the phone's public address (for IPv6, its first four groups), not the proxy's. Then make sure the game's own port cannot be reached from outside, since anyone who skips the proxy can write the header themselves.

Limits, set in `server/src/config.ts`:

| What | Limit |
| --- | --- |
| Rooms | 500, and 10 per address that created them, whether or not the creator is still there; a room that has not started its game within 30 minutes is closed |
| Room attempts per address | 10 creations, 30 joins and 120 rejoins a minute |
| Connections | 2,000, and 50 per address (per /64 network for IPv6) |
| New connections per address | 60 a minute, refused ones included |
| Messages per connection | 60 in 10 seconds, then it is closed |
| Waiting for a slow connection | 100 messages, or 1 MB handed to the network, then it is closed |
| Connection without a seat | closed after 2 minutes |

Refusing a connection still costs the server some work. In the load test one address reconnecting as fast as it can keeps play smooth but uses most of a core, so limit new connections per address in the proxy or firewall as well, as the nginx configuration in the deployment guide does.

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

## Mortgages

A player short of cash can mortgage a deed for half its price: open **Deeds**, tap the deed, then **Mortgage**. Every building in its colour has to be sold first. A mortgaged deed earns no rent, and nothing can be built in its colour.

To release it, tap **Redeem** on the same card. That costs the mortgage value plus 10%, so a deed mortgaged for ₹1,600 costs ₹1,760. It is possible only on the player's own turn, after moving and before **End turn**.

## Trading

The player whose turn it is can trade with anyone once they have moved (**Trade**, beside **End turn**), and anyone can make them an offer. A deal can include cash, deeds and jail-free cards, and each side must give something. The other player accepts, declines or counters.

- A city cannot be traded while any city of its colour has buildings. Mortgaged deeds change hands as they are, with no fee.
- There is one open offer at a time from one player to another; a new one replaces it. Each player may send 6 offers every 15 seconds.
- An offer closes when the turn moves on, either player leaves, or anything it promises is spent, sold, mortgaged or redeemed. Offers never extend the turn's clock.

## Who owns what

Each owned tile has a plate on its outer edge in its owner's colour, with their avatar. No two players in a room have the same avatar: whoever asks for one that is taken gets the first free one.

**Deeds** switches between a player's own deeds and **Available**, the ones nobody has bought yet, with who holds the rest of each group. That list is only for information: a deed is bought by landing on it or by winning its auction.

**Show on board**, in that list and in any player's deeds, dims every other tile until the next tap or Escape. With a mouse or the keyboard, pointing at a player's row beside the board does the same.

## Bots

The host can add bots in the waiting room, one at a time or to fill every seat, so one person can start a game alone. Bots buy, bid, build, trade and get out of debt by the same rules as people, and see only what every player sees. They answer offers within a few seconds and leave their own offers open for 30.

- A bot never becomes host, never keeps a room open and never replaces a player who is away.
- The clock runs while someone who is still in the game is connected. Once every person is out, the bots play on for anyone still watching.

## Layout

- `shared/` - types, constants, board, building cost and card data (validated on load), and the socket contract in `src/types/events.ts`
- `server/src/engine/` - the rules as a pure function, `applyAction(state, action, deps)`; no I/O, timers or mutation
- `server/src/bots/` - what a bot does next, as a pure function of the public state
- `server/src/rooms/` - seats, the single deadline timer per room, the bots' timer, room lifetimes, and the allowlist that builds public state
- `server/src/sockets/` - payload validation, client addresses, origins, connection and rate limits, and event handlers
- `server/src/text.ts` - cleaning names and chat; `server/src/http.ts` - security headers and error pages
- `client/src/net/` - the connection: seats, reconnecting, and sending moves
- `client/src/store.ts` - the latest state from the server, plus what is still being animated
- `client/src/game/` - board geometry, animation timeline, and which deed buttons to enable (the server always decides)
- `client/src/components/` - screens, board, dice and panels
- `shared/src/rules.ts` - rules the server enforces and the client and bots consult, such as whether a trade or a building is possible
- `docs/deploy.md` - the deployment guide
- `e2e/` - the browser tests: `run.ts` works out a seeded game in the engine, then repeats it through the interface; `controls.ts`, `trade.ts`, `bots.ts` and `connection.ts` cover the rest. `load.ts` is the load test

`SIM_GAMES=400 npm test` runs a deeper random-game consistency check. `BOT_GAMES=100 BOT_STATS=1 npx vitest run server/test/bots.test.ts --reporter=verbose` plays more games between bots and prints how they went.

The browser tests need Chrome at `/usr/bin/google-chrome`, or set `CHROME` to its path. `E2E_SHOTS=<folder>` saves screenshots of every screen.

## License

[MIT](LICENSE)
