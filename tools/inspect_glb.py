"""Print a GLB's parts with their world-space bounding boxes (metres)."""
import json
import struct
import sys

import numpy as np


def load(path):
    with open(path, "rb") as f:
        data = f.read()
    jlen = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20:20 + jlen])


def local_matrix(n):
    if "matrix" in n:
        return np.array(n["matrix"], dtype=float).reshape(4, 4).T
    t = np.eye(4)
    t[:3, 3] = n.get("translation", [0, 0, 0])
    x, y, z, w = n.get("rotation", [0, 0, 0, 1])
    r = np.eye(4)
    r[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                 [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                 [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
    s = np.diag(list(n.get("scale", [1, 1, 1])) + [1])
    return t @ r @ s


def main(path, needle=None):
    g = load(path)
    nodes, meshes, acc = g["nodes"], g.get("meshes", []), g["accessors"]
    rows = []

    def walk(i, parent):
        n = nodes[i]
        m = parent @ local_matrix(n)
        if "mesh" in n:
            lo, hi = np.full(3, np.inf), np.full(3, -np.inf)
            tris = 0
            for p in meshes[n["mesh"]]["primitives"]:
                a = acc[p["attributes"]["POSITION"]]
                mn, mx = np.array(a["min"]), np.array(a["max"])
                corners = np.array([[x, y, z, 1] for x in (mn[0], mx[0]) for y in (mn[1], mx[1]) for z in (mn[2], mx[2])])
                w = (m @ corners.T).T[:, :3]
                lo, hi = np.minimum(lo, w.min(0)), np.maximum(hi, w.max(0))
                tris += (acc[p["indices"]]["count"] if "indices" in p else a["count"]) // 3
            rows.append((n.get("name", f"node{i}"), lo, hi, tris))
        for c in n.get("children", []):
            walk(c, m)

    for r in g["scenes"][g.get("scene", 0)]["nodes"]:
        walk(r, np.eye(4))

    lo = np.min([r[1] for r in rows], axis=0)
    hi = np.max([r[2] for r in rows], axis=0)
    print(f"parts={len(rows)} tris={sum(r[3] for r in rows)} materials={len(g.get('materials', []))} "
          f"textures={len(g.get('textures', []))} ext={g.get('extensionsUsed', [])}")
    print("bbox min", np.round(lo, 3), "max", np.round(hi, 3), "size", np.round(hi - lo, 3))
    for name, a, b, t in rows:
        if needle and needle.lower() not in name.lower():
            continue
        print(f"{name:42s} min {np.round(a, 3)} max {np.round(b, 3)} tris {t}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
