# Hushward on mobile: plan (2026-12-21)

The user may publish on mobile only. This file is the plan; PLAN.md's hourly check-ins work through it in order.

## Short answer
Godot exports to Android and iOS, and every library we use can run on phones. Nothing has to be thrown away.
The work is in four places: **builds** (the engine and plugins compiled for ARM phones), **performance**
(phones have a fraction of a desktop GPU), **touch controls** (no mouse or keyboard) and **store setup**.

## 1. Builds (what runs on a phone)
| Piece | Desktop today | Phone |
|---|---|---|
| Godot engine + godot_voxel module (terrain, FastNoiseLite, meshoptimizer) | custom build | Build the Android export template from source with the module, the same way as the Windows one. Needs the Android SDK + NDK. |
| Jolt physics, Recast navigation | built into the engine | Come along automatically. |
| Effekseer (effects) | GDExtension | Ships Android/iOS builds; rebuild for arm64. Effects already fall back if it's missing. |
| Terrain3D (far lands) | GDExtension | Supports Android; rebuild for arm64. Already optional ("far terrain MISSING" is handled). |
| ozz-animation (our ozz_godot) | GDExtension | Not needed: the recorded-clip fallback (BakedPilgrimAnimator) already runs without it, as on the user's Windows PC. |
| Music (Ogg) | 13 songs | Fine. About 40 MB; can lower Ogg quality to cut the download. |

- **Android** can be built entirely in this cloud setup once the SDK host (dl.google.com) is allowed.
- **iOS** needs a Mac with Xcode and an Apple Developer account ($99/year) for the last step. We can prepare the
  project and the template here, but the final build and upload must happen on a Mac.

## 2. Performance (the biggest job)
Target: a mid-range phone from about 2021 at 30 fps.
- **Renderer:** switch to the Mobile renderer (Forward Mobile). The desktop renderer is too heavy for phones.
- **Effects to drop on phones:** volumetric fog becomes a cheap fog plane, plus no SSAO and no glow (the
  existing "Low quality" setting already does most of this). Shadows short or baked; snow fewer particles.
- **Smaller world:**
  - voxel view distance 224 → about 128 (the far lands hide the edge);
  - fewer far-land grass instances;
  - pilgrim count unchanged (6–8).
- **Navmesh baking** already runs on worker threads; keep it, but bake smaller tiles.
- **Battery:** cap at 30 fps, and lower the resolution scale (render at 0.75, upscale with FSR1).
- **Test:** a "phone preset" switch on desktop (`--mobile`) that applies all of the above, so most tuning can be
  done and measured here before a real phone is needed.

## 3. Touch controls (a phone-first design, not a port)
Landscape only. Everything the mouse does gets a finger version:
- **Shaping:** one finger on the ground uses the selected tool. Hold to Carve/Raise/Smooth/Flatten; drag start→end
  for Bridge/Tunnel/Stairs; tap to place a Lantern.
- **Camera:**
  - two fingers drag to orbit, pinch to zoom, two-finger vertical drag (or the dock's Up/Down) to fly;
  - one finger on empty sky pans.
- **Tool bar:** the same 8 tiles, larger (at least 48 dp each), at the bottom; brush size as a slider.
- **The left dock** (speed, Stop/Go, follow, walk view, undo, menu) already works with taps. Make it larger and
  collapsible.
- **Tap a wizard** to follow them (already works with a click).
- **Accidental edits:** a short hold (about 0.15 s) before an edit starts, so a camera gesture never digs a hole.
- **Readable on a phone:**
  - the HUD's UiRoot scaling already adapts to screen size; it needs a phone layout pass (bigger text, fewer cards);
  - the tutorial lessons get touch wording.

## 4. Store and business
- **Google Play:**
  - $25 one-time developer account;
  - new personal accounts must run a closed test with 12 testers for 14 days before going public;
  - needs a privacy policy page; the game collects no data, which keeps this simple;
  - build as an Android App Bundle (.aab).
- **Apple App Store:** $99/year, a Mac, App Review.
- **AI content:**
  - At the time of writing, neither store requires disclosing that a game's code, art or music was made with AI tools. Their AI rules target apps that *generate* content for users.
  - Steam does ask developers to disclose AI use. Mobile avoids that checkbox, not the possibility that players find out.
  - The rules change, so check them again before publishing.
- **Price:** a premium price (no ads) suits a calm, crafted game; or free with a one-time "unlock full climb" after
  the first region.

## Order of work (hourly check-ins pick the next unchecked item)
- [x] M-1 (DONE 12-21, extras/phone_mode.gd; real-phone fps still to measure) `--mobile` preset on desktop: Mobile renderer, low effects, view distance 128, 30 fps cap. Measure fps
      with the bot.
- [x] M-2 (DONE 12-21, extras/touch_controls.gd + spirit.gd touch_block/touch_hold; tested with simulated touches) Touch input: emulate touch from mouse in tests; gestures for tools and camera; edit hold delay.
- [x] M-3 (DONE 12-21: UI 1.3x, tappable tool bar + brush -/+, foldable dock, no key hints, finger wording in tips/tutorial) Phone UI pass: larger tool bar and dock, collapsible dock, touch wording in the tutorial and How to play.
- [x] M-4 (DONE 12-21: debug APK on branch android-build via tools/release_android.sh; untested on a device) Android export template with godot_voxel (needs dl.google.com for the Android SDK/NDK), plus Effekseer
      and Terrain3D for arm64. Debug APK the user can install on their own phone.
- [~] M-5 (icon DONE, .aab pipeline DONE via tools/build_aab.sh, PRIVACY.md drafted; needs the user's upload key and a hosted privacy page) Play Store bundle (.aab), icons, splash, privacy policy page.
- [ ] M-6 iOS: project settings ready; the final build on the user's Mac.
