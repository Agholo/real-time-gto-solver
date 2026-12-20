# WS Inspector

A Chrome DevTools extension that shows WebSocket connections and frames live: every socket the page
opens, each frame sent and received, with filtering and decoded payloads.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select this folder.
3. Open DevTools on any page and pick the **WebSockets** panel (it may be under the `»` overflow).

The toolbar icon only opens a reminder of these steps; the tool itself lives in DevTools.

Needs Chrome 125 or newer. There is no build step; after editing a file, press the reload icon on the
extension's card and reopen DevTools.

## Use

- Recording starts when the panel is first opened. Chrome shows a "WS Inspector started debugging this
  browser" banner while it records; cancelling the banner stops the recording.
- A socket that was already open only shows frames from that moment on, without its URL. Press
  **Reload page** to capture it from the handshake.
- **Filter** matches the payload: plain text is a case-insensitive substring, `/pattern/flags` is a regular
  expression. The dropdown limits frames to sent, received, or errors, and clicking a connection limits them
  to that socket.
- Select a frame (click, or arrow keys in the list) to see it decoded:
  - JSON as a collapsible tree, including Socket.IO / Engine.IO packets such as `42["event",{…}]`
  - binary frames that wrap JSON behind a short header as that JSON, with the header as a hex dump
  - other binary frames as a hex dump, with a UTF-8 reading underneath
  - anything else as raw text
- The **Gap** column is the time since the frame before it on the same socket, so a stall stands out. A
  selected frame also shows, when it is the first one received after a frame was sent, how long that reply
  took: the nearest a socket has to a response time.
- The list follows new frames while it is scrolled to the bottom.
- **Preserve log** keeps frames across navigations. **Export JSON** saves everything captured, and
  **Import JSON** opens such a file again (it stops recording and replaces the log).
- An export holds every payload as sent, including login tokens. Treat the file like a password and do not
  share it.
- The log keeps the latest 50,000 frames and drops the oldest beyond that.

## Poker view

When the traffic is a World Poker Club table (`crazypanda.games`), a **Frames / Poker** switch appears in the
toolbar. The Poker view rebuilds the game from the table's messages:

- totals for the session: net chips, hands played, hands won, biggest pot
- a line chart of your net chips after each hand
- a **Players this session** table with one row per player: hands, VPIP (hands where they chose to put chips
  in before the flop), PFR (hands raised before the flop), aggression (share of their actions that were a bet
  or raise), flops seen, showdowns, hands won, net chips and the stack they have at the table now. Click a
  column heading to sort. A player who
  leaves and rejoins keeps one row. The session runs from when recording started until **Clear**.
- a hand history, newest first: your cards, the board, each player's stack when the hand began, every action
  street by street, the winner and any cards shown at showdown

**Replay** on a finished hand walks through it one step at a time: each card dealt and each action, with the
pot, every stack and what each player has put in on the street. **Back** and **Next**, or the left and right
arrow keys, move through it. On a reviewed hand, your own actions show what the review said, with a red edge
when the action cost something, and **Next mistake** jumps to the next one that did.

It shows only what the game table itself shows you. The server also sends a strength rating for every
player's hand when a hand ends, folded hands included; the view does not read it.

Two things are inferred rather than confirmed, both in `panel/poker/cards.js`:

- the suit order. The traffic proves which cards share a suit but never names the suits, so the order
  (spades, clubs, diamonds, hearts) was set by comparing hands with the game table. If a suit ever looks
  wrong, reorder `SUITS`.
- hand names above a full house, which follow the standard ranking.

A hand that was already running when recording started is skipped.

A player shows as "Player 1010", a number, when the table never named them to the recording. The game
names the players in the message it sends when you sit down and when somebody else does, so anybody seated
before recording began has no name until they come back, or write in the chat. The Poker view says how many
players are still unnamed. **Reload page** makes the game send the seating again and names everyone, and
the hands recorded before get the names too.

### Players

The Poker view has three tabs. **Table** is the table itself: the session's totals and chart, the players'
basic numbers and the hand history. **Players** profiles the people you play with. **GTOpen** holds
everything that comes from the solver (see "Review inside the panel").

Players shows one card per player, the one seen in
most hands first and your own numbers last:

- **A type beside the name**: maniac, calling station, rock, weak-tight, loose-aggressive, tight-aggressive,
  loose-passive or tight-passive, from how many hands they play and how many of those they raise. A type
  needs 15 hands and is marked an early read until 50.
