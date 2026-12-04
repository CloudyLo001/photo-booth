# Photo booth

A Mint-generated photo booth with two curtains that open, close and collapse.

![The booth with its front curtain open](renders/07-combined-model-rest-pose.jpg)

| Camera wall from the seat | Lens behind the glass | Inside the machine tower |
| --- | --- | --- |
| ![Camera wall](renders/03-inside-camera-wall.jpg) | ![Camera lens](renders/04-camera-lens.jpg) | ![Internal components](renders/05-internal-components.jpg) |

| Path | What it is |
| --- | --- |
| `prompts/photo-booth-mint-prompt.md` | The prompt sent to Mint Modeler (Max tier) |
| `models/booth-with-curtains.glb` | **The one to use:** the booth with both curtains hanging on it |
| `models/booth.glb` | The booth alone, as Mint delivered it (no curtains) |
| `models/curtain.glb` | One curtain alone, built by `tools/build_curtain.py` |
| `viewer/` | Small three.js page that shows the combined model |
| `renders/` | Screenshots of the result from that page |
| `mint-assets.json` | Which Mint project and asset the booth came from |

## See it

```powershell
python -m http.server 8123 --bind 127.0.0.1
```

Then open http://localhost:8123/viewer/index.html. The two sliders open and close the front and back curtains. **Inside** sits you on the bench facing the camera wall, **Lens** moves in on the camera window, **Internals** takes the service doors off the machine tower.

## The booth

1.61 m long, 0.79 m wide, 1.95 m tall, in metres, Y up, standing on the origin. 33 named parts, about 121k triangles, so single pieces can be hidden, moved or re-coloured:

- Shell: `Frame`, `Roof`, `Feet`, `End_Wall`, `Bench`, `Floor_Mat`, `Tower_Panel_L/R`, `Slot_Plate_L/R`, `Poster_Lightbox_L/R`
- Service doors: `Tower_Door_Upper`, `Tower_Door_Lower`
- Camera wall: `Camera_Wall`, `Camera_Glass`, `Flash_Diffuser`, `Touchscreen`
- Inside the tower: `Camera_Body`, `Camera_Lens`, `Camera_Bracket`, `Camera_Shroud`, `Strobe_Head`, `PC`, `Power_Strip`, `Printer`, `Printer_Chute`, `Cooling_Fan`, `Cables`, `Tower_Shelf`, `Tower_Floor`
- `Curtain_Rod_L`, `Curtain_Rod_R`: the rods the curtains hang from

List them again any time with:

```powershell
python tools/inspect_glb.py models/booth.glb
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

After changing the curtain or `viewer/layout.json`, put it back on the booth:

```powershell
python tools/merge_booth_curtains.py
```

## Credits

The booth is modelled on the Classic booth by [Majestic Photobooth](https://www.majesticphotobooth.com/classic-photo-booth), from a photo of it. This project is not affiliated with or endorsed by them; the name on the floor mat is theirs. The booth mesh was generated with [Mint](https://mint.gg) Modeler from the prompt in `prompts/`. The curtain, the scripts and the viewer were written for this project.
