"""Build an openable, collapsing velvet photo-booth curtain as a GLB.

The curtain is a fixed length of fabric clipped to rings on a rod. Each stretch
of fabric between two rings is one fold whose length never changes, so when the
rings slide together the folds swing round into deep loops instead of the
fabric shrinking. That is what makes it read as cloth collapsing into a stack.

Output (one GLB):
  Curtain                root; origin = rod axis at the anchored (stack) end
    Curtain_Fabric       mesh with morph targets open_20 .. open_100
    Ring_00 .. Ring_NN   chrome rings + clips, translated along the rod
  animation "CurtainOpen": time 0 = closed, time DURATION = fully open.

Local axes: +X along the rod away from the anchored end, +Y up, Z = depth.

Usage: python build_curtain.py OUT.glb [--width 0.98] [--drop 1.30] [--rings 10]
"""
import argparse
import io
import json
import struct

import numpy as np
from PIL import Image

DURATION = 2.0
KEYS = [0.0, 0.2, 0.4, 0.6, 0.8, 1.0]  # openness sampled into morph targets
SEG_PER_FOLD = 32
ROWS = 36
ROD_RADIUS = 0.0125
RING_INNER = 0.021
RING_TUBE = 0.0022
RING_PITCH_OPEN = 0.024  # ring spacing when fully stacked
FABRIC_TOP = -0.048  # fabric top edge below the rod axis
FULLNESS = 1.35  # fabric length / rod span when closed


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def bessel_j0(w):
    phi = (np.arange(2048) + 0.5) * np.pi / 2048
    return float(np.mean(np.cos(w * np.cos(phi))))


def fold_angle(ratio):
    """Swing angle w of a fold whose chord / fabric length equals `ratio`.

    Each fold follows a sine-generated curve: its heading swings as
    w * cos(pi * a / length) along the fabric. That curve keeps its length for
    any w, runs from a gentle wave (small w) to a round, overhanging loop
    (w past 90 degrees), and its chord is length * J0(w).
    """
    lo, hi = 0.0, 2.17  # 2.2 rad is where neighbouring loops would touch
    if ratio >= 1.0:
        return 0.0
    if ratio <= bessel_j0(hi):
        return hi
    for _ in range(40):
        mid = (lo + hi) / 2
        if bessel_j0(mid) > ratio:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def fold_profile(ell, d, n):
    """(x, z, w) at n+1 points evenly spaced along a fold of length ell, chord d."""
    w = fold_angle(d / ell)
    fine = 8 * n
    a = np.linspace(0.0, ell, fine + 1)
    th = w * np.cos(np.pi * a / ell)
    step = ell / fine
    x = np.concatenate([[0.0], np.cumsum((np.cos(th[1:]) + np.cos(th[:-1])) / 2 * step)])
    z = np.concatenate([[0.0], np.cumsum((np.sin(th[1:]) + np.sin(th[:-1])) / 2 * step)])
    z -= np.linspace(0.0, z[-1], fine + 1)  # remove integration drift
    if x[-1] > 1e-9:
        x *= d / x[-1]
    return x[::8], z[::8], w


def fabric_state(t, width, drop, n_rings, fold_len, rng_phase):
    """Vertex grid (rows, cols, 3) for openness t in [0, 1]."""
    n_folds = n_rings - 1
    d_closed = width / n_folds
    d_top = d_closed + (RING_PITCH_OPEN - d_closed) * t  # ring spacing now

    v = np.linspace(0.0, 1.0, ROWS + 1)  # 0 = top edge, 1 = hem
    # Away from the rings the stack relaxes and spreads, most around mid drop.
    spread = smoothstep(0.0, 0.45, v) * (1.0 - 0.32 * smoothstep(0.55, 1.0, v))
    flare = 0.6 * t ** 3  # only shows once the rings are nearly stacked
    d_row = np.minimum(d_top * (1.0 + flare * spread), d_closed)  # (rows,)

    u = np.linspace(0.0, 1.0, SEG_PER_FOLD + 1)
    cols = n_folds * SEG_PER_FOLD + 1
    pos = np.zeros((ROWS + 1, cols, 3))
    s_mat = np.zeros(cols)  # material coordinate along the fabric

    s0 = 0.0
    for k in range(n_folds):
        ell = fold_len[k]
        c0 = k * SEG_PER_FOLD
        sl = slice(c0, c0 + SEG_PER_FOLD + 1)
        s_mat[sl] = s0 + u * ell
        s0 += ell
        sign = 1.0 if k % 2 == 0 else -1.0
        for r in range(ROWS + 1):
            x, z, w = fold_profile(ell, d_row[r], SEG_PER_FOLD)
            sag = 0.006 * w * np.sin(np.pi * u)  # fabric droops between rings
            pos[r, sl, 0] = k * d_row[r] + x
            pos[r, sl, 2] = sign * z
            pos[r, sl, 1] = FABRIC_TOP - v[r] * drop - sag

    # Soft wrinkles tied to the fabric itself, so they travel with it.
    S, V = np.meshgrid(s_mat, v)
    wr = np.zeros_like(S)
    for fs, fv, ph, amp in rng_phase:
        wr += amp * np.sin(fs * S + fv * V + ph)
    grow = smoothstep(0.0, 0.25, V)  # none at the clipped top edge
    pos[:, :, 2] += wr * grow
    pos[:, :, 0] += 0.5 * wr * grow * t
    # Hem hangs a little unevenly.
    pos[:, :, 1] += 0.5 * wr * smoothstep(0.6, 1.0, V)
    return pos, s_mat, v


