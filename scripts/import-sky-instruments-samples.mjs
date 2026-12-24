/**
 * Import the real Sky instrument recordings used by SkyMusic into the static
 * app (R6-AUDIO v2). The user explicitly asked for the actual in-game Sky
 * timbres rather than synthetic lookalikes.
 *
 * Source: https://github.com/thoseSkyModders/SkyMusic
 *         public/Sounds/<Instrument>/<key 0..14>.mp3
 * Every 15-key instrument has fifteen C-major-scale samples (key 0..14 =
 * C4..C6 in the SkyStudio key layout; some instruments sound in their own
 * native octave). Keys are stored as key-0.mp3 .. key-14.mp3.
 *
 * Usage:
 *   node scripts/import-sky-instruments-samples.mjs <path-to-SkyMusic/public/Sounds>
 *
 * Only the 15-key melodic instruments are imported. Eight-key instruments
 * (Bells, HandPan, Drum, Dundun) cannot represent a 15-key score and are
 * intentionally omitted.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outRoot = path.resolve(here, '..', 'public', 'sounds', 'sky-instruments');
const sourceRoot = process.argv[2];
if (!sourceRoot) {
  console.error('usage: node scripts/import-sky-instruments-samples.mjs <SkyMusic/public/Sounds>');
  process.exit(1);
}

const INSTRUMENTS = [
  { id: 'piano', source: 'Piano', label: '光遇钢琴' },
  { id: 'harp', source: 'Harp', label: '光遇竖琴' },
  { id: 'guitar', source: 'Guitar', label: '光遇吉他' },
  { id: 'kalimba', source: 'Kalimba', label: '光遇卡林巴' },
  { id: 'flute', source: 'Flute', label: '光遇长笛' },
  { id: 'ocarina', source: 'Ocarina', label: '光遇陶笛' },
  { id: 'xylophone', source: 'Xylophone', label: '光遇木琴' },
  { id: 'pipa', source: 'Pipa', label: '光遇琵琶' },
  { id: 'ukulele', source: 'ToyUkulele', label: '光遇尤克里里' },
  { id: 'winter-piano', source: 'WinterPiano', label: '光遇冬钢琴' },
  { id: 'trumpet', source: 'Trumpet', label: '光遇小号' },
  { id: 'horn', source: 'Horn', label: '光遇号角' },
  { id: 'contrabass', source: 'Contrabass', label: '光遇低音提琴' },
];

fs.rmSync(outRoot, { recursive: true, force: true });
fs.mkdirSync(outRoot, { recursive: true });
const manifest = {
  sample_set: 'sky-instruments',
  version: 2,
  source: {
    repository: 'https://github.com/thoseSkyModders/SkyMusic',
    path: 'public/Sounds',
    repository_license: 'MIT',
    recordings: 'Sky: Children of the Light in-game instruments (© thatgamecompany / NetEase)',
  },
  layout: 'key-0.mp3 .. key-14.mp3 correspond to SkyStudio keys 0..14 (C-major scale note samples; native instrument timbre)',
  instruments: [],
};

for (const instrument of INSTRUMENTS) {
  const sourceDir = path.join(sourceRoot, instrument.source);
  const targetDir = path.join(outRoot, instrument.id);
  fs.mkdirSync(targetDir, { recursive: true });
  const files = [];
  for (let key = 0; key < 15; key += 1) {
    const input = path.join(sourceDir, `${key}.mp3`);
    if (!fs.existsSync(input)) {
      throw new Error(`missing source sample: ${input}`);
    }
    const outputName = `key-${key}.mp3`;
    fs.copyFileSync(input, path.join(targetDir, outputName));
    files.push(outputName);
  }
  manifest.instruments.push({
    id: instrument.id,
    label: instrument.label,
    source_folder: instrument.source,
    files,
  });
  console.log(`${instrument.id}: imported 15 real Sky samples from ${instrument.source}/`);
}

fs.writeFileSync(
  path.join(outRoot, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
  'utf8',
);
console.log(`wrote manifest -> ${path.join(outRoot, 'manifest.json')}`);
