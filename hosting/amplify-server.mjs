// AWS Amplify Hosting compute: a plain Node server on port 3000 that only ever builds close-up tiles.
import http from 'node:http';
import { satellite } from './server/satellite.mjs';

http.createServer(async (req, res) => {
  const { status, headers, body } = await satellite(req.url); // a query string makes the path unrecognisable, which is intended
  res.writeHead(status, headers); res.end(req.method === 'HEAD' ? undefined : body);
}).listen(process.env.PORT || 3000);
