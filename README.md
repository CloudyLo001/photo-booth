# Photo booth

Step into a 3D photo booth in the browser: the curtain draws back, you walk in and sit down, pick a strip and a look, pose through the countdowns, wait while it develops, then walk round to the slot and watch your strip slide out.

![Arriving at the booth](renders/10-experience-landing.jpg)

| Sitting down | Counting down | Out of the slot |
| --- | --- | --- |
| ![Setting up the strip](renders/11-experience-setup.jpg) | ![Countdown](renders/12-experience-countdown.jpg) | ![The strip leaving the slot](renders/15-experience-print-slot.jpg) |

## Run it

```powershell
python tools/serve.py
```

Then open http://localhost:8123. It needs internet the first time (three.js and the heading font load from a CDN) and asks for the camera once you are seated. Photos never leave the browser: nothing is uploaded.

No camera, or testing? Open http://localhost:8123/?camera=demo to use a drawn stand-in instead of the camera.

## The visit

1. **Arrive.** The booth stands with both curtains drawn.
2. **Enter.** The camera walks up, the front curtain collapses to one side, you step in, sit facing the lens, and the curtain closes behind you.
3. **Set up.** Choose who is in it, the strip format, the look and the paper colour. Every look is previewed live.
4. **Shoot.** Each pose gets a prompt, a 3-2-1, the booth's strobe and a shutter. The live picture sits inside the strip, in the frame it is about to fill.
5. **Develop.** The strip comes up out of the dark.
6. **Print.** You step out, walk to the delivery slot, and the strip slides out and lifts up to you. Save it or share it.

### Strip formats

| Format | Poses | Print it is modelled on |
| --- | --- | --- |
| Classic strip | 4 | 2 × 6 in, the standard booth strip |
| Three poses | 3 | 2 × 6 in, as printed on this booth's sign |
| Four-cut grid | 4 | 4 × 6 in, the 2 × 2 layout of Korean four-cut booths |
| Two halves | 4, split | Every frame is split down the middle for two people |

### Looks

Silver (the classic high-contrast black and white), Soft grey, Noir, Colour, Sepia, Faded 70s, Cool flash and Cyanotype. Each is a small recipe in `app/filters.js` (contrast, tint, grain, corner darkening) run over the pixels, so the preview and the saved strip match in every browser.

### Two halves

![Taking one half of a strip](renders/13-experience-two-halves.jpg)

One person takes the left half of all four frames. Then either:

- **Finish it here:** a second person sits down and fills the right halves, seeing the poses already there.
- **Send my half:** the booth saves `booth-half.png` (or opens the phone's share sheet). The friend opens the booth, taps **I have a half**, picks that picture, and finishes the strip from wherever they are.

Sending is by file, not by link, because a link needs a server to hold the photos and this project has none.

## What is in here

| Path | What it is |
| --- | --- |
| `index.html`, `app/` | The experience: `main.js` (the visit), `stage.js` (3D and camera moves), `feed.js` (camera), `filters.js`, `strip.js` (formats and the print), `sound.js` |
| `models/booth-with-curtains.glb` | The finished booth: shell, camera and both curtains in one file |
| `models/booth.glb` | The booth alone, as Mint delivered it (no curtains, stand-in camera) |
| `models/camera.glb` | The camera alone, as Mint delivered it (with all its internal parts) |
| `models/curtain.glb` | One curtain alone, built by `tools/build_curtain.py` |
| `viewer/` | A plain model viewer with curtain sliders and Inside / Lens / Internals views, at `/viewer/index.html` |
| `prompts/photo-booth-mint-prompt.md` | The prompt sent to Mint Modeler (Max tier) |
| `tools/` | `serve.py` (local server), curtain builder, model merger, model inspector |
| `renders/` | Screenshots |
| `mint-assets.json` | Which Mint project and asset the booth came from |

All sounds, including the short loop during the shoot, are generated in the browser by `app/sound.js`. There are no audio files and no third-party music.

## The booth

![Camera wall, lens and internals](renders/05-internal-components.jpg)

1.61 m long, 0.79 m wide, 1.95 m tall, in metres, Y up, standing on the origin. Every piece is a named part, so single pieces can be hidden, moved or re-coloured. The finished file is about 523k triangles, most of them the camera.

![The camera behind the glass](renders/17-new-camera-lens.jpg)

The camera behind the glass is its own detailed model (`models/camera.glb`), mounted on the booth's bracket with its lens centred in the window. It replaces the simple stand-in camera the booth was generated with. Its `Body_Internal` group (circuit boards, battery, sensor) can never be seen inside the closed body, so the booth file leaves it out to stay lighter; `python tools/merge_booth_curtains.py --full-camera` puts it back.

The booth's own parts:

- Shell: `Frame`, `Roof`, `Feet`, `End_Wall`, `Bench`, `Floor_Mat`, `Tower_Panel_L/R`, `Slot_Plate_L/R`, `Poster_Lightbox_L/R`
- Service doors: `Tower_Door_Upper`, `Tower_Door_Lower`
- Camera wall: `Camera_Wall`, `Camera_Glass`, `Flash_Diffuser`, `Touchscreen`
- Camera: `Camera_Assembly` (with `Body_Exterior`, `Lens_Exterior`, `Lens_Internal` and their parts inside it)
- Inside the tower: `Camera_Bracket`, `Camera_Shroud`, `Strobe_Head`, `PC`, `Power_Strip`, `Printer`, `Printer_Chute`, `Cooling_Fan`, `Cables`, `Tower_Shelf`, `Tower_Floor`
- `Curtain_Rod_L`, `Curtain_Rod_R`: the rods the curtains hang from

List them again any time with:

```powershell
python tools/inspect_glb.py models/booth-with-curtains.glb
```

## How the curtain works

The curtain is not a cloth simulation. It is one mesh with baked shapes, so it runs anywhere a GLB runs and always lands in the same place.

- The fabric is a fixed length clipped to 10 rings. Each stretch between two rings is one fold whose length never changes. When the rings slide together the folds cannot get shorter, so they swing round into deep loops. That is the collapse.
- `curtain.glb` stores the closed shape plus five morph targets (`open_20` to `open_100`), and one animation, `CurtainOpen`, that steps through them while sliding the rings along the rod. Time 0 is closed, the end of the clip is fully stacked.
- `booth-with-curtains.glb` holds that curtain twice (the geometry is stored once), each with its own nodes and clip:

| Curtain | Node | Clip | Pose when just loaded |
| --- | --- | --- | --- |
| Front entry (+Z, `Curtain_Rod_R`) | `Curtain_Front` | `CurtainFrontOpen` | open, stacked at the seat end |
| Back entry (-Z, `Curtain_Rod_L`) | `Curtain_Back` | `CurtainBackOpen` | closed |

- To set any amount of openness, scrub a clip instead of playing it. `viewer/curtain.js` does this:

```js
import { Curtain } from './curtain.js';

// gltf = loaded models/booth-with-curtains.glb
const front = Curtain.fromScene(gltf, 'Curtain_Front', 'CurtainFrontOpen');
front.setOpen(1);     // eases open
front.setOpen(0);     // eases closed
front.update(dt);     // call every frame
```

In Blender, Unity, Unreal or Godot, import `booth-with-curtains.glb` and scrub the two clips the same way.

A curtain's origin is on the rod's centre line at the end it stacks against. Its +X runs along the rod, +Y is up. Where the two curtains hang on the booth is set in `viewer/layout.json`.

## Change the curtain

```powershell
python tools/build_curtain.py models/curtain.glb --width 0.98 --drop 1.30 --rings 10
```

`--width` is the rod span the curtain covers when closed, `--drop` is the fabric height, both in metres. Colour, fullness and ring spacing are constants at the top of the script.

After changing the curtain, the camera or `viewer/layout.json`, rebuild the finished booth:

```powershell
python tools/merge_booth_curtains.py
```

## Credits

The photo experience is inspired by a "two halves" booth app shown in an [Instagram reel by itsmaddykim](https://www.instagram.com/reels/DgbUKl2MGul/); the code, design, prompts and sounds here are this project's own, and that app's song is not used.

The booth is modelled on the Classic booth by [Majestic Photobooth](https://www.majesticphotobooth.com/classic-photo-booth), from a photo of it. This project is not affiliated with or endorsed by them; the name on the floor mat is theirs. The camera is modelled on a Canon EOS R6 Mark II with an RF 35 mm lens; Canon and EOS are trademarks of Canon Inc., and this project is not affiliated with or endorsed by them. The booth and camera meshes were generated with [Mint](https://mint.gg) Modeler (the booth from the prompt in `prompts/`). The curtain, the scripts and the viewer were written for this project.
