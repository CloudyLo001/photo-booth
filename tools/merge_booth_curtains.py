"""Assemble the finished booth: booth shell + camera + two curtains, one GLB.

    python tools/merge_booth_curtains.py
    python tools/merge_booth_curtains.py --full-camera   # keep the camera's hidden insides too

Reads  models/booth.glb, models/camera.glb, models/curtain.glb, viewer/layout.json
Writes models/booth-with-curtains.glb

Camera: the booth's own stand-in camera (Camera_Body, Camera_Lens) is taken out
and models/camera.glb is mounted in its place behind the glass, as the node
Camera_Assembly. Its Body_Internal group (circuit boards, battery, sensor) can
never be seen inside the closed body, so it is left out unless --full-camera.

Curtains: the curtain's geometry is stored once and used by both curtains.
Each has its own nodes and its own clip, so they open independently:

    Curtain_Front (+Z entry)  clip "CurtainFrontOpen"   rest pose: open
    Curtain_Back  (-Z entry)  clip "CurtainBackOpen"    rest pose: closed

In both clips time 0 is closed and the end of the clip is fully stacked.
"""
import argparse
import copy
import json
import os
import struct

import numpy as np

from inspect_glb import local_matrix

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# Where the camera sits in the booth, in the booth's metres.
BRACKET_TOP_Y = 1.145  # the camera stands on the booth's bracket
GLASS_X = -0.266  # the window it looks through
LENS_CLEARANCE = 0.009  # gap between the lens front and the glass
BRACKET_FORWARD = 0.05  # how far the bracket moves to stay under the camera
REPLACED = {"Camera_Body", "Camera_Lens"}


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


def map_texture_refs(obj, fn):
    """Rewrites every texture index inside a material (extensions included)."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k.endswith("Texture") and isinstance(v, dict) and "index" in v:
                v["index"] = fn(v["index"])
            else:
                map_texture_refs(v, fn)
    elif isinstance(obj, list):
        for v in obj:
            map_texture_refs(v, fn)


def texture_refs(obj, found):
    map_texture_refs(obj, lambda i: found.add(i) or i)
    return found


def read_vec3(gltf, binary, accessor_index):
    a = gltf["accessors"][accessor_index]
    v = gltf["bufferViews"][a["bufferView"]]
    start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    return np.frombuffer(binary, dtype="<f4", count=a["count"] * 3, offset=start).reshape(-1, 3)


def append_data(out, parts, src, src_bin):
    """Copies src's buffers, materials and meshes into out. Returns the index
    offsets its nodes and animations must be shifted by."""
    for key in ("bufferViews", "accessors", "samplers", "images", "textures", "materials", "meshes", "nodes", "animations"):
        out.setdefault(key, [])
    size = sum(len(p) for p in parts)
    pad = (4 - size % 4) % 4
    parts.append(b"\0" * pad)
    bin_off = size + pad
    parts.append(src_bin)
    off = {k: len(out[k]) for k in ("bufferViews", "accessors", "samplers", "images", "textures", "materials", "meshes")}

    for v in src["bufferViews"]:
        v = dict(v)
        v["byteOffset"] = v.get("byteOffset", 0) + bin_off
        out["bufferViews"].append(v)
    for a in src["accessors"]:
        a = dict(a)
        a["bufferView"] += off["bufferViews"]
        out["accessors"].append(a)
    out["samplers"] += src.get("samplers", [])
    for im in src.get("images", []):
        im = dict(im)
        im["bufferView"] += off["bufferViews"]
        out["images"].append(im)
    for t in src.get("textures", []):
        t = dict(t)
        t["source"] += off["images"]
        if "sampler" in t:
            t["sampler"] += off["samplers"]
        out["textures"].append(t)
    for m in src.get("materials", []):
        m = copy.deepcopy(m)
        map_texture_refs(m, lambda i: i + off["textures"])
        out["materials"].append(m)
    a0, m0 = off["accessors"], off["materials"]
    for me in src["meshes"]:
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
    for key in ("extensionsUsed", "extensionsRequired"):
        merged = sorted(set(out.get(key, [])) | set(src.get(key, [])))
        if merged:
            out[key] = merged
    return off


def node_bounds(gltf, root, skip=()):
    """Bounding box of a node tree, in the space of the tree's root."""
    lo, hi = np.full(3, np.inf), np.full(3, -np.inf)
    stack = [(root, np.eye(4))]
    while stack:
        i, parent = stack.pop()
        n = gltf["nodes"][i]
        if n.get("name") in skip:
            continue
        m = parent if i == root else parent @ local_matrix(n)
        if "mesh" in n:
            for p in gltf["meshes"][n["mesh"]]["primitives"]:
                a = gltf["accessors"][p["attributes"]["POSITION"]]
                mn, mx = a["min"], a["max"]
                corners = np.array([[x, y, z, 1.0] for x in (mn[0], mx[0]) for y in (mn[1], mx[1]) for z in (mn[2], mx[2])])
                w = (m @ corners.T).T[:, :3]
                lo, hi = np.minimum(lo, w.min(0)), np.maximum(hi, w.max(0))
        stack += [(c, m) for c in n.get("children", [])]
    return lo, hi


