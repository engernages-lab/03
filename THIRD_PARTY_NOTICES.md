# Third-party notices

星弦（Starlight Score）构建在以下开源项目与模型之上。本文件列出直接内置或直接依赖的组件及其许可证；对应的完整许可证文本保存在 `public/vendor/` 与 `licenses/` 中。

## Bundled runtime assets

### Spotify Basic Pitch (TypeScript) — Apache-2.0

- Source: <https://github.com/spotify/basic-pitch-ts>
- Package: `@spotify/basic-pitch@1.0.1`
- Model files: `public/basic-pitch/model.json`, `public/basic-pitch/group1-shard1of1.bin`
- License text: `public/vendor/LICENSE-basic-pitch.txt`
- Modifications: none to the model or library. The app copies the model files into its static assets and loads them through TensorFlow.js.

Basic Pitch is Copyright 2022 Spotify AB and licensed under the Apache License, Version 2.0.

### muscriptor2sky 2.1.0 — MIT

- Source: <https://github.com/eeesssr/muscriptor2sky>
- File: `public/vendor/sky-core.js` (the repository's `web/sky-core.js`, generated from the Rust core and distributed under MIT)
- License text: `public/vendor/LICENSE-muscriptor2sky.txt`
- Use: MIDI ↔ 15-key SkyStudio sheet conversion, auto-transposition, octave folding, semitone snapping, polyphony limiting, and UTF-16LE SkyStudio serialization.
- Modifications: none to the core bundle. The app calls its public `convert` and `writeSky` JavaScript API.

### CREPE (pitch estimation model) — MIT

- Source: <https://github.com/marl/crepe>
- ONNX export source: <https://huggingface.co/Scicom-intl/crepe-onnx>
- Model file: `public/models/crepe-tiny.onnx` (SHA-256 `135D1EED1756C02290BA6F9C084C7B78BF9386F0739AE9F9BD900EA39856E96A`)
- License text: `public/models/LICENSE-crepe.txt`
- Use: in-browser monophonic melody extraction (the "纯乐器扒谱" mode). The tiny variant (~2 MB) runs on CPU via ONNX Runtime Web.
- Modification: none to the model weights.

### ONNX Runtime Web — MIT

- Source: <https://github.com/microsoft/onnxruntime>
- Package: `onnxruntime-web@1.31.1` (devDependency, dynamically imported)
- Use: WASM (CPU) backend for running the CREPE ONNX model locally in the browser.

### Demo audio

- File: `public/demo-c-major.mp3`
- Source: `test_data/C_major.resampled.mp3` from the Basic Pitch TypeScript repository (<https://github.com/spotify/basic-pitch-ts>), distributed under the repository's Apache-2.0 license.
- Use: a built-in sample for trying the pipeline.

### Sky in-game instrument samples (SkyMusic)

- Source: <https://github.com/thoseSkyModders/SkyMusic>, `public/Sounds/`
- Source revision: `b5b38acbe3416588d7ea93a11af6455d232efebc`
- Files: `public/sounds/sky-instruments/<instrument>/key-0.mp3` … `key-14.mp3` and `manifest.json`
- Instruments: `piano` (Piano), `harp` (Harp), `guitar` (Guitar), `kalimba` (Kalimba), `flute` (Flute), `ocarina` (Ocarina), `xylophone` (Xylophone), `pipa` (Pipa), `ukulele` (ToyUkulele), `winter-piano` (WinterPiano), `trumpet` (Trumpet), `horn` (Horn), `contrabass` (Contrabass)
- Repository license: MIT (Copyright (c) 2020 thoseSkyModders)
- Recording provenance: in-game instruments from *Sky: Children of the Light* (© thatgamecompany / NetEase). Included at the project owner's explicit request for faithful in-game timbre; confirm redistribution/deployment rights for your use case.
- Use: direct playback by Sky key index (0–14). If a sample cannot load, the app falls back to its own project-original oscillator synthesis.

## npm dependencies

| Package | License | Use |
| --- | --- | --- |
| `react`, `react-dom` | MIT | UI runtime |
| `@tensorflow/tfjs` (via `@spotify/basic-pitch`) | Apache-2.0 | Browser ML runtime |
| `@tonejs/midi` | MIT | Build standard MIDI from recognized notes |
| `fflate` | MIT | Package multi-page PNG exports into a ZIP |
| `lucide-react` | ISC | Icons |
| `onnxruntime-web` | MIT | WASM inference runtime for CREPE (纯乐器扒谱) |
| `audio-decode` | MIT | Node-side audio decoding for offline diagnostics (dev) |

License texts for `fflate` and `lucide-react` are also copied to `licenses/fflate-MIT.txt` and `licenses/lucide-react-ISC.txt`.

The full dependency tree and current versions are pinned in `package-lock.json`. License texts for transitive npm dependencies are available in their respective packages under `node_modules`.

## Design / product references

- [西西乐谱 · skylni.cn](https://skylni.cn/) — referenced for the user flow (upload audio → AI transcription → 15-key score → grid/number views). No code, images, or other assets from that site are included in this repository.
- [muscriptor2sky web version](https://eeesssr.github.io/muscriptor2sky/) and [muscriptor2sky-skill](https://github.com/eeesssr/muscriptor2sky-skill) — referenced for the conversion workflow and upstream model options.

## Project license

The original code and documentation of Starlight Score are licensed under the MIT License (see `LICENSE`). Third-party components remain under their own licenses above.
