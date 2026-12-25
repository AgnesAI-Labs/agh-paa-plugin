import { lstatSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyArchive } from '../src/runtime-download.js'
import { runtimeImages } from './images.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const { files } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const runtimes = Object.values(await runtimeImages())
const required = ['dist/index.js', 'client/index.js', 'client/agnes.client.json', 'dist/engine.tar.gz',
  ...runtimes.map(image => `dist/${image.file}`)]
for (const file of required) {
  if (!files.includes(file)) throw Error(`Offline package must include ${file} in package.json files`)
}
for (const file of files) {
  const stat = lstatSync(join(root, file), { throwIfNoEntry: false })
  if (!stat?.isFile() || !stat.size) throw Error(`Missing offline package file ${file}; run node scripts/build.mjs`)
}

// A maintainer may have refreshed the lock and archives without rebuilding the server bundle.
const server = await readFile(join(root, 'dist/index.js'))
for (const image of runtimes) {
  if (!server.includes(image.sha256) || !server.includes(image.executableSha256)) {
    throw Error(`Server bundle does not pin ${image.file}; run node scripts/build.mjs`)
  }
  await verifyArchive(join(root, 'dist', image.file), image)
}