def mount_camera(out, parts, full_camera):
    cam, cam_bin = read_glb(os.path.join(ROOT, "models", "camera.glb"))
    off = append_data(out, parts, cam, cam_bin)
    root = cam["scenes"][0]["nodes"][0]
    skip = set() if full_camera else {"Body_Internal"}

    # The camera is modelled looking along its own +Z, standing on y = 0.
    lo, hi = node_bounds(cam, root, skip)
    lens = next(i for i, n in enumerate(cam["nodes"]) if n.get("name") == "Lens_Exterior")
    llo, lhi = node_bounds(cam, lens)
    lens_x = (llo[0] + lhi[0]) / 2  # the lens is not centred on the body

    n0 = len(out["nodes"])
    for i, n in enumerate(cam["nodes"]):
        n = copy.deepcopy(n)
        if "children" in n:
            n["children"] = [c + n0 for c in n["children"] if cam["nodes"][c].get("name") not in skip]
        if "mesh" in n:
            n["mesh"] += off["meshes"]
        if i == root:
            n["name"] = "Camera_Assembly"
            # Quarter turn so its +Z (the lens) faces the seat, which is the booth's +X.
            n["rotation"] = [0.0, 0.70710678, 0.0, 0.70710678]
            n["translation"] = [GLASS_X - LENS_CLEARANCE - float(hi[2]), BRACKET_TOP_Y - float(lo[1]), float(lens_x)]
        out["nodes"].append(n)
    out["scenes"][out.get("scene", 0)]["nodes"].append(n0 + root)
    return {"lensAxisY": BRACKET_TOP_Y - float(lo[1]) + float((llo[1] + lhi[1]) / 2),
            "size": [round(float(x), 3) for x in hi - lo], "insidesIncluded": full_camera}


def hang_curtains(out, parts, layout):
    cur, cur_bin = read_glb(os.path.join(ROOT, "models", "curtain.glb"))
    off = append_data(out, parts, cur, cur_bin)
    a0, me0 = off["accessors"], off["meshes"]
    clip = cur["animations"][0]
    cur_root = cur["scenes"][0]["nodes"][0]
    n_targets = len(cur["meshes"][0]["primitives"][0]["targets"])
    # Where each curtain node sits when the clip is at its end (fully open).
    open_translation = {}
    for ch in clip["channels"]:
        if ch["target"]["path"] == "translation":
            keys = read_vec3(cur, cur_bin, clip["samplers"][ch["sampler"]]["output"])
            open_translation[ch["target"]["node"]] = [float(x) for x in keys[-1]]

    # Each curtain's own +X runs along the rod from the seat end, so it is turned
    # half a turn to face the camera tower.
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
    return cur.get("extras", {}).get("duration")


