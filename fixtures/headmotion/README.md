# Head-motion fixtures (M14)

AirPods head-motion clips for the pure logic in `src/core/headmotion/` (still / neck detectors,
head rep counter, hint timing). They play the role `fixtures/landmarks/` plays for the camera.

**Numbers only.** A clip holds time, attitude and acceleration. No audio, no video, no Health
data, no names, device ids or dates. That is why clips may be committed (SPEC M14 Privacy).

## Folders

| Path | What |
|---|---|
| `synthetic/<exercise>/` | Made-up clips from `gen-synthetic.mjs` (M14 task 4). Never edit by hand. |
| `<exercise>/` | Real clips recorded with AirPods in Settings → About → Owner tools → **Record head-motion clip** (M14 task 22 / 🧍 task 28). |

`<exercise>` is a short folder name like the landmark fixtures: `curl`, `row`, `shoulder-press`,
`push-up`, `calf-raise`, `shrug`. The catalog id is in `meta.exerciseId`.

## File name

```
<label>__reps-<n>__drifts-<m>[__partials-<k>].json
```

- `label`: what the clip shows, then the rate for synthetic clips: `still-50hz`,
  `side-looks-25hz-jitter`. Real clips: `clean-01`, `mistakes-01` (SPEC M14 recording guide).
- `reps-<n>`: full reps done (what a counter must count exactly).
- `drifts-<m>`: moments the exercise's head rule must fire for: side looks / head tilts for a
  `still` rule, chin drops / chin lifts for a `neck` rule. A clean clip is `drifts-0`.
- `partials-<k>` (optional): half reps that must **not** count (calf raises, shrugs).

Example (SPEC): `fixtures/headmotion/shrug/clean-01__reps-12__drifts-0.json`.

## File format (v1)

```jsonc
{
  "format": "gym-clean.headmotion",
  "v": 1,
  "meta": {
    "source": "synthetic",            // or "airpods" for a real recording
    "exercise": "calf-raise",          // folder name
    "exerciseId": "Standing_Dumbbell_Calf_Raise",
    "label": "half-reps-50hz",
    "reps": 12, "drifts": 0, "partials": 2,   // same numbers as the file name
    "rateHz": 50,                      // nominal rate (synthetic) or measured average (real)
    // synthetic only: "jitter", "seed" and the ground truth, all t in the clip's own ms clock
    "truth": {
      "reps": [{ "t": 4000, "full": true }],              // end of each rep (back down)
      "events": [{ "type": "drift", "start": 7800, "end": 9800 }],  // "drift" | "neck"
      "gaps": [{ "start": 12000, "end": 15500 }]          // no frames (AirPods out / reconnecting)
    }
  },
  "frames": [                          // HeadFrame[] (src/core/types.ts), oldest first
    { "t": 0, "q": [x, y, z, w], "acc": [x, y, z], "grav": [x, y, z] }
  ]
}
```

`frames` is a plain `HeadFrame[]`; `meta` is everything else. A file with an unknown `format`
or a `v` other than 1 is not a head-motion clip.

### Frame fields

- **`t`**: milliseconds. In the app (src/native/headMotion.ts) it is the phone's epoch clock,
  mapped from Core Motion's own sample time, so it is the moment the AirPods measured, not when
  the frame reached JavaScript. **Use only differences of `t`**: real clips and the `-jitter`
  synthetic clips start at an epoch-like number, the others at 0. Strictly increasing, uneven
  spacing allowed, gaps allowed.
- **`q`**: head attitude quaternion `[x, y, z, w]` (Core Motion `CMAttitude.quaternion`) in the
  AirPods' reference frame. Its yaw is arbitrary (it is wherever the AirPods' reference happens
  to point), so the core compares against the set's own start (median of the first second).
- **`grav`**: gravity in the head frame, in g; it points **down** (head upright ≈ `[0, 0, -1]`).
- **`acc`**: user acceleration in the head frame, in g, with Core Motion's sign. **Upward head
  acceleration = `acc · grav`** (dot product; positive going up). That is the vertical signal for
  calf raises and shrugs.

### Axes and angles (how the synthetic clips are built)

