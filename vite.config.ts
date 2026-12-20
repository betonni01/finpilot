import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { copyFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

/** Copie le moteur ONNX (WebAssembly) dans public/ort pour la reconnaissance vocale privée, sans CDN externe. */
function copyOrt() {
  return {
    name: 'finpilot-copy-ort',
    buildStart() {
      const src = 'node_modules/onnxruntime-web/dist/';
      if (!existsSync(src)) return;
      mkdirSync('public/ort', { recursive: true });
      for (const f of ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
        if (!existsSync('public/ort/' + f)) copyFileSync(src + f, 'public/ort/' + f);
      }
    },
  };
}
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

/** Les portails publiés (administration, service client) ne sont pas des pages de la PWA : leur HTML devient la racine de leur propre site. */
function teamSite(dir: string, page: string) {
  return {
    name: `finpilot-${page}-site`,
    closeBundle() {
      mkdirSync(dir, { recursive: true });
      for (const f of ['icon.svg', 'icon-192.png', 'icon-512.png', ...(page === 'support' ? ['miniyi-64.png', 'miniyi-192.png', 'miniyi-512.png'] : [])]) {
        if (existsSync('public/' + f)) copyFileSync('public/' + f, `${dir}/${f}`);
      }
      if (existsSync(`${dir}/${page}.html`)) {
        copyFileSync(`${dir}/${page}.html`, `${dir}/index.html`);
        unlinkSync(`${dir}/${page}.html`);
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  const admin = mode === 'admin';
  const support = mode === 'support';
  return {
    base: './',
    publicDir: admin || support ? false : 'public',
    resolve: single ? { alias: { 'virtual:pwa-register': '/src/stubs/pwa-register.ts', '@huggingface/transformers': '/src/stubs/transformers.ts' } } : undefined,
    worker: { format: 'es' },
    define: { __SINGLE__: JSON.stringify(single) },
    plugins: [
      react(),
      tailwindcss(),
      ...(single
        ? [viteSingleFile()]
        : admin || support
          ? [admin ? teamSite('dist-admin', 'admin') : teamSite('dist-support', 'support')]
          : [
            copyOrt(),
            VitePWA({
              registerType: 'prompt',
              includeAssets: ['icon.svg'],
              manifest: {
                name: 'FINPILOT',
                short_name: 'FINPILOT',
                description: 'Revenus, dépenses, tontines et objectifs.',
                lang: 'fr',
                theme_color: '#047857',
                background_color: '#0f172a',
                display: 'standalone',
                start_url: './',
                scope: './',
                icons: [
                  { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
                  { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
                  { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
                ],
              },
              workbox: { skipWaiting: true, clientsClaim: true, globPatterns: ['**/*.{js,css,html,svg,png,woff2}'], globIgnores: ['ort/**', 'models/**'], maximumFileSizeToCacheInBytes: 6_000_000, importScripts: ['push-sw.js', 'privacy-nav.js'], navigateFallbackDenylist: [/^\/api\//, /\/confidentialite\.html$/, /\/presentation\.html$/, /admin/, /support\.html/], runtimeCaching: [{ urlPattern: ({ url }: { url: URL }) => /\/ort\//.test(url.pathname), handler: 'CacheFirst', options: { cacheName: 'finpilot-ort', expiration: { maxEntries: 8 } } }] },
            }),
          ]),
    ],
    build: {
      outDir: single ? 'dist-single' : admin ? 'dist-admin' : support ? 'dist-support' : 'dist',
      emptyOutDir: true,
      chunkSizeWarningLimit: 3000,
      rollupOptions: admin ? { input: { admin: resolve('admin.html') } } : support ? { input: { support: resolve('support.html'), contact: resolve('contact.html') } } : undefined,
    },
    server: { headers: isolation, proxy: { '/api': process.env.FINPILOT_API ?? 'http://localhost:8000' } },
    preview: { headers: isolation, proxy: { '/api': process.env.FINPILOT_API ?? 'http://localhost:8000' } },
    test: { environment: 'node' },
  };
});
