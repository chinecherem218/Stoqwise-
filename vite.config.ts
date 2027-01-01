import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import type { Plugin } from 'vite';

const APP_BUILD_VERSION = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);

function appVersionPlugin(): Plugin {
  const payload = JSON.stringify({
    version: APP_BUILD_VERSION,
    builtAt: new Date().toISOString(),
  });
  return {
    name: 'stoqwise-app-version',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url && req.url.split('?')[0] === '/version.json') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.end(payload);
          return;
        }
        next();
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: payload,
      });
    },
  };
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n * 255)));
}

function linearToSrgb(c: number): number {
  if (c <= 0.0031308) return 12.92 * c;
  return 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

function oklabToCssColor(L: number, a: number, b: number, alpha?: number): string {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const r = clampByte(linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s));
  const g = clampByte(linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s));
  const bl = clampByte(linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s));

  if (alpha !== undefined && Number.isFinite(alpha) && alpha < 1) {
    const cleanAlpha = Math.max(0, Math.min(1, alpha)).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
    return `rgba(${r},${g},${bl},${cleanAlpha})`;
  }
  return `rgb(${r},${g},${bl})`;
}

function parsePercentOrNumber(raw: string): number {
  const s = raw.trim();
  if (s.endsWith('%')) return parseFloat(s) / 100;
  return parseFloat(s);
}

function convertOklchAndOklab(css: string): string {
  const withOklch = css.replace(
    /oklch\(\s*([^\s/)]+)\s+([^\s/)]+)\s+([^\s/)]+)(?:\s*\/\s*([^)]+))?\s*\)/gi,
    (_m, rawL: string, rawC: string, rawH: string, rawA?: string) => {
      const L = parsePercentOrNumber(rawL);
      const C = parsePercentOrNumber(rawC);
      const hTrim = rawH.trim().toLowerCase();
      let deg = parseFloat(hTrim);
      if (hTrim.endsWith('rad')) deg = (deg * 180) / Math.PI;
      else if (hTrim.endsWith('turn')) deg *= 360;
      else if (hTrim.endsWith('grad')) deg *= 0.9;
      if (!Number.isFinite(L) || !Number.isFinite(C) || !Number.isFinite(deg)) return _m;
      const rad = (deg * Math.PI) / 180;
      const alpha = rawA ? parsePercentOrNumber(rawA) : undefined;
      return oklabToCssColor(L, C * Math.cos(rad), C * Math.sin(rad), alpha);
    }
  );

  return withOklch.replace(
    /oklab\(\s*([^\s/)]+)\s+([^\s/)]+)\s+([^\s/)]+)(?:\s*\/\s*([^)]+))?\s*\)/gi,
    (_m, rawL: string, rawA: string, rawB: string, rawAlpha?: string) => {
      const L = parsePercentOrNumber(rawL);
      const a = parsePercentOrNumber(rawA);
      const b = parsePercentOrNumber(rawB);
      if (!Number.isFinite(L) || !Number.isFinite(a) || !Number.isFinite(b)) return _m;
      const alpha = rawAlpha ? parsePercentOrNumber(rawAlpha) : undefined;
      return oklabToCssColor(L, a, b, alpha);
    }
  );
}

function unwrapCssLayers(css: string): string {
  let out = '';
  let i = 0;
  const len = css.length;
  while (i < len) {
    if (css.startsWith('@layer', i) && (i === 0 || !/[a-zA-Z0-9_-]/.test(css[i - 1]))) {
      let j = i + 6;
      while (j < len && css[j] !== '{' && css[j] !== ';') j++;
      if (css[j] === ';') {
        // Drop bare "@layer components;" declaration statement
        i = j + 1;
        continue;
      }
      if (css[j] === '{') {
        let depth = 1;
        let k = j + 1;
        while (k < len && depth > 0) {
          const ch = css[k];
          if (ch === '"' || ch === "'") {
            const quote = ch;
            k++;
            while (k < len && css[k] !== quote) {
              if (css[k] === '\\') k++;
              k++;
            }
          } else if (ch === '/' && css[k + 1] === '*') {
            const endComment = css.indexOf('*/', k + 2);
            k = endComment === -1 ? len : endComment + 1;
          } else if (ch === '{') {
            depth++;
          } else if (ch === '}') {
            depth--;
          }
          k++;
        }
        // Recursively unwrap in case any nested @layer appears
        out += unwrapCssLayers(css.slice(j + 1, k - 1));
        i = k;
        continue;
      }
    }
    out += css[i];
    i++;
  }
  return out;
}

function addLegacyFallbacks(css: string): string {
  return css
    .replace(/([a-z-]+)\s*:\s*(\d+(?:\.\d+)?)dvh/gi, '$1:$2vh;$1:$2dvh')
    .replace(/(?<![a-zA-Z0-9_-])inset\s*:\s*0(?=\s*[;}])/gi, 'top:0;right:0;bottom:0;left:0');
}

function legacyCssCompatPlugin(): Plugin {
  return {
    name: 'stoqwise-legacy-css-compat',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === 'asset' && file.fileName.endsWith('.css') && typeof file.source === 'string') {
          let css = file.source;
          css = unwrapCssLayers(css);
          css = convertOklchAndOklab(css);
          css = addLegacyFallbacks(css);
          file.source = css;
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    // Serve compiled assets from the root of custom domain stoqwise.com.ng so nested SPA routes resolve cleanly.
    base: '/',
    define: {
      __APP_VERSION__: JSON.stringify(APP_BUILD_VERSION),
    },
    build: {
      target: ['es2018', 'chrome64', 'safari12', 'firefox67', 'edge79'],
      cssTarget: ['chrome64', 'safari12', 'firefox67', 'edge79'],
    },
    plugins: [
      react(),
      tailwindcss(),
      appVersionPlugin(),
      legacyCssCompatPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'favicon-32x32.png', 'apple-touch-icon.png'],
        manifest: {
          id: '/',
          name: 'STOQWISE',
          short_name: 'STOQWISE',
          description:
            'STOQWISE smart parcel management, waybill, and digital storekeeping software.',
          theme_color: '#0D9488',
          background_color: '#101C36',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/downloads\//,
            /^\/\.well-known\//,
            /^\/version\.json$/,
            /^\/robots\.txt$/,
            /^\/sitemap\.xml$/,
            /^\/llms\.txt$/,
            /\.apk$/i,
          ],
          runtimeCaching: [
            {
              urlPattern: /^\/version\.json(\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^\/api\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^\/downloads\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\.apk(\?.*)?$/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/(identitytoolkit|securetoken)\.googleapis\.com\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
