"""
Step 2 of the offline routing graph: merge the lattice pieces, contract chains of
degree-2 nodes, simplify, and write gzip'd binary tiles the browser loads on demand.

usage: build_graph.py RAW_DIR OUT_DIR
Tile (10 x 10 degrees) = varint stream: nEdges, then per edge
  zigzag(delta nodeA) zigzag(nodeB-nodeA) meta nPts  zigzag(dx,dy)...
meta = class + 3 * stretch, where true length = drawn length * (1 + stretch * 0.03).
Coordinates are in units of 1/5000 degree, delta-coded across the whole tile.
"""
import sys, os, glob, gzip, json, numpy as np, numba as nb
RAW, OUT = sys.argv[1:3]
Q = 5000

@nb.njit(cache=True)
def contract(ptr, adj, cls, deg, el):
    n = len(deg); used = np.zeros(len(adj), nb.boolean)
    seq = np.empty(len(adj) + n, nb.int64); start = [0]; kl = [0]; ll = [0.0]; s = 0; start.pop(); kl.pop(); ll.pop()
    for phase in range(2):                     # phase 1 picks up isolated loops
        for u in range(n):
            if phase == 0 and deg[u] == 2: continue
            for e in range(ptr[u], ptr[u + 1]):
                if used[e]: continue
                start.append(s); worst = 0; length = 0.0; a = u; ee = e; seq[s] = u; s += 1
                while True:
                    b = adj[ee]; used[ee] = True
                    for r in range(ptr[b], ptr[b + 1]):
                        if adj[r] == a: used[r] = True; back = r
                    worst = max(worst, cls[ee]); length += el[ee]; seq[s] = b; s += 1
                    if deg[b] != 2 or b == u: break
                    nx = ptr[b] if ptr[b] != back else ptr[b] + 1
                    if used[nx]: break
                    a = b; ee = nx
                kl.append(worst); ll.append(length)
    start.append(s)
    return seq[:s], np.array(start), np.array(kl), np.array(ll)

@nb.njit(cache=True)
def simplify(x, y, seq, start, tol):
    keep = np.zeros(len(seq), nb.boolean); stack = np.empty((100000, 2), nb.int64)
    for i in range(len(start) - 1):
        a, b = start[i], start[i + 1] - 1; keep[a] = keep[b] = True
        stack[0, 0] = a; stack[0, 1] = b; sp = 1; c = np.cos(np.radians(y[seq[a]]))
        while sp:
            sp -= 1; a, b = stack[sp]
            if b - a < 2: continue
            ax, ay = x[seq[a]] * c, y[seq[a]]; dx, dy = x[seq[b]] * c - ax, y[seq[b]] - ay; L = dx * dx + dy * dy
            best, bi = -1.0, a
            for k in range(a + 1, b):
                px, py = x[seq[k]] * c - ax, y[seq[k]] - ay
                t = 0.0 if L == 0 else min(1.0, max(0.0, (px * dx + py * dy) / L))
                d = (px - t * dx) ** 2 + (py - t * dy) ** 2
                if d > best: best, bi = d, k
            if best > tol * tol:
                keep[bi] = True
                if sp < 99990: stack[sp] = (a, bi); stack[sp + 1] = (bi, b); sp += 2
    return keep

@nb.njit(cache=True)
def lengths(x, y, seq, start, keep):
    out = np.zeros(len(start) - 1)
    for i in range(len(out)):
        p = seq[start[i]]
        for k in range(start[i] + 1, start[i + 1]):
            if keep[k]:
                q = seq[k]; out[i] += np.hypot((x[q] - x[p]) * np.cos(np.radians((y[p] + y[q]) / 2)), y[q] - y[p]) * 111.195; p = q
    return out

@nb.njit(cache=True)
def encode(edges, start, seq, keep, qx, qy, kl, nodeid):
    buf = np.empty(64 + 40 * len(edges) + 12 * sum([start[e + 1] - start[e] for e in edges]), nb.uint8); p = 0
    def put(buf, p, v):
        v = v << 1 if v >= 0 else ((-v) << 1) - 1
        while v >= 128: buf[p] = (v & 127) | 128; v >>= 7; p += 1
        buf[p] = v; return p + 1
    p = put(buf, p, len(edges)); pa = 0; lx = 0; ly = 0
    for e in edges:
        a, b = nodeid[seq[start[e]]], nodeid[seq[start[e + 1] - 1]]
        p = put(buf, p, a - pa); p = put(buf, p, b - a); pa = a
        m = 0
        for k in range(start[e], start[e + 1]): m += keep[k]
        p = put(buf, p, kl[e]); p = put(buf, p, m)
        for k in range(start[e], start[e + 1]):
            if keep[k]:
                X, Y = qx[seq[k]], qy[seq[k]]
                p = put(buf, p, X - lx); p = put(buf, p, Y - ly); lx = X; ly = Y
    return buf[:p]