- **How to play against them**: a short note for the type.
- **Habits**: what their other numbers show, each with its rate, its sample and what to do about it, such as
  "Fold to c-bet 78% (7 of 9): folds the flop a lot, bet the flop after raising on almost any board". A
  habit is listed only with enough chances behind it, and says when the sample is still thin.
- **All numbers**: VPIP, PFR, 3-bet, fold to 3-bet, steal, fold to steal, c-bet, fold to c-bet, turn and
  river barrel, check-raise, aggression after the flop, went to showdown, won at showdown and average bet
  size, each as a rate and as "made of chances".
- **Hands they showed**: the cards a player showed at showdown, how they played the hand and whether it won.

Two switches on top of the tab choose what it shows:

- **On this table** or **All players**: only the players seated at the table now, or everybody met. A player
  is at the table from when the table lists them, deals them in or shows them acting, until it says they
  left; sitting down at another table starts the list again. In a saved session, the players of its last
  hand count as the table.
- **This session** or **All sessions**, once another session is saved: the hands counted for each player.

The two combine, so "On this table" with "All sessions" is everything you have on the people you are
sitting with. All sessions adds every saved session to the one on screen. A player met in several sessions is
one player there, whatever table session they sat in, and one this session has not met is shown under the
name an earlier session saw. More hands make the types and habits firmer.

Everything comes from actions made in the open at the table, counted over finished hands. The types and
notes are rules of thumb for anybody with those numbers; they say nothing about the hand being played.
Stats are noisy on few hands: the broad type is usable after 50 to 100, re-raise and steal numbers want a
few hundred, and showdown numbers far more. Some games do not allow tools that track other players, so
check the rules of the one you play.

Not tracked: timing, how a player reacts to your own image, and bet size against the strength of the hand
shown.

### Saved sessions

The Poker view keeps what you played. A second after a hand ends, the session so far is saved in the
browser's storage for this extension: its finished hands, the players, and what the review said. It stays on
this computer.

- Once a session is saved, a **Session** list appears on top of the Poker view. **Live table** is the table
  being recorded; pick a date to open an earlier session. The live table goes on recording meanwhile.
- A saved session opens in full, with its chart, player table and hand history. It can still be reviewed:
  **Review with GTOpen** there checks the hands that had no review, and the result is saved with it.
- A session runs from the first hand recorded until **Clear**, a page reload, or DevTools closing. The same
  hands are never saved twice: importing a capture again replaces the session it made before.
- **Delete session** removes the one that is open, on a second click.
- With two or more saved, **All sessions over time** in the list puts them in one table, oldest first:
  hands, result in big blinds, hands reviewed, and what the mistakes cost per 100 reviewed hands, with a
  bar to compare. Under it, your three costliest leaks: what each cost per 100 hands in the earlier sessions
  against the newest one, and whether it is getting better or worse.
- A flop that was still waiting for its solve when the session was put away is marked as not solved.

### Reviewing hands in a solver

**Export for review**, above the hand history, saves your finished hands as PokerStars-style hand history
text. That is the format study tools read, so a session can be checked against a solver after it is over.

- Only hands that have ended and that you were dealt into are written. Hands in progress never are.
- Players are written as `Hero`, `Player1`, `Player2`, ...; nobody else's name goes into the file.
- Seats are numbered from the small blind, worked out from the order of play.
- Amounts are in chips, as the game sends them. The pot a winner collects is before rake.

