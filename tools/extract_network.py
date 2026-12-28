"""
Step 1 of the offline routing graph.

Streams Overture Maps `transportation/segment` (OpenStreetMap-derived, ODbL) from
its public bucket and keeps motorway / trunk / primary roads, main-line railways
and ferry lines. Geometry is resampled and snapped to a lattice (110 m for roads, 220 m
for rail and ferries) so parallel carriageways and tracks collapse into one line. Each
lattice node keeps the mean position of the real points inside it, and each lattice edge
keeps the true ground length of the road it stands for, hairpins included.

usage: extract_network.py OUT_DIR [xmin ymin xmax ymax]
"""
import sys, os, time, numpy as np, pyarrow.fs as fs, pyarrow.parquet as pq, pyarrow.compute as pc, shapely
from multiprocessing import Pool

RELEASE = os.environ.get('OVERTURE_RELEASE', '2026-12-16.0')
BASE = f'overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment'
OUT = sys.argv[1]
CELLS = {'road': 1000, 'rail': 500, 'ferry': 500}   # per degree
ROAD = {'motorway': 0, 'trunk': 1, 'primary': 2}
RAIL = {'standard_gauge': 0, 'narrow_gauge': 0, 'broad_gauge': 0, 'unknown': 1}

def lattice(geoms, cls, G):
    NX = 360 * G
    """-> edges (a,b,class) and per-cell position sums"""
    c, idx = shapely.get_coordinates(geoms, return_index=True)
    if len(c) < 2: return None
    same = idx[1:] == idx[:-1]
    a, b = c[:-1][same], c[1:][same]
    li = idx[:-1][same]; k = cls[li]
    ln = np.maximum(np.abs(b[:, 0] - a[:, 0]), np.abs(b[:, 1] - a[:, 1]))
    ok = ln < 5                                       # antimeridian jumps
    a, b, k, ln, li = a[ok], b[ok], k[ok], ln[ok], li[ok]
    n = np.maximum(1, np.ceil(ln * G * 1.6)).astype(np.int64)
    rep = np.repeat(np.arange(len(n)), n)
    first = np.cumsum(n) - n
    j = np.arange(n.sum()) - first[rep]
    def cell(p):
        x = np.clip(((p[:, 0] + 180) * G).astype(np.int64), 0, NX - 1)
        return ((p[:, 1] + 90) * G).astype(np.int64) * NX + x
    d = (b - a)[rep]; f0 = (j / n[rep])[:, None]; f1 = ((j + 1) / n[rep])[:, None]
    p0, p1 = a[rep] + d * f0, a[rep] + d * f1
    c0, c1 = cell(p0), cell(p1)
    nodes = np.concatenate([c0, c1]); pts = np.concatenate([p0, p1])
    un, inv = np.unique(nodes, return_inverse=True)
    sx = np.bincount(inv, pts[:, 0]); sy = np.bincount(inv, pts[:, 1]); ct = np.bincount(inv)
    # arc length between the middles of consecutive cell visits; telescopes to the full line length
    ds = np.hypot((p1[:, 0] - p0[:, 0]) * np.cos(np.radians((p0[:, 1] + p1[:, 1]) / 2)), p1[:, 1] - p0[:, 1]) * 111.195
    S = np.cumsum(ds); L = li[rep]; m = c0 != c1; tr = np.flatnonzero(m)
    if not len(tr): return None
    T = S[tr] - ds[tr] / 2; Lt = L[tr]
    first_i = np.flatnonzero(np.r_[True, L[1:] != L[:-1]]); last_i = np.r_[first_i[1:] - 1, len(L) - 1]
    w = np.searchsorted(L[first_i], Lt); s0 = S[first_i[w]] - ds[first_i[w]]; s1 = S[last_i[w]]
    prev = np.r_[False, Lt[1:] == Lt[:-1]]; nxt = np.r_[Lt[1:] == Lt[:-1], False]
    a0 = np.where(prev, (np.r_[0, T[:-1]] + T) / 2, s0); a1 = np.where(nxt, (T + np.r_[T[1:], 0]) / 2, s1); le = a1 - a0
    lo, hi, kk = np.minimum(c0, c1)[m], np.maximum(c0, c1)[m], k[rep][m]
    o = np.lexsort((kk, hi, lo)); lo, hi, kk, le = lo[o], hi[o], kk[o], le[o]
    keep = np.ones(len(lo), bool); keep[1:] = (lo[1:] != lo[:-1]) | (hi[1:] != hi[:-1])
    g = np.cumsum(keep) - 1
    return lo[keep], hi[keep], kk[keep].astype(np.uint8), un, sx, sy, ct, np.bincount(g, le).astype(np.float32), np.bincount(g).astype(np.uint16)

def work(path):
    out = os.path.join(OUT, os.path.basename(path)[:10] + '.npz')
    if os.path.exists(out): return out, 0
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2')
    t = time.time()
    for attempt in range(4):
        try:
            f = pq.ParquetFile(s3.open_input_file(path), pre_buffer=True)
            acc = {'road': [[], []], 'rail': [[], []], 'ferry': [[], []]}
            for g in range(0, f.metadata.num_row_groups, 8):
                tb = f.read_row_groups(list(range(g, min(g + 8, f.metadata.num_row_groups))), columns=['subtype', 'class', 'geometry'])
                st = tb['subtype'].combine_chunks(); cl = pc.fill_null(tb['class'].combine_chunks(), 'none')
                for kind, mp in (('road', ROAD), ('rail', RAIL), ('ferry', None)):
                    if mp is None: m = pc.equal(st, 'water')
                    else: m = pc.and_(pc.equal(st, kind), pc.is_in(cl, value_set=__import__('pyarrow').array(list(mp))))
                    if not pc.any(m).as_py(): continue
                    ge = tb['geometry'].combine_chunks().filter(m).to_numpy(zero_copy_only=False)
                    c = np.zeros(len(ge), np.uint8) if mp is None else np.array([mp[x] for x in cl.filter(m).to_pylist()], np.uint8)
                    acc[kind][0].append(shapely.from_wkb(ge)); acc[kind][1].append(c)
            res = {}
            for kind, (gs, cs) in acc.items():
                if not gs: continue
                r = lattice(np.concatenate(gs), np.concatenate(cs), CELLS[kind])
                if r is None: continue
                for nm, v in zip(('lo', 'hi', 'k', 'id', 'sx', 'sy', 'ct', 'le', 'ln'), r): res[f'{kind}_{nm}'] = v
            np.savez(out + '.tmp.npz', **res); os.rename(out + '.tmp.npz', out)
            return out, time.time() - t
        except Exception as e:
            err = e; time.sleep(3 * (attempt + 1))
    return f'FAILED {path}: {err!r}', 0

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2')
    files = sorted(f.path for f in s3.get_file_info(fs.FileSelector(BASE)))
    with Pool(int(os.environ.get('JOBS', 5))) as p:
        for i, r in enumerate(p.imap_unordered(work, files)): print(i + 1, len(files), *r, flush=True)
