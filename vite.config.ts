import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// Hosted (npm run build:web): dist/ is the complete static site. Local: the server reads public/ itself, and render.html is there for scripts/render.mjs.
export default defineConfig(({ mode }) => {
  // The hosted app takes elevation straight from the public bucket instead of through the local server.
  if (mode === 'hosted') process.env.VITE_DEM_TILES ??= 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
  return {
  plugins: [react()], worker: { format: 'es' },
  build: { target: 'es2022', copyPublicDir: mode === 'hosted', chunkSizeWarningLimit: 2000, rolldownOptions: { input: mode === 'hosted' ? ['index.html'] : ['index.html', 'render.html'] } },
  optimizeDeps: { exclude: ['maplibre-gl'] },
  server: { watch: { ignored: ['**/public/**', '**/.cache/**', '**/tools/**'] } },
};
});