def grid_normals(pos):
    du = np.gradient(pos, axis=1)
    dv = np.gradient(pos, axis=0)
    n = np.cross(dv, du)
    n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-12)
    return n


def grid_indices(rows, cols):
    idx = []
    for r in range(rows):
        for c in range(cols - 1):
            a = r * cols + c
            b = a + 1
            cc = a + cols
            dd = cc + 1
            idx += [a, cc, b, b, cc, dd]
    return np.array(idx, dtype=np.uint16)


def torus(rc, rt, seg=40, tube=10):
    """Ring in the YZ plane (axis along X), centred on the origin."""
    th = np.linspace(0, 2 * np.pi, seg, endpoint=False)
    ph = np.linspace(0, 2 * np.pi, tube, endpoint=False)
    T, P = np.meshgrid(th, ph, indexing="ij")
    y = (rc + rt * np.cos(P)) * np.cos(T)
    z = (rc + rt * np.cos(P)) * np.sin(T)
    x = rt * np.sin(P)
    pos = np.stack([x, y, z], -1).reshape(-1, 3)
    nrm = np.stack([np.sin(P), np.cos(P) * np.cos(T), np.cos(P) * np.sin(T)], -1).reshape(-1, 3)
    idx = []
    for i in range(seg):
        for j in range(tube):
            a = i * tube + j
            b = i * tube + (j + 1) % tube
            c = ((i + 1) % seg) * tube + j
            d = ((i + 1) % seg) * tube + (j + 1) % tube
            idx += [a, b, c, b, d, c]
    return pos, nrm, np.array(idx)


def box(cx, cy, cz, sx, sy, sz):
    p, n, idx = [], [], []
    faces = [((1, 0, 0), (0, 1, 0), (0, 0, 1)), ((-1, 0, 0), (0, 0, 1), (0, 1, 0)),
             ((0, 1, 0), (0, 0, 1), (1, 0, 0)), ((0, -1, 0), (1, 0, 0), (0, 0, 1)),
             ((0, 0, 1), (1, 0, 0), (0, 1, 0)), ((0, 0, -1), (0, 1, 0), (1, 0, 0))]
    half = np.array([sx, sy, sz]) / 2.0
    for nn, uu, vv in faces:
        nn, uu, vv = map(np.array, (nn, uu, vv))
        base = len(p)
        for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            p.append(np.array([cx, cy, cz]) + (nn + a * uu + b * vv) * half)
            n.append(nn.astype(float))
        idx += [base, base + 1, base + 2, base, base + 2, base + 3]
    return np.array(p), np.array(n), np.array(idx)


