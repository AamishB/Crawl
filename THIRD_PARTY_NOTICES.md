# Third-party notices

Crawl does not ship any third-party code in this repository. `npm install`
downloads the packages below into `node_modules/`, each under its own license.

| Package | Used for | License |
|---|---|---|
| [three](https://github.com/mrdoob/three.js) | 3D rendering | MIT, Copyright © 2010-2026 three.js authors |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | Fast collision and ray casts against the cave | MIT, Copyright (c) 2018 Garrett Johnson |
| [ws](https://github.com/websockets/ws) | The local link between the page and the SDK | MIT, Copyright (c) 2011 Einar Otto Stangvik and contributors |
| [Electron](https://github.com/electron/electron) | The desktop window (dev dependency) | MIT, Copyright (c) Electron contributors |
| [esbuild](https://github.com/evanw/esbuild) | Bundling src/ (dev dependency) | MIT, Copyright (c) 2020 Evan Wallace |
| [@smartspectra/node-sdk](https://www.npmjs.com/package/@smartspectra/node-sdk) | Reading pulse from the webcam | Proprietary, see below |

The full MIT license texts are in each package's `LICENSE` file in
`node_modules/`.

## Presage SmartSpectra SDK

`@smartspectra/node-sdk` is Copyright © 2026 Presage Security, Inc. d/b/a
Presage Technologies, all rights reserved. It is proprietary software, used
under Presage's Terms of Service: <https://physiology.presagetech.com/tos>.
It is not included in this repository; you install it with `npm install` and
use it with your own API key. No Presage trademark or logo is used or licensed
here.

The SDK carries its own third-party notices (`NOTICE`,
`THIRD_PARTY_NOTICES.txt`), installed with it under
`node_modules/@smartspectra/node-sdk/`. Among them:

- **FFmpeg 6.1.1**, licensed under the GNU Lesser General Public License v2.1
  or later (`COPYING.LGPLv2.1`, `COPYING.LGPLv3`). Built from unmodified
  upstream source with `--disable-gpl --disable-nonfree`, and dynamically
  linked as replaceable shared libraries (LGPL §6). Source:
  <https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz>. The libraries come in
  the per-platform runtime package `@smartspectra/node-sdk-<platform>-<arch>`.
- Apache-2.0 components including Abseil, FlatBuffers, gRPC, LiteRT
  (TensorFlow Lite runtime) and MediaPipe.

## Made for Crawl

All sounds in the game (cave ambience, the fall, footsteps, your heartbeat and
breathing, the creature's breathing, clicks, sniffing, growls and shriek) are
generated live with the Web Audio API in `src/`. There are no sound files.
