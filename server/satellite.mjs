// One close-up tile per request, for hosts that run functions instead of a long-lived server (Vercel, Amplify).
// There is no disk to keep tiles on, so the headers ask the host's edge cache and the browser to hold them.
export const BASE_ZOOM = 6, MAX_ZOOM = 13; // up to BASE_ZOOM tiles are always files: building one would read thousands of source images

/** z, x, y from a path like /tiles/sat/9/365/213.webp. Null unless it is the one canonical spelling of a real tile, so nobody can dodge the cache. */
export function parse(url) {
  const m = /^\/tiles\/sat\/(\d{1,2})\/(0|[1-9]\d{0,4})\/(0|[1-9]\d{0,4})\.webp$/.exec(url); if (!m) return null;
  const [z, x, y] = m.slice(1).map(Number), n = 2 ** z;
  return String(z) === m[1] && z > BASE_ZOOM && z <= MAX_ZOOM && x < n && y < n ? [z, x, y] : null;
}

const inflight = new Map(), YEAR = 31536000;
const none = (status, text) => ({ status, headers: { 'content-type': 'text/plain', 'cache-control': status === 404 ? 'public, max-age=3600' : 'no-store' }, body: text });

export async function satellite(path) {
  const t = parse(path); if (!t) return none(404, 'no such tile');
  try {
    if (!inflight.has(path)) inflight.set(path, build(...t).finally(() => inflight.delete(path)));
    return { status: 200, headers: { 'content-type': 'image/webp', 'cache-control': `public, max-age=2592000, s-maxage=${YEAR}, immutable` }, body: await inflight.get(path) };
  } catch (e) { console.error(path, e.message); return none(502, 'imagery source unavailable'); }
}
async function build(z, x, y) {
  const { renderTile } = await import('./imagery.mjs');
  return (await renderTile(z, x, y)).webp({ quality: 86, effort: 3, smartSubsample: true }).toBuffer();
}
