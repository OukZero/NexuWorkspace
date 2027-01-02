import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Dos páginas de renderer: la ventana principal (index) y la flotante (mini).
export default defineConfig({
  main: {
    // el worker de análisis es un segundo punto de entrada: se carga con worker_threads, no con import
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'analysis-worker': resolve(__dirname, 'src/main/features/personal/projects/analysis/worker-entry.ts'),
          'portability-worker': resolve(__dirname, 'src/main/features/personal/portability/worker-entry.ts')
        }
      }
    }
  },
  preload: {
    // dos preloads: el de la app y el de WhatsApp Web (sin acceso a la API de la app)
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          wsp: resolve(__dirname, 'src/preload/wsp.ts')
        }
      }
    }
  },
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          mini: resolve(__dirname, 'src/renderer/mini.html')
        }
      }
    }
  }
})
