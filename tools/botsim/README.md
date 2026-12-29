# Bot simulator

Plays whole games between bots with a fake clock, on the real `Game` and with every message going through the server's normal checks. The same options always give the same game.

```bash
npx tsx tools/botsim/run.ts --games 20                                     # today's bots, all three maps
npx tsx tools/botsim/run.ts --games 20 --match classic:classic,smart:smart # crew:impostors, same seeds for both
npx tsx tools/botsim/run.ts --games 1 --maps skeld --match smart:smart --story
```

## Measuring protocol

Fixed on 2026-12-28, before any of the "smart" behaviour was written:

- 10 bots (2 impostors), default lobby settings, no person in the game.
- **200 games per map per match** (600 in all), for the four matches `classic:classic`, `smart:classic`, `classic:smart` and `smart:smart`.
- Seeds 900001 to 900200, run once at the end. Tuning uses other seeds (1 to 9999) only.
- Everything in the summary table is reported, including what got worse.
