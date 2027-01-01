import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(), 
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'script',
        manifest: false, // we already have our own custom manifest.json in /public
        workbox: {
          globPatterns: ['**/*.{js,css,html,png,jpg,jpeg,gif,svg,ico,json,webmanifest}'],
          // xlsx (~430 KB) se carga con import() dinámico y SOLO cuando el admin
          // importa un Excel de verdad. Precachearlo obligaría a cada cliente de
          // la tienda a bajarlo sin usarlo nunca. No vuelve el bug del panel en
          // blanco: el que tiene que estar en el precache es el chunk de
          // AdminPanel (al que apunta el index.html), y ése sigue adentro.
          globIgnores: ['**/xlsx-*.js'],
          // El chunk del admin TIENE que entrar al precache junto al index.html:
          // si se excluye, tras cada deploy el index.html cacheado apunta a un hash
          // de AdminPanel que ya no existe en el server, el 404 devuelve HTML y el
          // import falla con 'Failed to load module script' (panel en blanco).
          // Techo por archivo, para que un chunk pesado no entre al precache.
          maximumFileSizeToCacheInBytes: 900 * 1024,
          // Borra las cachés de builds viejos al activarse el SW nuevo.
          cleanupOutdatedCaches: true,
          navigateFallback: '/index.html',
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365 // 365 days
                }
              }
            },
            {
              // Imágenes de productos en Firebase Storage / Google: CacheFirst
              // con límite para que el celular no se llene. Segunda visita = instantáneo.
              urlPattern: /^https:\/\/firebasestorage\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'product-images',
                expiration: {
                  maxEntries: 500,
                  maxAgeSeconds: 60 * 60 * 24 * 30 // 30 días
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              // Imágenes de Google (lh3, etc.) — avatares, fotos subidas por URL de Google
              urlPattern: /^https:\/\/lh[0-9]+\.googleusercontent\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-images',
                expiration: {
                  maxEntries: 200,
                  maxAgeSeconds: 60 * 60 * 24 * 7 // 7 días
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              // Solo assets del MISMO origen (y no /api/*). Se excluye a propósito
              // el stream de Firestore (firestore.googleapis.com, cross-origin):
              // así el Service Worker no corta ni degrada el seguimiento en vivo
              // (onSnapshot) ni cachea estados de pedido viejos.
              urlPattern: ({ url }) => url.origin === self.location.origin && !url.pathname.startsWith('/api/'),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'general-runtime-cache',
                networkTimeoutSeconds: 3
              }
            }
          ]
        }
      })
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            // Firebase en su propio chunk: cachea aparte del código de la app,
            // que cambia mucho más seguido.
            firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore'],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
