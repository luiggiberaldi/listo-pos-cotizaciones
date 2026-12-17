import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'child_process'
import { readFileSync } from 'fs'

// Usar git commit hash como buster — el cache solo se invalida en deploys reales,
// no en cada reinicio del dev server (evita borrar datos offline innecesariamente)
let gitHash = 'dev'
try { gitHash = execSync('git rev-parse --short HEAD').toString().trim() } catch (error) { void error }
let pkgVersion = '1.0.5'
try { pkgVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || pkgVersion } catch (error) { void error }

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(gitHash),
    __PKG_VERSION__: JSON.stringify(pkgVersion),
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        // Worker local del proyecto principal; staging usa el puerto 8789.
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
        secure: false,
      }
    }
  },
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      registerType: 'autoUpdate',
      injectRegister: false,

      includeAssets: [
        'favicon.png',
        'logo.png',
        'logo-dark.png',
        'pwa-icon.png',
      ],

      injectManifest: {
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        globIgnores: [
          '**/node_modules/**/*',
          '**/pdf-*.js',
          '**/jspdf*.js',
          '**/html2canvas*.js',
          '**/purify*.js',
          '**/pdf.*.js',
          '**/pdf-*.css',
          '**/pdf.*.css'
        ],
      },

      manifest: {
        name: 'Construacero Carabobo',
        short_name: 'Construacero',
        description: 'Sistema de cotizaciones y despachos',
        start_url: '/',
        display: 'standalone',
        background_color: '#f8fafc',
        theme_color: '#0ea5e9',
        orientation: 'portrait-primary',
        icons: [
          { src: 'pwa-icon.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: 'pwa-icon.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },

      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],
  test: {
    include: ['src/utils/__tests__/**/*.test.js'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          icons: ['lucide-react'],
          cloud: ['@supabase/supabase-js'],
          query: ['@tanstack/react-query'],
        }
      }
    }
  },
})
