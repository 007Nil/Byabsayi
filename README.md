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
| `MAX_ROOMS` | `4` | Rooms that may exist at once, up to 9,999. One address may still open only 2 of them |
| `SAVE_FILE` | none | Full path of a file that keeps the games while the server restarts. Without it, a restart ends them |
| `CORS_ORIGIN` | `http://localhost:5173`, or none with `NODE_ENV=production` | Other sites whose pages may connect, comma-separated. The page the server itself serves always may |
| `SERVER_URL` | `http://127.0.0.1:3001` | Where the client's development server forwards sockets |

## Production

[docs/deploy.md](docs/deploy.md) goes through a whole deployment with nginx, systemd and Let's Encrypt, with the game at `/byabsayi/`, and how to update it. The rest of this section applies to any setup.

Run **exactly one** instance: rooms live in the memory of one process.

**Restarts.** With `SAVE_FILE` set, games are written there on shutdown and up to 30 seconds after a change, and are restored at start; players return to their seats by themselves. Without it a restart ends every game. The file is readable only by the server's user and holds the keys to every seat, so never publish it, and do not let two servers use the same one. A file that is damaged or from an incompatible version is set aside as `<file>.refused`, and the server starts without those games. Chat is not saved, though open pages keep theirs.

**Old pages.** The server tells each page which build of the client it has, and a page from another build reloads itself once.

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
| Rooms | 4 (`MAX_ROOMS` changes it), and 2 per address that created them, whether or not the creator is still there; a room that has not started its game within 30 minutes is closed |
| Room attempts per address | 10 creations, 30 joins and 120 rejoins a minute |
| Connections | 2,000, and 50 per address (per /64 network for IPv6) |
| New connections per address | 60 a minute, refused ones included |
| Removing players and choosing the length | 20 in 10 seconds for each host |
| Messages per connection | 60 in 10 seconds, then it is closed |
| Waiting for a slow connection | 100 messages, or 1 MB handed to the network, then it is closed |
| Connection without a seat | closed after 2 minutes |

Refusing a connection still costs the server some work. In the load test one address reconnecting as fast as it can keeps play smooth but uses most of a core, so limit new connections per address in the proxy or firewall as well, as the nginx configuration in the deployment guide does.

## Rules in the game

When a game is over, the host can press **Play again**. That takes everyone who is still there, bots included, back to the waiting room with the same code and settings. If the host is gone, another player becomes host once the host's grace period is over.

**How to play**, on the home screen and at the top of a game, has the rules in short. Its numbers come from `shared/`, so they are always the ones in force.

## Short game

The host can choose **Short, 20 rounds** in the waiting room. The full game, played until one player is left, is the default, and **Play again** keeps the choice.

- In a round, everyone still in the game has one turn, in seat order. A turn missed by somebody who is away counts, and extra rolls for doubles belong to the same turn. The round is shown at the top.
- The game ends with the last turn of round 20. That turn is played to its end, with its auctions and debts; open offers close. If only one player is left before that, they win at once.
- The richest player wins. Cash, deeds at their price and buildings at all they cost to put up count; jail-free cards do not. A mortgaged deed counts at its price less what redeeming it costs.
- On a tie, more cash wins, then more deeds, then the later seat, which had its turns after the others.

## Ending a game early

Anyone still in a game, short or full, can stop it for everyone: **Leave game** at the top, then **Ask to end the game**. If everybody agrees, the richest player wins, counted and ranked as at the end of a short game.

- The people who are still in the game vote, as long as they are connected or have been away for less than a minute. Bots, spectators and players away for longer do not, but bots and absent players are ranked and can win. With nobody else to ask, the game ends at once.
- Play goes on during the vote. One **Keep playing** closes it, also from someone who had agreed. It lapses after about one round, and the same player can ask again only then.
- Once all have agreed it is final. A move, card, auction or debt is finished first; a deed that could still be bought stays unsold, and open offers close.
- Leaving without a vote still puts the player out, with their property going to the bank. If everyone just disconnects, the game waits, and the room closes after 10 minutes without a winner.

## Removing and muting players

**Removing.** The host can remove another person: with the X in the waiting room, or by tapping the player during a game. In the waiting room that frees the seat. During a game a bot plays on in it, with the same cash, deeds, buildings, position, bids and debts, and open offers with that player close. It cannot be undone.

The removed player's seat stops working at once and their page says why. They cannot return to that room, not even for the next game there. The room knows them by a random number kept in their browser, which other players never see. This stops an easy return, not a determined one: there are no accounts, so a private window, another browser or cleared site data gets past it. Their address is not used, because it would shut out friends on the same Wi-Fi. During a game nobody can join anyway.

**Muting.** Tap a player, then **Mute**, to hide their chat messages, on your screen only and for that room. Nobody is told, and **Unmute** brings the messages back.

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

To release it, tap **Redeem** on the same card. That costs the mortgage value plus 10%, so a deed mortgaged for ₹1,600 costs ₹1,760. It is possible only on the player's own turn, after moving and before **End turn**. The card says so too, with any cash still missing, and the list of deeds shows the cost.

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

- A bot never becomes host, never keeps a room open and never replaces a player who is away, unless the host removes them.
- The clock runs while someone who is still in the game is connected. Once every person is out, the bots play on for anyone still watching.

## Layout

- `shared/` - types, constants, board, building cost and card data (validated on load), and the socket contract in `src/types/events.ts`
- `server/src/engine/` - the rules as a pure function, `applyAction(state, action, deps)`; no I/O, timers or mutation
- `server/src/bots/` - what a bot does next, as a pure function of the public state
- `server/src/rooms/` - seats, the single deadline timer per room, the bots' timer, room lifetimes, the save file (`persistence.ts`, and `savedState.ts` which checks what it reads), and the allowlist that builds public state
- `server/src/sockets/` - payload validation, client addresses, origins, connection and rate limits, and event handlers
- `server/src/text.ts` - cleaning names and chat; `server/src/http.ts` - security headers and error pages
- `client/src/net/` - the connection: seats, reconnecting, and sending moves
- `client/src/store.ts` - the latest state from the server, plus what is still being animated
- `client/src/game/` - board geometry, animation timeline, and which deed buttons to enable (the server always decides)
- `client/src/components/` - screens, board, dice and panels
- `shared/src/rules.ts` - rules the server enforces and the client and bots consult, such as whether a trade or a building is possible
- `docs/deploy.md` - the deployment guide; `scripts/deploy.sh` - the script that updates a server set up that way, tested by `scripts/deploy.test.ts`
- `e2e/` - the browser tests: `run.ts` works out a seeded game in the engine, then repeats it through the interface; `controls.ts`, `trade.ts`, `bots.ts`, `connection.ts`, `restart.ts`, `rematch.ts`, `removal.ts`, `short.ts` and `endVote.ts` cover the rest. `load.ts` is the load test

`SIM_GAMES=400 npm test` runs a deeper random-game consistency check, at about two seconds a game; the default is 16 games. `BOT_GAMES=100 BOT_STATS=1 npx vitest run server/test/bots.test.ts --reporter=verbose` plays more games between bots and prints how they went.

GitHub runs the type checks, unit tests and build on every push and pull request (`.github/workflows/ci.yml`). Starting that workflow by hand from the Actions tab also runs the browser tests. It never deploys.

The browser tests need Chrome at `/usr/bin/google-chrome`, or set `CHROME` to its path. `E2E_SHOTS=<folder>` saves screenshots of every screen.

## License

[MIT](LICENSE)