def prune(g, binary):
    """Drops everything the scene no longer reaches and repacks the buffer."""
    if g.get("skins") or g.get("cameras"):
        raise SystemExit("prune() does not handle skins or cameras.")
    nodes = []
    stack = list(g["scenes"][g.get("scene", 0)]["nodes"])
    seen = set()
    while stack:
        i = stack.pop()
        if i in seen:
            continue
        seen.add(i)
        stack += g["nodes"][i].get("children", [])
    nodes = sorted(seen)
    nmap = {old: new for new, old in enumerate(nodes)}

    meshes = sorted({g["nodes"][i]["mesh"] for i in nodes if "mesh" in g["nodes"][i]})
    memap = {old: new for new, old in enumerate(meshes)}
    acc, mats = set(), set()
    for m in meshes:
        for p in g["meshes"][m]["primitives"]:
            acc |= set(p["attributes"].values())
            if "indices" in p:
                acc.add(p["indices"])
            for t in p.get("targets", []):
                acc |= set(t.values())
            if "material" in p:
                mats.add(p["material"])
    anims = []
    for a in g.get("animations", []):
        a = copy.deepcopy(a)
        a["channels"] = [c for c in a["channels"] if c["target"].get("node") in nmap]
        if a["channels"]:
            used = sorted({c["sampler"] for c in a["channels"]})
            smap = {old: new for new, old in enumerate(used)}
            a["samplers"] = [a["samplers"][s] for s in used]
            for c in a["channels"]:
                c["sampler"] = smap[c["sampler"]]
            for s in a["samplers"]:
                acc |= {s["input"], s["output"]}
            anims.append(a)
    mats = sorted(mats)
    mmap = {old: new for new, old in enumerate(mats)}
    texs = set()
    for m in mats:
        texture_refs(g["materials"][m], texs)
    texs = sorted(texs)
    tmap = {old: new for new, old in enumerate(texs)}
    imgs = sorted({g["textures"][t]["source"] for t in texs})
    imap = {old: new for new, old in enumerate(imgs)}
    samps = sorted({g["textures"][t]["sampler"] for t in texs if "sampler" in g["textures"][t]})
    smap2 = {old: new for new, old in enumerate(samps)}
    acc = sorted(acc)
    amap = {old: new for new, old in enumerate(acc)}
    views = sorted({g["accessors"][a]["bufferView"] for a in acc} | {g["images"][i]["bufferView"] for i in imgs})
    vmap = {old: new for new, old in enumerate(views)}

    packed = bytearray()
    new_views = []
    for v in views:
        bv = dict(g["bufferViews"][v])
        while len(packed) % 4:
            packed.append(0)
        start = bv.get("byteOffset", 0)
        chunk = binary[start:start + bv["byteLength"]]
        bv["byteOffset"] = len(packed)
        packed += chunk
        new_views.append(bv)

    out = {k: v for k, v in g.items() if k not in ("nodes", "meshes", "accessors", "bufferViews", "materials", "textures", "images", "samplers", "animations", "buffers", "scenes")}
    out["bufferViews"] = new_views
    out["accessors"] = [dict(g["accessors"][a], bufferView=vmap[g["accessors"][a]["bufferView"]]) for a in acc]
    out["samplers"] = [g.get("samplers", [])[s] for s in samps]
    out["images"] = [dict(g["images"][i], bufferView=vmap[g["images"][i]["bufferView"]]) for i in imgs]
    out["textures"] = []
    for t in texs:
        tex = dict(g["textures"][t], source=imap[g["textures"][t]["source"]])
        if "sampler" in tex:
            tex["sampler"] = smap2[tex["sampler"]]
        out["textures"].append(tex)
    out["materials"] = []
    for m in mats:
        mat = copy.deepcopy(g["materials"][m])
        map_texture_refs(mat, lambda i: tmap[i])
        out["materials"].append(mat)
    out["meshes"] = []
    for m in meshes:
        me = copy.deepcopy(g["meshes"][m])
        for p in me["primitives"]:
            p["attributes"] = {k: amap[v] for k, v in p["attributes"].items()}
            if "indices" in p:
                p["indices"] = amap[p["indices"]]
            if "material" in p:
                p["material"] = mmap[p["material"]]
            if "targets" in p:
                p["targets"] = [{k: amap[v] for k, v in t.items()} for t in p["targets"]]
        out["meshes"].append(me)
    out["nodes"] = []
    for i in nodes:
        n = copy.deepcopy(g["nodes"][i])
        if "children" in n:
            n["children"] = [nmap[c] for c in n["children"]]
        if "mesh" in n:
            n["mesh"] = memap[n["mesh"]]
        out["nodes"].append(n)
    for a in anims:
        for c in a["channels"]:
            c["target"]["node"] = nmap[c["target"]["node"]]
        for s in a["samplers"]:
            s["input"], s["output"] = amap[s["input"]], amap[s["output"]]
    if anims:
        out["animations"] = anims
    scene = dict(g["scenes"][g.get("scene", 0)])
    scene["nodes"] = [nmap[i] for i in scene["nodes"]]
    out["scenes"] = [scene]
    out["scene"] = 0
    return out, bytes(packed)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--full-camera", action="store_true", help="keep the camera's hidden internal parts")
    args = ap.parse_args()

    out, booth_bin = read_glb(os.path.join(ROOT, "models", "booth.glb"))
    with open(os.path.join(ROOT, "viewer", "layout.json")) as f:
        layout = json.load(f)
    parts = [booth_bin]

    # Take the stand-in camera out of the booth.
    scene = out["scenes"][out.get("scene", 0)]
    scene["nodes"] = [i for i in scene["nodes"] if out["nodes"][i].get("name") not in REPLACED]
    for n in out["nodes"]:
        if "children" in n:
            n["children"] = [c for c in n["children"] if out["nodes"][c].get("name") not in REPLACED]

    # The new camera sits further forward than the stand-in did, so its bracket follows.
    for n in out["nodes"]:
        if n.get("name") == "Camera_Bracket":
            t = n.get("translation", [0.0, 0.0, 0.0])
            n["translation"] = [t[0] + BRACKET_FORWARD, t[1], t[2]]

    camera = mount_camera(out, parts, args.full_camera)
    duration = hang_curtains(out, parts, layout)

    out.setdefault("extras", {})
    out["extras"]["curtains"] = {
        "front": {"node": "Curtain_Front", "clip": "CurtainFrontOpen", "restPose": "open"},
        "back": {"node": "Curtain_Back", "clip": "CurtainBackOpen", "restPose": "closed"},
        "clipDuration": duration,
    }
    out["extras"]["camera"] = {"node": "Camera_Assembly", **camera}

    out, binary = prune(out, b"".join(parts))
    dst = os.path.join(ROOT, "models", "booth-with-curtains.glb")
    write_glb(dst, out, binary)
    print(json.dumps({"file": os.path.relpath(dst, ROOT), "bytes": os.path.getsize(dst),
                      "nodes": len(out["nodes"]), "meshes": len(out["meshes"]),
                      "materials": len(out["materials"]), "camera": camera,
                      "animations": [a["name"] for a in out.get("animations", [])]}, indent=1))


if __name__ == "__main__":
    main()
