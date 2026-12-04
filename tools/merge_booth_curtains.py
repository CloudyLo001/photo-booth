"""Hang two copies of curtain.glb on the booth and write one combined GLB.

    python tools/merge_booth_curtains.py

Reads  models/booth.glb, models/curtain.glb, viewer/layout.json
Writes models/booth-with-curtains.glb

The curtain's geometry is stored once and used by both curtains. Each curtain
gets its own nodes and its own clip, so they open independently:

    Curtain_Front (+Z entry)  clip "CurtainFrontOpen"   rest pose: open
    Curtain_Back  (-Z entry)  clip "CurtainBackOpen"    rest pose: closed

In both clips time 0 is closed and the end of the clip is fully stacked.
"""
import copy
import json
import os
import struct

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def read_glb(path):
    with open(path, "rb") as f:
        data = f.read()
    jlen = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20:20 + jlen])
    blen = struct.unpack_from("<I", data, 20 + jlen)[0]
    return gltf, data[28 + jlen:28 + jlen + blen]


def write_glb(path, gltf, binary):
    binary = bytes(binary) + b"\0" * ((4 - len(binary) % 4) % 4)
    gltf["buffers"] = [{"byteLength": len(binary)}]
    js = json.dumps(gltf, separators=(",", ":")).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(binary)))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(binary), 0x004E4942) + binary)


def shift_texture_refs(obj, by):
    """Add `by` to every texture index inside a material (extensions included)."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k.endswith("Texture") and isinstance(v, dict) and "index" in v:
                v["index"] += by
            else:
                shift_texture_refs(v, by)
    elif isinstance(obj, list):
        for v in obj:
            shift_texture_refs(v, by)


def read_vec3(gltf, binary, accessor_index):
    a = gltf["accessors"][accessor_index]
    v = gltf["bufferViews"][a["bufferView"]]
    start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    return np.frombuffer(binary, dtype="<f4", count=a["count"] * 3, offset=start).reshape(-1, 3)


def main():
    booth, booth_bin = read_glb(os.path.join(ROOT, "models", "booth.glb"))
    cur, cur_bin = read_glb(os.path.join(ROOT, "models", "curtain.glb"))
    with open(os.path.join(ROOT, "viewer", "layout.json")) as f:
        layout = json.load(f)

    out = booth
    for key in ("bufferViews", "accessors", "samplers", "images", "textures", "materials", "meshes", "nodes", "animations"):
        out.setdefault(key, [])

    pad = (4 - len(booth_bin) % 4) % 4
    bin_off = len(booth_bin) + pad
    binary = booth_bin + b"\0" * pad + cur_bin

    bv0, a0 = len(out["bufferViews"]), len(out["accessors"])
    s0, i0, t0 = len(out["samplers"]), len(out["images"]), len(out["textures"])
    m0, me0 = len(out["materials"]), len(out["meshes"])

    # Curtain data goes in once.
    for v in cur["bufferViews"]:
        v = dict(v)
        v["byteOffset"] = v.get("byteOffset", 0) + bin_off
        out["bufferViews"].append(v)
    for a in cur["accessors"]:
        a = dict(a)
        a["bufferView"] += bv0
        out["accessors"].append(a)
    out["samplers"] += cur.get("samplers", [])
    for im in cur.get("images", []):
        im = dict(im)
        im["bufferView"] += bv0
        out["images"].append(im)
    for t in cur.get("textures", []):
        t = dict(t)
        t["source"] += i0
        if "sampler" in t:
            t["sampler"] += s0
        out["textures"].append(t)
    for m in cur["materials"]:
        m = copy.deepcopy(m)
        shift_texture_refs(m, t0)
        out["materials"].append(m)
    for me in cur["meshes"]:
        me = copy.deepcopy(me)
        for p in me["primitives"]:
            p["attributes"] = {k: v + a0 for k, v in p["attributes"].items()}
            if "indices" in p:
                p["indices"] += a0
            if "material" in p:
                p["material"] += m0
            if "targets" in p:
                p["targets"] = [{k: v + a0 for k, v in t.items()} for t in p["targets"]]
        out["meshes"].append(me)

    clip = cur["animations"][0]
    cur_root = cur["scenes"][0]["nodes"][0]
    n_targets = len(cur["meshes"][0]["primitives"][0]["targets"])
    # Where each curtain node sits when the clip is at its end (fully open).
    open_translation = {}
    for ch in clip["channels"]:
        if ch["target"]["path"] == "translation":
            keys = read_vec3(cur, cur_bin, clip["samplers"][ch["sampler"]]["output"])
            open_translation[ch["target"]["node"]] = [float(x) for x in keys[-1]]

    # Nodes and clips go in once per curtain. Each curtain's own +X runs along the
    # rod from the seat end, so it is turned half a turn to face the camera tower.
    hang = [("Curtain_Front", "CurtainFrontOpen", layout["rodZ"], True),
            ("Curtain_Back", "CurtainBackOpen", -layout["rodZ"], False)]
    for prefix, clip_name, z, start_open in hang:
        n0 = len(out["nodes"])
        for i, n in enumerate(cur["nodes"]):
            n = copy.deepcopy(n)
            if "children" in n:
                n["children"] = [c + n0 for c in n["children"]]
            if "mesh" in n:
                n["mesh"] += me0
            if i == cur_root:
                n["name"] = prefix
                n["translation"] = [layout["anchorX"], layout["rodY"], z]
                n["rotation"] = [0.0, 1.0, 0.0, 0.0]
            else:
                n["name"] = prefix + "_" + n["name"].replace("Curtain_", "")
                if start_open:
                    if i in open_translation:
                        n["translation"] = open_translation[i]
                    if "mesh" in n and "targets" in cur["meshes"][n["mesh"] - me0]["primitives"][0]:
                        n["weights"] = [0.0] * (n_targets - 1) + [1.0]
            out["nodes"].append(n)
        out["scenes"][out.get("scene", 0)]["nodes"].append(n0 + cur_root)

        anim = copy.deepcopy(clip)
        anim["name"] = clip_name
        for s in anim["samplers"]:
            s["input"] += a0
            s["output"] += a0
        for ch in anim["channels"]:
            ch["target"]["node"] += n0
        out["animations"].append(anim)

    out["extensionsUsed"] = sorted(set(out.get("extensionsUsed", [])) | set(cur.get("extensionsUsed", [])))
    out.setdefault("extras", {})["curtains"] = {
        "front": {"node": "Curtain_Front", "clip": "CurtainFrontOpen", "restPose": "open"},
        "back": {"node": "Curtain_Back", "clip": "CurtainBackOpen", "restPose": "closed"},
        "clipDuration": cur.get("extras", {}).get("duration"),
    }

    dst = os.path.join(ROOT, "models", "booth-with-curtains.glb")
    write_glb(dst, out, binary)
    print(json.dumps({"file": os.path.relpath(dst, ROOT), "bytes": os.path.getsize(dst),
                      "nodes": len(out["nodes"]), "meshes": len(out["meshes"]),
                      "animations": [a["name"] for a in out["animations"]]}, indent=1))


if __name__ == "__main__":
    main()
