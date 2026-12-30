# Thirds

A camera web app for iPhone. The user points the phone at anything, taps Find, and the app picks the best photo hiding in the scene, guides the phone to it with arrows, zooms in with the real lenses, takes it and edits it by itself. The bar is the iPhone app "Framed": match how well it works, never its screens, name or artwork.

Static site, no build step. GitHub Pages serves the root of `main` at https://shivendesai.github.io/Thirds/ about a minute or two after a merge. **The repo is public.**

The user works only from an iPhone and pays nothing beyond their Claude plan. They can't run commands, open a console or edit code. Never ask them to. Explain in plain words, briefly, and end every piece of work with the exact taps they need to do.

What to build next, in order, is in **PLAN.md**. Do one stage per session. Update its status line when a stage is done.

## Rules
1. **Real zoom.** Good photos are often small and far away. Never lower the zoom to play safe. Never crop digitally when a lens can do it.
2. **Daytime colour stays as it is.** The user likes it. `lab/edit.py` must show 0 changed on daytime photos unless they ask.
3. **No sounds, ever.** On-screen text, or a haptic buzz.
4. **The app does the work.** No new settings or sliders for the user to figure out. New features (not in PLAN.md) are proposed and approved first.
5. **No photos of or from the user in the repo**, and no downloaded photo sets. `lab/data/` is git-ignored.
6. No API keys, paid services, accounts, analytics or uploads. Photos never leave the phone.
7. Look: near-black, off-white, one red-orange accent. Plain and quiet, no gradients or glows, no emoji.

## Things that broke before. Don't repeat them
- **Safari memory.** Too much memory and iOS kills the page, which the user sees as a crash. Use only `ort.wasm.min.js` from onnxruntime-web 1.31.1, `numThreads: 1`, `executionProviders: ['wasm']`. Never the webgpu, asyncify, jsep or bundled builds. One model runs at a time. Free canvases (`kill(c)`), close ImageBitmaps. `lab/soak.py` peak is 757 MB now; keep it under about 900 MB. One 12 MP canvas is 48 MB, so never hold many.
- **Old models stuck on the phone.** The service worker never re-checks saved models. When any `.onnx` changes, raise its number where it is loaded, as in `scene.onnx?v=8`. Keep the cache name `thirds-3`. Test with `lab/upgrade.py`.
- **"Is it updated?"** Raise `VER` in app.js with every delivery. It shows under More. Now 9.
- iOS 26.5 and later only allow a buzz on a real tap, so the frame flashes as well.
- The user keeps the app on the Home Screen. Saved photos (IndexedDB), settings (localStorage `thirds.*`) must survive updates.
- After training, thresholds shift. Recheck the night edit in worker.js (`d` output) and the gem numbers.

## Files
| File | What it does |
|---|---|
| index.html | All screens and CSS |
| app.js | Camera, zoom, Find flow and guidance, shutter and burst, editor, library. Loads the rest |
| worker.js | Runs the models. `scan` finds and ranks framings, `grade` decides the edit, `bodies`/`faces` for people |
| scene.js | Which places in a frame are worth a photo, and the "hidden gem" search for small things |
| depth.js | Vanishing points and leading lines |
| track.js | Follows the chosen spot between frames |
| fx.js, grade.js | WebGL edit, noise and sharpness measuring |
| people.js, direct.js, poses.js | Direct mode and pose copying |
| sw.js | Offline and updates |
| *.onnx | detect (objects), subject (outline), nima (taste), scene (places and gems), grade, people, face, eyes |

Lines are long and dense on purpose. Search, don't scroll. `?debug` on the address exposes `__t.s` (state) and `__fx` (edit functions), and draws a debug box.

## Testing (`lab/`)
Run `bash lab/setup.sh` once per session (add `--train` for training). Then, from `lab/`:

| Command | Shows |
|---|---|
| `python3 zoom.py sheet.jpg 20` | **The one that matters most.** Whole Find flow with a camera whose zoom really works. Which lens zoom it ends on, with pictures |
| `python3 bench.py new.json` | What Find picks on 105 photos it was never trained on |
| `python3 compare.py old.json new.json s.jpg` | Blind A/B of old and new picks. Vote before opening the key |
| `python3 look.py out.jpg a.jpg b.jpg` | Picks on given photos |
| `python3 edit.py OLD s.jpg 16` | Automatic edit, old against new. Add `night` for dark, noisy versions. Also has `burst()` to make shaky night frames |
| `python3 sim.py photo.jpg shot.png` | One run through the app with a screenshot |
| `python3 soak.py 180` | Real Safari engine: memory and reloads |
| `python3 upgrade.py OLD` | An installed old version really updates |

`OLD` is a folder with the old app: `git worktree add /tmp/old origin/main`.

**Look at the pictures.** Open the sheets and judge them like a photographer. Numbers alone have been misleading. A better number with worse pictures is a failure.

If a download is blocked: the cloud environment only reaches certain sites. Use anything on GitHub, PyPI or npm instead, put photos in `lab/data/places/`, and point `photos.json` at file paths. Don't get around the block. If a site is truly needed, tell the user which one to add under their environment's network settings.

What tests here can't show: the real lenses, real night noise, real speed and heat. Say so plainly, and ask the user for one specific photo or the Camera report.

## Delivering
1. Run the tests that fit the change. Always zoom.py or bench.py for Find, edit.py for the edit, soak.py for anything that touches camera or models, upgrade.py if a model or sw.js changed.
2. Raise `VER`. Commit to the session's branch and push. Open a pull request to `main`, with before and after in plain words. Don't merge it yourself; the user does.
3. Tell the user: what changed, how to try it (where to stand, what to point at), and what you couldn't test.
