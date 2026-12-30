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
- [x] **5. Safer deploy script** (small to medium, after 4). Builds before stopping the game, checks its health, and goes back to the previous version on failure. It has put a new version live on the real server, with a game going on. Going back by itself has only been tried on a stand-in.
- [x] **6. Play again** (small to medium). The host takes the same group back to the lobby, with the same room code.

## Second batch

- [x] **7. Phone comfort** (small). Screen stays awake during a game, "Your turn" in the tab title, home screen icon.
- [x] **8. Remove or mute a player** (medium). The host can remove anyone; during a game a bot takes over the seat with all it owns. Muting is each player's own choice, and nobody is told.
- [x] **9. Shorter game** (medium). The host can choose a game of 20 rounds, after which the richest player wins, counting cash, deeds and buildings.
- [x] **10. End a game early** (medium). Anyone can ask to stop. If everyone who is online agrees, the richest player wins, in a full game too.

## To test by hand

- [ ] A full game on an Android phone and an iPhone: sound, the screen staying on, locking the phone mid-game, sharing the invite link, adding the game to the home screen
- [ ] Firefox and Safari on a computer, and a quick pass with a screen reader
- [ ] The server's memory and processor use during a real game

## Not planned

Accounts, rankings, a database server, several server instances, native apps, and voice or video chat.
