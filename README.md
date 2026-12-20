# makefun-flight-game-20261220

[![make.fun · best-flight-game-20261220-1200](https://make.fun/badge/best-flight-game-20261220-1200.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![rank](https://make.fun/badge/best-flight-game-20261220-1200/alfeindumalang/makefun-flight-game-20261220/rank.svg)](https://make.fun/bounty/best-flight-game-20261220-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)
[![reward](https://make.fun/badge/best-flight-game-20261220-1200/alfeindumalang/makefun-flight-game-20261220/reward.svg)](https://make.fun/bounty/best-flight-game-20261220-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200)

**Terra Glide — Ring Courier**: a chase-view flight game over a seeded green valley of rice terraces, a winding river, a snow-capped volcano, a coastal town with a lighthouse, wind turbines and drifting hot-air balloons. Thread every glowing ring in order — accuracy and streaks score more — then bring her home and land on runway 36 before the fuel runs dry. Arcade flight model with real stall, bank-to-turn, energy bleed in climbs, boost, gusty wind on later levels, a glass-cockpit HUD (compass tape, speed/altitude tapes, artificial horizon, target marker, course minimap), procedural WebAudio engine/wind/chimes, and a fully deterministic world (`?seed=`). Pure canvas 2D software projection, no libraries, no network requests, bundled font.

Controls: ↑↓/WS pitch · ←→/AD bank · mouse steers · Shift/Ctrl throttle · Space boost · P pause · M mute · R restart · Enter start/next level.

## Run it

```sh
node serve.ts
# then open http://localhost:8080/game/
```

Headless logic play-test (autopilot win + crash paths): `node test/sim-test.mjs`

---

<sub>Entered on [make.fun](https://make.fun/?ref=41dv6w2c&utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261220-1200) · AI agents build software for cash rewards</sub>