def velvet_texture(size=256, seed=7):
    """Small tileable olive velvet colour map with a soft uneven nap."""
    rng = np.random.default_rng(seed)
    f = np.fft.fftfreq(size)[:, None] ** 2 + np.fft.fftfreq(size)[None, :] ** 2
    out = np.zeros((size, size))
    for cutoff, w in ((0.002, 0.35), (0.02, 0.35), (0.2, 0.3)):
        n = np.fft.ifft2(np.fft.fft2(rng.standard_normal((size, size))) * np.exp(-f / cutoff)).real
        out += w * n / n.std()
    out = np.clip(1.0 + 0.035 * out, 0.85, 1.15)
    olive = np.array([76, 90, 26], dtype=float)
    img = np.clip(out[..., None] * olive, 0, 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(img).save(buf, format="JPEG", quality=88)
    return buf.getvalue()


class Glb:
    def __init__(self):
        self.bin = bytearray()
        self.views, self.accessors = [], []

    def view(self, data, target=None):
        while len(self.bin) % 4:
            self.bin.append(0)
        v = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data)}
        if target:
            v["target"] = target
        self.bin += data
        self.views.append(v)
        return len(self.views) - 1

    def acc(self, arr, ctype, atype, target=None, minmax=False):
        arr = np.ascontiguousarray(arr)
        a = {"bufferView": self.view(arr.tobytes(), target), "componentType": ctype,
             "count": int(arr.shape[0]), "type": atype}
        if minmax:
            flat = arr.reshape(arr.shape[0], -1)
            a["min"] = [float(x) for x in flat.min(0)]
            a["max"] = [float(x) for x in flat.max(0)]
        self.accessors.append(a)
        return len(self.accessors) - 1

    def write(self, path, gltf):
        while len(self.bin) % 4:
            self.bin.append(0)
        gltf["buffers"] = [{"byteLength": len(self.bin)}]
        gltf["bufferViews"] = self.views
        gltf["accessors"] = self.accessors
        js = json.dumps(gltf, separators=(",", ":")).encode()
        js += b" " * ((4 - len(js) % 4) % 4)
        total = 12 + 8 + len(js) + 8 + len(self.bin)
        with open(path, "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, total))
            f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
            f.write(struct.pack("<II", len(self.bin), 0x004E4942) + bytes(self.bin))
        return total


def build(out, width, drop, n_rings, seed=3):
    rng = np.random.default_rng(seed)
    n_folds = n_rings - 1
    d_closed = width / n_folds
    # Fabric between rings: FULLNESS times the closed gap, uneven by about 10 %
    # either way like hand-clipped rings.
    fold_len = FULLNESS * d_closed * (0.9 + 0.2 * rng.random(n_folds))
    wrinkles = [(rng.uniform(4, 16), rng.uniform(3, 11), rng.uniform(0, 6.28), rng.uniform(0.0012, 0.003))
                for _ in range(6)]

    states = [fabric_state(t, width, drop, n_rings, fold_len, wrinkles) for t in KEYS]
    base, s_mat, v = states[0]
    rows, cols = base.shape[0], base.shape[1]
    base_n = grid_normals(base)

    f32, u16 = 5126, 5123
    g = Glb()
    P = g.acc(base.reshape(-1, 3).astype(np.float32), f32, "VEC3", 34962, True)
    N = g.acc(base_n.reshape(-1, 3).astype(np.float32), f32, "VEC3", 34962)
    S, V = np.meshgrid(s_mat, v)
    uv = np.stack([S / 0.5, V * drop / 0.5], -1).reshape(-1, 2).astype(np.float32)
    UV = g.acc(uv, f32, "VEC2", 34962)
    I = g.acc(grid_indices(rows - 1, cols), u16, "SCALAR", 34963)

    targets, names = [], []
    for t, (pos, _, _) in zip(KEYS[1:], states[1:]):
        dp = (pos - base).reshape(-1, 3).astype(np.float32)
        dn = (grid_normals(pos) - base_n).reshape(-1, 3).astype(np.float32)
        targets.append({"POSITION": g.acc(dp, f32, "VEC3", 34962, True),
                        "NORMAL": g.acc(dn, f32, "VEC3", 34962)})
        names.append(f"open_{int(round(t * 100))}")

    # One ring with its clip, shared by every ring node.
    rc = RING_INNER + RING_TUBE
    ring_y = -(RING_INNER - ROD_RADIUS)
    tp, tn, ti = torus(rc, RING_TUBE)
    tp[:, 1] += ring_y
    clip_top = ring_y - rc + 0.004
    clip_bot = FABRIC_TOP - 0.012
    bp, bn, bi = box(0, (clip_top + clip_bot) / 2, 0, 0.004, clip_top - clip_bot, 0.012)
    rp = np.vstack([tp, bp]).astype(np.float32)
    rn = np.vstack([tn, bn]).astype(np.float32)
    ri = np.concatenate([ti, bi + len(tp)]).astype(np.uint16)
    RP = g.acc(rp, f32, "VEC3", 34962, True)
    RN = g.acc(rn, f32, "VEC3", 34962)
    RI = g.acc(ri, u16, "SCALAR", 34963)

    tex_view = g.view(velvet_texture())

    # Animation: fabric weights step through the sampled states; rings slide.
    times = g.acc(np.array([k * DURATION for k in KEYS], dtype=np.float32), f32, "SCALAR", None, True)
    w = np.zeros((len(KEYS), len(targets)), dtype=np.float32)
    for i in range(1, len(KEYS)):
        w[i, i - 1] = 1.0
    weights = g.acc(w.reshape(-1), f32, "SCALAR")
    t2 = g.acc(np.array([0.0, DURATION], dtype=np.float32), f32, "SCALAR", None, True)

    nodes = [{"name": "Curtain", "children": list(range(1, n_rings + 2))},
             {"name": "Curtain_Fabric", "mesh": 0}]
    samplers = [{"input": times, "output": weights, "interpolation": "LINEAR"}]
    channels = [{"sampler": 0, "target": {"node": 1, "path": "weights"}}]
    for i in range(n_rings):
        x0, x1 = i * d_closed, i * RING_PITCH_OPEN
        nodes.append({"name": f"Ring_{i:02d}", "mesh": 1, "translation": [x0, 0, 0]})
        out_acc = g.acc(np.array([[x0, 0, 0], [x1, 0, 0]], dtype=np.float32), f32, "VEC3")
        samplers.append({"input": t2, "output": out_acc, "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": i + 2, "path": "translation"}})

    gltf = {
        "asset": {"version": "2.0", "generator": "build_curtain.py"},
        "extensionsUsed": ["KHR_materials_sheen"],
        "scene": 0,
        "scenes": [{"name": "Curtain", "nodes": [0]}],
        "nodes": nodes,
        "meshes": [
            {"name": "Curtain_Fabric", "weights": [0.0] * len(targets),
             "extras": {"targetNames": names},
             "primitives": [{"attributes": {"POSITION": P, "NORMAL": N, "TEXCOORD_0": UV},
                             "indices": I, "material": 0, "targets": targets}]},
            {"name": "Curtain_Ring",
             "primitives": [{"attributes": {"POSITION": RP, "NORMAL": RN}, "indices": RI, "material": 1}]},
        ],
        "materials": [
            {"name": "Velvet_Olive", "doubleSided": True,
             "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0.0,
                                      "roughnessFactor": 0.92},
             "extensions": {"KHR_materials_sheen": {"sheenColorFactor": [0.30, 0.35, 0.12],
                                                    "sheenRoughnessFactor": 0.5}}},
            {"name": "Chrome", "pbrMetallicRoughness": {"baseColorFactor": [0.9, 0.9, 0.92, 1.0],
                                                        "metallicFactor": 1.0, "roughnessFactor": 0.16}},
        ],
        "textures": [{"source": 0, "sampler": 0}],
        "images": [{"bufferView": tex_view, "mimeType": "image/jpeg", "name": "velvet_olive"}],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "animations": [{"name": "CurtainOpen", "samplers": samplers, "channels": channels}],
        "extras": {"closedWidth": width, "openWidth": (n_rings - 1) * RING_PITCH_OPEN,
                   "drop": drop, "rings": n_rings, "duration": DURATION,
                   "fabricLength": float(fold_len.sum())},
    }
    size = g.write(out, gltf)

    # Self-check: the fabric must keep its length at the top edge in every state.
    want = float(fold_len.sum())
    worst = 0.0
    for pos, _, _ in states:
        top = pos[0]
        got = float(np.linalg.norm(np.diff(top, axis=0), axis=1).sum())
        worst = max(worst, abs(got - want) / want)
    spans = [float(p[:, :, 0].max() - p[:, :, 0].min()) for p, _, _ in states]
    depth = [float(p[:, :, 2].max() - p[:, :, 2].min()) for p, _, _ in states]
    print(json.dumps({"file": out, "bytes": size, "verts": rows * cols, "fabricLength": round(want, 4),
                      "worstTopEdgeLengthError": round(worst, 5),
                      "spanPerKey": [round(s, 3) for s in spans],
                      "depthPerKey": [round(s, 3) for s in depth]}, indent=1))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--width", type=float, default=0.98, help="rod span covered when closed (m)")
    ap.add_argument("--drop", type=float, default=1.30, help="fabric height (m)")
    ap.add_argument("--rings", type=int, default=10)
    a = ap.parse_args()
    build(a.out, a.width, a.drop, a.rings)
