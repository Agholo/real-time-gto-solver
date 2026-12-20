# GTOpen hand-check modules

These four files are copied unchanged from [GTOpen](https://github.com/MatthewPDingle/GTOpen)
(`web/js/`), version 1.55.4, commit `37c699d07`, under the Apache License 2.0 (see `LICENSE`):

- `hand_history.js`: reads PokerStars-style hand history text into plain hands
- `hand_check.js`: walks a hand down a solved preflop game and prices each decision
- `seat_names.js`, `preflop_reach.js`: what the two files above import

They are pure functions with no page or network access. The extension supplies the server calls
(`panel/poker/review/gtopen-client.js`).

To update: copy the same four files from a newer GTOpen checkout, note the new version here, and run
`npm test`. Do not edit them in place; a local change would be lost on the next update.
