// Lays the finished build out the way AWS Amplify Hosting expects: static files, one compute bundle, a manifest.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const OUT = '.amplify-hosting', FN = `${OUT}/compute/default`, { dependencies: d } = JSON.parse(await readFile('package.json', 'utf8'));
await rm(OUT, { recursive: true, force: true }); await mkdir(`${FN}/public/graph`, { recursive: true });
await cp('dist', `${OUT}/static`, { recursive: true });
await cp('hosting/amplify-server.mjs', `${FN}/index.mjs`);
await mkdir(`${FN}/server`); for (const f of ['satellite', 'imagery', 'cog']) await cp(`server/${f}.mjs`, `${FN}/server/${f}.mjs`);
await cp('public/graph/land.bin', `${FN}/public/graph/land.bin`);
await cp('package-lock.json', `${FN}/package-lock.json`); // same versions as the app
await writeFile(`${FN}/package.json`, JSON.stringify({ private: true, type: 'module', dependencies: { sharp: d.sharp, undici: d.undici } }));
execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: FN, stdio: 'inherit' });

const files = (cacheControl) => ({ kind: 'Static', cacheControl }), DAY = 'public, max-age=86400';
await writeFile(`${OUT}/deploy-manifest.json`, JSON.stringify({
  version: 1, framework: { name: 'great-circle', version: '1.0.0' },
  computeResources: [{ name: 'default', runtime: 'nodejs22.x', entrypoint: 'index.mjs' }],
  routes: [
    { path: '/assets/*', target: files('public, max-age=31536000, immutable') },
    { path: '/tiles/sat/*', target: files(DAY), fallback: { kind: 'Compute', src: 'default' } },
    { path: '/graph/*', target: files(DAY) },
    { path: '/*', target: files('public, max-age=0, must-revalidate'), fallback: { kind: 'Compute', src: 'default' } },
  ],
}, null, 2));
