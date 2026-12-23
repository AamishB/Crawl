# monster_game.glb (game-ready monster, not wired into the game yet)

Source: blender/assets/monster/monster_game.blend (a copy of monster_rig.blend with the game mesh
"Monster_Game" and the game clips as NLA tracks). Export: File > Export > glTF, selection only
(Rig + Monster_Game), Animation mode "NLA Tracks", "Deform bones only".

- Mesh: ~35k vertices (65k after UV seams in glTF), one material, 3 x 2048 JPEG textures
  (base colour, roughness, normal), 49 bones, 4 weights per vertex. File size 6.2 MB.
- Scale: metres. Upright height ~2.1 m. Faces +Z in three.js (Blender -Y).
- The jaw's rest pose is open; every clip keys it closed, so always have a clip playing.

| clip   | frames @24 | loop      | notes |
|--------|-----------|-----------|-------|
| crawl  | 41 (1.71 s) | repeat  | in place: move the monster forward 0.21 m/s while it plays |
| idle   | 97 (4.0 s)  | repeat  | crawl stance, breathing, ear and whisker twitches |
| scan   | 145 (6.0 s) | repeat or once | on all fours: head sweeps, ears swivel, whiskers flare, jaw clicks |
| laylow | 96 (4.0 s)  | once, clamp | sinks flat and holds |
| pounce | 43 (1.8 s)  | once, clamp | rears up and leaps ~1.8 m forward inside the clip; after it ends move the monster 1.8 m forward |

Crossfade between clips over ~0.3 s (AnimationAction.crossFadeFrom).