def load(kind, west, G):
    """Merge every piece on one side of the mid-Atlantic, in as little memory as it takes."""
    NX = 360 * G; cut = 150 * G; E, K, LE, LN, I, SX, SY, CT = ([] for _ in range(8))
    for f in sorted(glob.glob(f'{RAW}/part-*.npz')):
        with np.load(f) as z:
            if f'{kind}_lo' not in z: continue
            g = lambda nm: z[f'{kind}_{nm}']
            lo = g('lo'); m = (lo % NX < cut) == west
            if m.any(): E.append((lo[m], (g('hi')[m] - lo[m]).astype(np.int32))); K.append(g('k')[m]); LE.append(g('le')[m]); LN.append(g('ln')[m])
            i = g('id'); m = (i % NX < cut) == west
            if m.any(): I.append(i[m]); SX.append(g('sx')[m]); SY.append(g('sy')[m]); CT.append(g('ct')[m].astype(np.int32))
    if not E: return None
    ids = np.concatenate(I); del I; un, inv = np.unique(ids, return_inverse=True); del ids; inv = inv.astype(np.int32)
    ct = np.bincount(inv, np.concatenate(CT)); del CT; x = np.bincount(inv, np.concatenate(SX)) / ct; del SX; y = np.bincount(inv, np.concatenate(SY)) / ct; del SY, inv, ct
    n = len(un); lo = np.concatenate([e[0] for e in E]); a = np.searchsorted(un, lo).astype(np.int32); lo += np.concatenate([e[1] for e in E]); del E; b = np.searchsorted(un, lo).astype(np.int32); del lo, un
    key = (a.astype(np.int64) * n + b) * 4 + np.concatenate(K); del K, a, b
    o = np.argsort(key).astype(np.int32); key = key[o]; le = np.concatenate(LE)[o]; ln = np.concatenate(LN)[o]; del LE, LN, o
    m = np.ones(len(key), bool); m[1:] = (key[1:] >> 2) != (key[:-1] >> 2); g = np.cumsum(m) - 1
    el = (np.bincount(g, le) / np.bincount(g, ln)).astype(np.float32); del g, le, ln
    key = key[m]; k = (key & 3).astype(np.uint8); key >>= 2; a, b = (key // n).astype(np.int32), (key % n).astype(np.int32); del key, m
    return x, y, n, a, b, k, el

def build(kind, tol):
    return sorted(q for i, west in enumerate((True, False)) for q in half(kind, tol, west, i << 27))

def half(kind, tol, west, base):
    got = load(kind, west, 1000 if kind == 'road' else 500)
    if not got: return []
    x, y, n, a, b, k, el = got; del got
    src = np.concatenate([a, b]); o = np.argsort(src, kind='stable').astype(np.int32); dst = np.concatenate([b, a])[o]; del a, b
    src = src[o]; kk = np.concatenate([k, k])[o]; el = np.concatenate([el, el])[o]; del k, o
    deg = np.bincount(src, minlength=n); ptr = np.concatenate([[0], np.cumsum(deg)]); del src
    seq, start, kl, ll = contract(ptr, dst, kk, deg, el)
    keep = simplify(x, y, seq, start, tol)
    drawn = lengths(x, y, seq, start, keep)
    stretch = np.clip(np.round((ll / np.maximum(drawn, 1e-3) - 1) / 0.03), 0, 40).astype(np.int64); kl = kl + 3 * stretch
    print(kind, 'true km', ll.sum(), 'drawn km', drawn.sum())
    ends = np.unique(np.concatenate([seq[start[:-1]], seq[start[1:] - 1]]))
    nodeid = np.zeros(n, np.int64); nodeid[ends] = np.arange(len(ends)) + base
    qx, qy = np.round((x + 180) * Q).astype(np.int64), np.round((y + 90) * Q).astype(np.int64)
    s = seq[start[:-1]]; tx = np.clip((x[s] + 180) // 10, 0, 35).astype(int); ty = np.clip((y[s] + 90) // 10, 0, 17).astype(int); t = ty * 36 + tx
    os.makedirs(f'{OUT}/{kind}', exist_ok=True); total = 0; have = []
    for q in np.unique(t):
        e = np.flatnonzero(t == q); e = e[np.argsort(nodeid[seq[start[e]]], kind='stable')]
        raw = encode(e, start, seq, keep, qx, qy, kl, nodeid)
        data = gzip.compress(raw.tobytes(), 9, mtime=0); total += len(data); have.append(int(q))
        open(f'{OUT}/{kind}/{q}.bin', 'wb').write(data)
    print(kind, 'west' if west else 'east', 'cells', n, 'edges', len(kl), 'points', int(keep.sum()), 'MB', total / 1e6, flush=True)
    return have

if __name__ == '__main__':
    idx = {k: build(k, tol) for k, tol in (('road', 0.0006), ('rail', 0.0009), ('ferry', 0.0012))}
    json.dump(idx, open(f'{OUT}/index.json', 'w'))
