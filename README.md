# Crawl

A cave horror game that reads your fear through your webcam.

You wake at the top of a cave with no light. Find the dead explorer's
flashlight, crawl down through the squeeze, and get past the Maw, where a blind
creature lives. It cannot see you. It hunts by sound. And the more scared you
are, the louder you are to it.

Built with Electron and three.js. The cave, the creature and the remains were
modelled and animated in Blender. Your pulse is read with the
[Presage SmartSpectra SDK](https://www.npmjs.com/package/@smartspectra/node-sdk).

## How your fear works

1. **Camera check.** In camera mode, before you go down, the SDK starts and
   tells you what is wrong with the picture ("Your face is too high", "Too
   dark", "Look straight at the screen"). Once it can read you, you may go in.
2. **Calm baseline.** Your first 30 seconds in the cave are your calm
   baseline: the median of your own pulse.
3. **Fear.** After that, fear is how far your pulse has climbed above your
   own baseline (20 beats per minute above it counts as full fear), plus a
   short jolt when you flinch after holding still.
4. **The creature hears it.** Fear is added to the noise you make. A scared
   player is easier to find, so staying calm is part of the game.
5. **You feel it, you never see it.** No number or pulse is ever shown on
   screen. You hear your own heartbeat and breathing quicken, the edges of the
   view close in, and the picture dims with each beat.

If the face drops out of view, the last reading is held and eases off slowly
instead of snapping to zero. The SDK only runs during the camera check and in
the cave, so credits are only spent while you play.

## Requirements

- Node.js 20 or newer
- Windows x64, macOS Apple Silicon, or Linux x64/arm64 (glibc 2.35+)
- A webcam and an internet connection, for camera mode
- A SmartSpectra API key from <https://physiology.presagetech.com/>, for camera mode
- Headphones (the creature's sounds are placed in 3D around you)

## Setup

```bash
npm install
cp .env.example .env          # on Windows: copy .env.example .env
# open .env and set SMARTSPECTRA_API_KEY=your key
npm start                     # builds and opens Crawl full screen
```

The key is read from `.env` by the local server only; the game page never sees
it. `.env` is in `.gitignore`, so it is never committed.

`npm run windowed` starts in a window, and F11 switches between the two.
`npm run check` checks that the SDK's native runtime loads, without a key.

## Camera mode and no-camera mode

The camera icon in the top left of the home screen switches between them, and
the choice is kept between runs.

- **Camera mode:** the SDK reads your pulse, and your fear feeds the creature.
- **No-camera mode:** the game plays the same, but without the fear reading.
  The creature still hears your movement, your stones and (if turned on in
  Settings) your microphone. No API key is needed.

## Levels

Press **Enter** on the home screen and pick how deep you dare.

| | Easy | Normal | Hard |
|---|---|---|---|
| How far it hears | Less | As designed | Further |
| How long it hunts before giving up | Shorter | As designed | Longer |
| How fast it runs | Slower | As designed | Faster |
| How much your fear gives you away | A little | Half | A lot |
| Daylight showing the way out | Clear | Dim | Faint |

## Controls

| Key | Action |
|---|---|
| Mouse | Look around (click the screen first to grab the mouse) |
| W A S D or arrow keys | Crawl |
| Shift | Crawl faster (and louder) |
| E (hold) | Climb down a ledge quietly, or climb a rock face |
| Left click | Torch on or off |
| Right click | Throw a stone, to make the creature look elsewhere |
| Esc | Let go of the mouse (pause) |
| H | Back to the home screen (while paused) |
| R | Try again, after being caught |

Walk over the flashlight or a stone to pick it up.

## How it fits together

The SmartSpectra SDK is native code, which a web page can't load, so the
Electron main process hosts it next to a small local server:

```
Crawl window (Electron renderer)              Electron main process
  the game, src/ bundled to public/dist/        main.js     window, camera permission
  src/fear.js asks for readings      ── ws ──▶  server.js   local server and socket
  pulse and camera hints come back   ◀── ws ──  lib/session.js  the SDK, with your key
```

```
main.js            Electron: starts the server, opens the window, Quit
preload.js         the one extra thing the page may do: quit the app
server.js          HTTP server and WebSocket (127.0.0.1 only, own page only)
lib/session.js     one SDK session per window
lib/wire.js        message encoding shared by both sides
src/app.js         home screen, level choice, camera check
src/fear.js        turns the SDK's pulse readings into one hidden fear level
src/cave.js        the cave: torch, crawling, climbing, stones, escape, getting caught
src/monster.js     the creature: hearing, investigating, hunting, pouncing, giving up
src/monsterVoice.js  its breathing, clicks, sniffing, growls and shriek, in 3D
src/noise.js       every sound you make, and how loud it is to the creature
src/ambience.js, src/fall.js  cave ambience and the fall, made live with Web Audio
src/rock.js        the rock material and shape detail
src/mic.js         optional microphone loudness
public/            index.html, styles.css, assets/ (the cave, creature and remains as glTF)
blender/           Blender sources for the cave, the creature and the remains
```

## Notes

- The local server listens on 127.0.0.1 only, and its WebSocket rejects pages
  from other sites, so nothing outside your computer can use it.
- The SDK sends data to Presage's cloud to compute your pulse. See Presage's
  terms: <https://physiology.presagetech.com/tos>.
- The SDK's optional telemetry (diagnostic reports to Presage) is turned off
  in `lib/session.js`.
- Crawl never records or saves video or your pulse. Only your settings are
  kept, in the app's local storage.

## License

Code: MIT. Game art: all rights reserved. See [LICENSE](LICENSE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
