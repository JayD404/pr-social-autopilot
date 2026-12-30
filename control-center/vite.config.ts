import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

// Serve classic worker scripts verbatim: the core contains its own embedded WASM.
function offlineOcr(): Plugin {
  const assets = new Map([
    ['ocr/worker.min.js', 'tesseract.js/dist/worker.min.js'],
    ['ocr/tesseract-core-lstm.wasm.js', 'tesseract.js-core/tesseract-core-lstm.wasm.js'],
    ['ocr/eng.traineddata.gz', '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'],
  ])
  const read = (path: string) => readFileSync(fileURLToPath(new URL(`./node_modules/${path}`, import.meta.url)))
  return {
    name: 'offline-ocr',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = assets.get(req.url?.slice(1) ?? '')
        if (!path) return next()
        res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        res.end(read(path))
      })
    },
    generateBundle() {
      for (const [fileName, path] of assets) this.emitFile({ type: 'asset', fileName, source: read(path) })
    },
  }
}

export default defineConfig({ plugins: [react(), tailwind(), offlineOcr()] })
