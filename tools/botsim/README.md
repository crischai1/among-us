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

## Results

| | Classic crew and impostors | Smart crew, classic impostors | Classic crew, smart impostors | Smart crew and impostors |
| --- | --- | --- | --- | --- |
| Crew wins (95% range) | 64% (60–67) | 85% (82–88) | 35% (31–39) | 72% (68–76) |
| Impostors voted out | 42.5% | 72.3% | 31.8% | 64.3% |
| Votes that hit an impostor | 80.0% | 85.8% | 71.3% | 80.1% |
| Crewmates voted out per game | 0.3 | 0.3 | 0.4 | 0.4 |
| Times stuck per 100 minutes of walking | 6.9 | 3.9 | 6.1 | 4.4 |
| Tasks done by the end | 90.7% | 80.3% | 80.8% | 80.3% |
| Length of a game | 5.6 min | 4.5 min | 5.1 min | 4.5 min |

Everything else is in [`results/`](results). The classic games ran before any smart behaviour was written, the rest once on commit `d813b93`. An earlier run on `3d92cae` was stopped part-way, without looking at its results, to fix two chat mistakes found while playing in the browser.
