import { Router } from './router';
const load = async (path: string) => {
  const r = await fetch('/' + path); if (!r.ok) return null; const b = new Uint8Array(await r.arrayBuffer());
  if (b[0] !== 0x1f || b[1] !== 0x8b) return b;
  return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
};
const router = new Router(load);
onmessage = async ({ data: { id, from, to, mode } }) => { try { postMessage({ id, ...(await router.route(from, to, mode)) }); } catch (e) { postMessage({ id, line: [from, to], precise: false, error: String(e) }); } };
