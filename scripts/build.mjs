import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { images } from './images.mjs'

const args = process.argv.slice(2)
if (args.length && (args.length !== 1 || args[0] !== '--market')) {
  throw Error('Usage: node scripts/build.mjs [--market]')
}

const common = {
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  bundle: true,
  format: 'esm',
  legalComments: 'eof',
}
const [{ manifest, catalog }, bridge] = await Promise.all([
  images({ market: args[0] === '--market' }),
  build({ ...common, entryPoints: ['src/opencode-worker.js'], write: false, platform: 'node', target: 'node24' }),
])
await Promise.all([
  build({ ...common, entryPoints: ['src/index.js'], outfile: 'dist/index.js', platform: 'node', target: 'node24',
    loader: { '.py': 'text' }, define: { PAA_IMAGES: JSON.stringify(manifest), PAA_PUBLIC_CATALOG: JSON.stringify(catalog),
      PAA_REVIEW_BRIDGE: JSON.stringify(bridge.outputFiles[0].text) } }),
  build({ ...common, entryPoints: ['src/client.js'], outfile: 'client/index.js', platform: 'browser',
    target: 'es2022', external: ['react'], loader: { '.css': 'text', '.html': 'text' } }),
])
