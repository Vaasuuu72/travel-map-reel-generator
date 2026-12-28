// Vercel function. vercel.json sends /tiles/sat/{z}/{x}/{y}.webp here when no static file has that name.
import { satellite } from '../server/satellite.mjs';

export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams, keys = [...new Set(q.keys())];
  const { status, headers, body } = await satellite(keys.length === 3 ? `/tiles/sat/${q.get('z')}/${q.get('x')}/${q.get('y')}.webp` : ''); // any extra parameter would be a way round the cache
  res.writeHead(status, headers); res.end(req.method === 'HEAD' ? undefined : body);
}
