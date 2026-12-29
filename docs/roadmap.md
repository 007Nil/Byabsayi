# Roadmap

What to build next, in order. Tick items off as they are finished.

## Done

- [x] **Room limit.** At most 4 rooms at once and 2 per address, since the game is open to the internet.

## First batch

- [x] **1. Mortgage help and a "How to play" screen** (small). The deed card says what redeeming costs, when it is possible and how much cash is missing. The rules can be read from the home screen and during a game.
- [x] **2. Small fixes** (small)
  - [x] Invite links keep the path the game is served at, such as `/byabsayi/`
  - [x] Screen readers hear "not sold" instead of "for sale" on unsold tiles
  - [x] Long deed names fit in the auction heading on phones
  - [x] The name limit counts visible letters, so vowel signs in Indian scripts are not counted separately
- [x] **3. Automatic checks on GitHub** (small). Type checks, unit tests and a build on every push. Checks only: deploying stays manual.
- [x] **4. Games survive restarts** (medium). Unfinished games are kept in a private file on the server and restored at start. A crash may lose up to about 30 seconds of play.
- [x] **5. Safer deploy script** (small to medium, after 4). Builds before stopping the game, checks its health, and goes back to the previous version on failure. Tried on a stand-in only: the first real deploy is still to come.
- [x] **6. Play again** (small to medium). The host takes the same group back to the lobby, with the same room code.

## Second batch

- [ ] **7. Phone comfort** (small). Screen stays awake during a game, "Your turn" in the tab title, home screen icon.
- [ ] **8. Remove or mute a player** (medium). To decide: whether a removed player's deeds go to the bank or a bot takes over.
- [ ] **9. Shorter game** (medium). An optional round limit, after which the richest player wins. To decide: how many rounds, and how wealth is counted.

## To test by hand

- [ ] A full game on an Android phone and an iPhone: sound, locking the phone mid-game, sharing the invite link
- [ ] Firefox and Safari on a computer, and a quick pass with a screen reader
- [ ] The server's memory and processor use during a real game

## Not planned

Accounts, rankings, a database server, several server instances, native apps, and voice or video chat.