The export is checked against the hand-history reader of [GTOpen](https://github.com/MatthewPDingle/GTOpen),
an open-source solver that runs on your own machine. To review a session there:

1. Install [Rust](https://www.rust-lang.org/tools/install) 1.98 or newer and Git.
2. `git clone https://github.com/MatthewPDingle/GTOpen` (about 1 GB), then run `./start.sh` in that folder.
   On a Mac it builds for the CPU; GPU solving needs an NVIDIA card.
3. Open `http://127.0.0.1:3737`, set up a game that matches your table in **Preflop Lab**, then drop the
   exported file on the **My Hands** tab and press **CHECK**.

GTOpen marks a hand it cannot check and says why; a hand where a joining player posted an extra blind is one.
After the flop it checks hands that two players took to the flop.

### Review inside the panel

With GTOpen running on this computer, **Review with GTOpen** checks your play without leaving the panel:
before the flop always, and on the flop, turn and river when you ask for it. The **GTOpen** tab of the Poker view holds the controls and the result:

- the latest reviewed hand in full: your cards, the play you made, and a bar of how the solve plays those
  cards (fold, call and raise each have a colour, and the legend under the bar repeats every share and marks
  your play)
- what that hand cost, with a red edge when it cost something and a green one when it did not
- the session's totals: hands reviewed, total cost and the costliest hand
- the session's leaks: the same kind of mistake from the same seat, added up and listed costliest first,
  such as "BB: folding before the flop where the solve calls, 6 times, 3.20 bb". Click a leak to go to
  the Table tab with the hand history narrowed to the hands it happened in; **Show all hands** there shows
  every hand again. Open a
  saved session to read the leaks of an earlier one.

Under it, in the same tab, **Your preflop play by starting hand** opens a 13 by 13 chart of starting hands for one
preflop spot: a seat and the choices it had there, such as the big blind facing an open. A hand you played
in that spot is coloured by what you did most (blue fold, green call, orange raise), with a strip showing
how the solve plays it and a red frame when it cost you. Point at a square for the numbers, and pick
another spot from the list; the one you were in most often comes first.

**Practice** asks you your own costly decisions again, costliest first. It shows the table as it was when
the decision came up, with your cards and the choices you had, and after you pick one it says how the solve
plays that hand, what you did at the table and what it cost. It draws on hands that are over and already
reviewed, in the live table or a saved session, so nothing is asked of GTOpen.

For every finished hand you were dealt into, it walks the hand down the game that is open in GTOpen's
Preflop Lab and also shows, under the hand in the hand history:

- the seat you were in and the action you took
- how the solve plays your cards at that point, as percentages
- what the action cost in big blinds against the best one, when it is more than noise and outside the
  solve's own mix
- why the check stopped early, when it did (a line the game does not have, an extra blind, and so on)
- a note when your table was far from the solved game, such as a much deeper stack

Tick **Review each hand when it ends** to skip the button: every hand you were dealt into is then checked as
soon as it is over, and the result appears under it. The choice is remembered. If GTOpen cannot be reached,
the note above the hands says so and the next hand that ends tries again, along with the hands still waiting.

Tick **Include flop, turn and river** to check your play after the flop too. GTOpen has no ready solve for
that, so each hand that two players took to the flop gets its own flop solve, the way GTOpen's My Hands page
does it:

- The preflop result shows at once. The hand then says it is waiting, and the later decisions are added,
  street by street, when GTOpen has solved its flop. One flop is solved at a time.
- It is slow. Each hand is a full flop solve, on the processor unless GTOpen has an NVIDIA card to use, so
  results trail behind play. To keep up, the panel asks for a rougher solve than GTOpen's own check: it stops
  within 1% of the pot or after 100 rounds, whichever comes first, and each hand says how close its flop
  got ("solved to within 0.6% of the pot"). Costs smaller than that mean little. On an M1 Max without a
  graphics card, a short-stacked pot took 12 seconds and a deep single-raised pot about 3 seconds a round,
  so up to 5 minutes.
- The biggest pots are solved first, since a mistake costs most there. **Pots from … bb** sets a limit:
  a flop whose pot is smaller is not solved by itself, and **Solve the other flops** solves those when you
  ask, after the session for one.
- **Stop flop solve** appears while a flop is being solved. It stops the solve, and the hands that waited
  for it stay checked before the flop only.
- It is not read-only: GTOpen solves and keeps the answers in its `saves/hands` folder under the name
  `WS Inspector review`. A new panel drops the answers of the one before.
- While it runs, GTOpen's own My Hands check and its reports have to wait, and it waits for them.
- A hand is checked after the flop only when exactly two players saw the flop and you had a decision
  there. Otherwise the hand says why not.
- It applies to hands reviewed after the box is ticked.

Tick **Match stack depth** when your stack is far from the depth your game is solved at (the note "you had
300 bb, the game is solved at 100 bb"). Each hand is then checked in the solved game whose stack is closest
to the stack in play, chosen among the game open in GTOpen and the preflop games saved there:

- Solve and save one game per depth you play in GTOpen's Preflop Lab first, for example 50, 100, 200 and
  300 bb. Any names will do; the panel reads each game's stack itself.
- The stack in play is your own, or the largest other stack at the table when that is smaller: chips nobody
  can call do not change how the hand should be played. The depth note goes by the same number.
- A hand checked in a saved game says which one.
- It changes what is open in GTOpen. Reading a saved game means opening it in the Preflop Lab, in place of
  the game that is open, and the panel leaves the last one it used open. The game you had open is first
  saved as `WS Inspector open game`, so it is not lost and stays one of the choices.
- It applies to hands reviewed after the box is ticked.

What it needs and what it does not do:

- The line on top of the GTOpen tab says what your table looks like, the usual number of players and the usual
  stack in play, and what game to solve for it. After a review it also says whether the game open in GTOpen
  fits: the seats, and the depth by the same margins as GTOpen's own note. It only advises; building and
  solving the game is done in GTOpen.
- A game must be built and solved in GTOpen's **Preflop Lab** first, and no solve may be running. The review
  is only as good as that solve; a game stopped after a few iterations gives rough answers.
- A hand with fewer players than the game has seats is checked from the later seats, as GTOpen does.
- Before the flop it only reads from GTOpen (`/api/preflop/session`, `/api/preflop/node`,
  `/api/preflop/action-evs`) and builds, solves and saves nothing there. With the flop included it also
  calls `/api/preflop/export` and `/api/hands/run`, `status`, `get`, `stop` and `delete`. With stack depth
  matched it also calls `/api/preflop/saves`, `save` and `load`.
- Hands in progress are never sent. This is a review for after the hand.

The server address is `http://127.0.0.1:3737`, GTOpen's default, and the extension starts with permission
for that address only.

To use GTOpen on another computer, a PC with an NVIDIA card for one, where a flop takes seconds:

1. Start GTOpen there with `GTOPEN_HOST=0.0.0.0`, so it answers other computers. Its API has no password:
   do this on a network you trust, never one that is open to the internet.
2. Click the extension's toolbar button, type that computer's address under **GTOpen address** (such as
   `192.168.1.20`; the port is 3737 unless you give one) and press **Save**. Chrome asks to allow the
   extension to reach that address.
3. Close and reopen DevTools.
 The check itself is GTOpen's own code, copied into `panel/vendor/gtopen/` (Apache License 2.0,
see the note there for the version and how to update it).

## How it works

```
page ── CDP ──> background.js ── port ──> panel/
                (chrome.debugger)         store.js       connections and frames
                                          frame-list.js  windowed list
                                          detail.js      payload views
                                          protocols/     the views beside Frames, one per protocol
                                          poker/         hand tracker, stats, chart, hand history, export
                                          poker/profile/ per-player stats, types and notes
                                          poker/review/  post-hand review against a local GTOpen
                                          poker/sessions/ sessions kept between openings of DevTools
                                          vendor/gtopen/ GTOpen's hand-check modules, unchanged
```

- `background.js` attaches `chrome.debugger` to the inspected tab, enables the `Network` domain, and forwards
  the `Network.webSocket*` events over a port. A DevTools panel cannot call `chrome.debugger` itself.
- It also auto-attaches to workers and cross-origin iframes, so their sockets appear too.
- `panel/store.js`, `panel/decode.js`, `panel/import.js` and `panel/poker/tracker.js` are DOM-free and hold
  the logic; the rest of `panel/` renders.
- The store returns each frame's JSON content and `panel.js` hands it to every protocol view listed in
  `panel/protocols/index.js`. Poker is one; **Messages** is another, for any JSON protocol: a table of the
  kinds of message seen, how many were sent and received, their size and when each was last seen. A view's
  button appears in the toolbar once the view has something to show.
- To add a view for another protocol, write a module with `id`, `label` and `create(pane)` returning
  `apply`, `hasContent`, `render` and `clear`, and add it to that list. The shape is described at the top
  of `panel/protocols/index.js`, and `panel/protocols/message-types.js` is a short example.

## Develop

```bash
npm test
```

runs the unit tests for the store, the decoders, the importer and the poker tracker (Node's built-in runner,
no dependencies).

```bash
npm run dev
```

serves the folder on port 5180. Open `http://localhost:5180/panel/panel.html` to work on the panel UI in a
normal tab: outside the extension it uses `dev/mock-transport.js`, which replays sample traffic.

To work on the review without GTOpen running, run `await import('/dev/fake-gtopen.js')` in that tab's
console. It answers the review's calls with a small made-up game, and `fakeGtopen.importHands(
fakeGtopen.hand(1, { seesFlop: true }))` puts a hand in the Poker view.

## Limits

- Frames are read-only. Blocking, editing, or replaying messages is not supported.
- A socket that a worker opens in its first few milliseconds can be missed, because the worker is not paused
  while the debugger attaches to it.
- Only one extension can debug a tab at a time. If another one is attached, recording reports the error.
- Compressed frames (`permessage-deflate`) are shown already inflated, as Chrome reports them, so sizes are
  payload sizes, not bytes on the wire.
