import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Serves the fonts, character maps and image decoders that pdf.js loads while it draws a document, under /pdfjs/.
 * They come from the installed package, so they always match its version.
 */
function pdfjsAssets(): Plugin {
  const root = fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url))
  const files = ['cmaps', 'standard_fonts', 'wasm', 'iccs'].flatMap((dir) => readdirSync(path.join(root, dir)).map((name) => `${dir}/${name}`))
  const typeOf = (file: string) => (file.endsWith('.wasm') ? 'application/wasm' : file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs/', (req, res, next) => {
        const file = (req.url ?? '').split('?')[0].replace(/^\//, '')
        // Only the files listed above: an address never reaches another file.
        if (!files.includes(file) || !existsSync(path.join(root, file))) return next()
        res.setHeader('Content-Type', typeOf(file))
        createReadStream(path.join(root, file)).pipe(res)
      })
    },
    generateBundle() {
      for (const file of files) this.emitFile({ type: 'asset', fileName: `pdfjs/${file}`, source: readFileSync(path.join(root, file)) })
    },
  }
}

export default defineConfig({
  plugins: [react(), pdfjsAssets()],
})
