// Terra Glide — Ring Courier: entrypoint for the make.fun flight-game bounty.
//
// The game itself is the static site in game/ (index.html + ES modules +
// bundled font, zero network requests). This program is only the courier:
// it copies game/ and screenshots/ next to the output directory and writes
// dossier.json with the vendored make.fun library, under the same caps the
// scorer enforces, so a local run fails exactly where the grader would.
//
//   node serve.ts                                  # play locally
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # rehearse hand-in

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Caps mirrored from the competition gate: dossier text budget, at most four
// screenshots of 256 KiB, and the game tree limits (993 entries leaves room
// for screenshots/ and dossier.json inside the 1000-entry output cap).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function handIn(): void {
  mkdirSync(outputDir, { recursive: true });
  cpSync(join(root, 'game'), join(outputDir, 'game'), { recursive: true });
  mkdirSync(join(outputDir, 'screenshots'), { recursive: true });
  if (existsSync(join(root, 'screenshots'))) {
    cpSync(join(root, 'screenshots'), join(outputDir, 'screenshots'), { recursive: true });
  }
  writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, caps));
}

try {
  handIn();
  console.log(`Terra Glide handed in: game/ + screenshots/ + dossier.json -> ${outputDir}`);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`dossier refused${err.limit ? ` (${err.limit})` : ''}: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