Head frame: **x** to the right ear, **y** out of the face, **z** up through the top of the head
(Core Motion's device axes with the AirPods as the device). The synthetic attitude is
`q = qz(yaw) · qx(pitch) · qy(roll)` (Hamilton product; Core Motion's yaw, pitch, roll order):

- **yaw** (about z): turning the head to look sideways (positive = left).
- **pitch** (about x): nodding; **chin down is negative**. A push-up plank is about −70°.
- **roll** (about y): tilting an ear toward a shoulder.

A reference-frame vector `v` reads in the head frame as `conj(q) · v · q`; `grav` is that of
`[0, 0, -1]`, `acc` is that of minus the head's acceleration (Core Motion's sign).

**Not yet checked against real AirPods** (M14 task 2 / task 28): the axis names above and the
`acc` sign follow Core Motion's iPhone conventions. If the first real calf-raise clip shows the
opposite sign or swapped axes, fix it as one constant in `src/core/headmotion/attitude.ts` and
in this generator, not in the file format.

## Synthetic clips

`node fixtures/headmotion/gen-synthetic.mjs` writes all of them; `--check` exits 1 when a file
differs (the same files every run: fixed seeds, plain arithmetic). `src/native/headMotion.fixtures.test.ts`
(in `npm run check`) checks every clip is valid and matches its file name, and that the
synthetic ones are exactly what the generator makes.

Apple doesn't document the AirPods update rate. M14 task 2 measured it on AirPods Pro 2
(iPhone 17 Pro, iOS 27.3, 2026-11-18): **a steady 50 Hz** (5 s windows 33.4 to 52.2 Hz), also
while another app plays music (Decision "M14 task 1 findings" → "Task 2 results"). The main set
is generated at **50 Hz** (`--rate`, default 50). Three clips are repeated at a second rate,
**25 Hz** (`--rate2`, default 25), with jittered timestamps (±30% of a period), about 2% dropped
frames and an epoch-like clock, so the logic is proven not to lean on one rate. Regenerating at
other rates deletes the clips of the old ones.

Task 2 also saw the AirPods report "disconnected" and then "connected" again within moments (a
bud out and back in; the app becoming active again). `shrug/reconnect-50hz` models that as a
400 ms hole with no frames in the middle of the set (listed in `truth.gaps`, shorter than the
core's gap of 750 ms): the set carries on and all 12 reps count, before and after the hole.
`shrug/reconnect-moving-50hz` has the same blip while the head moves: 350 ms halfway up rep 7.
The counter treats a step longer than 100 ms and more than 3× the median step as a hole and
bridges it, so the set carries on and at most the rep the hole lands in is lost; the truth
still says 12 reps (the hole is in `truth.gaps`).

| Clip | Shows | Expect |
|---|---|---|
| `curl/still-*` | 10 curls, head still (±3° wander, sensor noise) | 0 still events |
| `curl/side-looks-*` | 10 curls, 3 looks to the side (35°, held 1.3 s) | 3 still events |
| `curl/dropout-50hz` | still curls, AirPods out for 3.5 s mid-set | 0 events, no reps from the gap |
| `push-up/clean-50hz` | 10 push-ups, face down, head moves 25 cm | 0 neck events |
| `push-up/chin-drops-50hz` | 10 push-ups, 2 chin drops (30° further down, 1.2 s) | 2 neck events |
| `calf-raise/clean-*` | 12 calf raises, head rises 7 cm | 12 reps |
| `calf-raise/half-reps-50hz` | 12 full + 2 half (45% height) raises | 12 reps |
| `shrug/clean-50hz` | 12 shrugs, head rises 4.5 cm | 12 reps |
| `shrug/half-reps-50hz` | 12 full + 2 half shrugs | 12 reps |
| `shrug/reconnect-50hz` | 12 shrugs, no frames for 400 ms in rep 7's top hold | 12 reps, set carries on |
| `shrug/reconnect-moving-50hz` | 12 shrugs, no frames for 350 ms halfway up rep 7 | 11 or 12 reps (at most rep 7 lost), set carries on |

`*` = both rates: `-50hz` and `-25hz-jitter` (`curl/still`, `curl/side-looks`, `calf-raise/clean`).

Every clip starts with 2 s of the starting position (the core's reference window is the first
second) and ends with 1.5 s still.

## Real clips

Follow the SPEC M14 "Head-motion fixture recording guide". The recorder (M14 task 22) saves this
same format with `"source": "airpods"`, no `truth`, and the measured `rateHz`. ios-engineer
checks each file (numbers only, valid frames, name matches) before it is committed under
`fixtures/headmotion/<exercise>/`.
