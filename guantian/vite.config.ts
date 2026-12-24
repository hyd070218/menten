import { defineConfig } from 'vite';
// base 用相对路径：同一份 dist 可直接用于 Vercel 根域名、GitHub Pages 子路径与本地离线服务器
export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1500, rollupOptions: { output: { manualChunks: (id: string) => id.includes('node_modules/three') ? 'three' : id.includes('astronomy-engine') ? 'astronomy' : undefined } } },
  server: { host: true }, preview: { host: true },
});
