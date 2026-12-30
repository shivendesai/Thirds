# Plan: from "ok" to Framed level

**Status: nothing started. App is version 9.**

What the user said (29 Dec 2026): it is still far worse than Framed. It has to find shots better. Night is bad. It isn't using the phone's camera to the fullest. It never zooms more than about 3x. Daytime colour is good.

## Why, from the code
1. **Find can't go past 4x.** It looks once, through the 0.5x lens. `minS` is .125 (app.js, `scan` call, and worker.js), so the tightest frame is 1/8 of the view, which is 4x. Scenes are stopped at about 1.2x (`floorS` in scene.js), gems are pushed back below 1/5 of the view (`gtight`), and `soft` punishes tight picks for blur, although a longer lens will take the real photo. `zMax()` also stops at 8. In `zoom.py`, version 9 ended on a median of **0.7x** and never went past 1.5x.
2. **It can't see small things.** A frame is asked for at 1920x1440 (under 3 MP, app.js `getUserMedia`). At 1/10 of the view, a far subject is 144 px wide. At 4032x3024 it is about 300.
3. **The full photo is never taken.** `new ImageCapture(track).takePhoto()` is called with no size. WebKit then picks the *smallest* photo size the camera format offers, so the app nearly always keeps a video frame. Ask for the largest `imageWidth`/`imageHeight` from `getPhotoCapabilities()`.
4. **Night is one short frame.** The stream is locked to 30 frames a second, so no frame can be exposed longer than 1/30 s. `burst()` throws away every frame but one.

## What Safari allows (from WebKit's source and one report from another developer; confirm with the Camera report)
- `zoom` through `applyConstraints` on "Back Triple Camera", .5 to 10. iOS switches lenses by itself.
- Asking `getUserMedia` for 4032x3024 has given 12 MP video frames on an iPhone with three lenses, about 0.2 s to grab. `takePhoto` at the same size took about 1.5 s.
- WebKit sets the shortest and longest frame time from `frameRate`, so asking for 8 to 15 should let the sensor expose for up to 1/8 to 1/15 s.
- Torch, white balance mode and `fillLightMode` flash.
- **Not available:** Apple's Night mode, 48 MP, RAW, ISO or shutter control. Don't promise them.

---

## Stage 1. Use the whole camera (version 10)
First unzip `lab.zip` into `lab/`, delete the zip, add `lab/data/` and `__pycache__/` to `.gitignore`, and delete `engine.js` and `yolo.onnx` if nothing loads them.

- **Take the photo at full size.** Sized `takePhoto`, with the present checks (same framing, not blurrier). Keep the instant frame as a fallback. When people are in it, the best-expression frame still wins.
- **Lift the limits.** `zMax()` up to the lens maximum (10). Let `minS` reach 1/16 to 1/20, and remove the penalties in point 1 where a real lens will cover the zoom. Crop digitally by 1.3x at most.
- **Higher-resolution look.** Give Find the sharpest frame the phone will give, and keep the live view smooth. If 12 MP all the time makes the view slow or hot, switch up only for the scan.
- **Camera report.** Under More, a "Camera report" button. It runs about 20 seconds and shows a page with a Copy button. For .5, 1, 2, 5 and 10x: the zoom really applied, video size, largest `takePhoto` size and time, noise and sharpness. Also: capabilities, whether 24, 15, 10 and 8 frames a second are accepted, the frame rate really measured and how much brighter the picture gets, time for a 4032x3024 stream, iOS version, and scan times. No photos in it. Plain text the user can paste.

Done when: zoom.py goes clearly past 3x on photos with something far away, near subjects are not over-zoomed, and soak.py stays under 900 MB.

## Stage 2. Look deeper (version 11)
Needs the Camera report. Find should work like a photographer who raises a long lens.

1. Look through .5x. Score the whole frame and collect up to about 6 promising places, including ones too small to recognise: things that stand out by colour, light, edge detail or isolation, far ends of leading lines, skyline shapes, windows, signs of life.
2. Look again closer. Cut those places from the 12 MP frame first. For the best 1 to 3, if they are near the middle of the view, zoom the real lens to 2x or 5x for a moment, take a frame, and score again with the models. Cover the lens jump with a still of the live view, so it looks intentional.
3. Judge every candidate at the zoom it would really be taken at, not as a blurry crop.
4. Guide, zoom, look once more when lined up, and go tighter if a tighter frame is better.
5. Give three different shots, not three versions of one: usually one tight, one medium, one wide. "Another" swipes between them.

Keep a full Find under about 4 seconds on the phone. Show the frame closing in on the subject, as the user saw in Framed's videos.

Wide is right only when the place itself is the picture. When unsure between wide and tight, choose tight. Never pick floors, blank walls, cables, screens, ads or posters, or cut people at the joints. Feet and laps at the bottom of the frame mean "crop them out".

Make a proper test for this first: at least 60 sharp photos (2000 px or more) of streets, stations, rooms, parks, skylines and night. For each, mark by eye one or more small targets worth zooming to, or "wide is right". Commit only the list and boxes. Report how often the first pick lands on a target, how often any of the three does, and the zoom.

## Stage 3. Night (version 12)
Needs the Camera report.

- **Notice darkness** from the frame itself. Then drop to 15, 10 or 8 frames a second, whichever the report proved, for longer exposures and a brighter view. Go back when it is light. Show one line: "Hold still for 2 seconds".
- **Stack.** Collect 8 to 24 frames, choose the sharpest as the base, align the others to it (whole frame, then tiles of about 64 px, below one pixel), and average them where they agree. Where something moved, keep the base only, so there are no ghosts. Work in linear light. Do it in WebGL2 in half-float textures with a running sum, so memory stays at two or three frames, never the whole stack.
- **Prefer the 1x lens at night.** The .5x and 5x lenses gather far less light. Find may still choose a tight shot, but take it from the main lens when the long one is darker. The report will show it.
- **Finish.** Clean shadows without smearing texture. Lift faces and foreground, but keep night dark: black sky stays black. Hold back lamps and signs so they keep colour. Warm light may stay a little warm.
- **Find at night.** Score a brightened, cleaned copy, or small things are missed. Look for lit windows, signs, reflections, silhouettes, streetlight pools, light trails.

Test with `burst()` in edit.py: against the clean original, stacking must beat one frame by at least 6 dB and look better, also with 2 to 6 px of shake and with something moving. Try far darker scenes than looks reasonable. Then ask the user for one real night shot, tripod not needed.

## Stage 4. Better taste (version 13 and on)
- Collect far more varied pictures, especially tight details in ordinary rooms and streets, and night. Train the scene model with the recipe in lab/train/README.md. Include crops as blurry and as small as the scan really produces.
- Compare blind with compare.py, at least 60 differing photos. Ship only if the new picks win at least 60% and nothing gets clearly worse.
- Run on the user's misses. They will describe or attach photos in the chat. Use those for looking only, never commit them.
- Ideas to **propose first**: learning from which shots the user keeps, and a live hint that something good is in view before tapping Find.

## Stage 5. Only if the user asks: a real iPhone app
It would add Night-mode style capture, 48 MP and the Neural Engine. Free, it needs their Mac with Xcode, and has to be reinstalled every 7 days. The App Store or no reinstalling needs Apple's 99 dollar a year membership. It can't be done from the phone alone.
