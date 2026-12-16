#!/usr/bin/env bun
import { $ } from 'bun'
import { copyFile, mkdir, rm, writeFile } from 'fs/promises'
import path from 'path'

const dir = path.resolve(import.meta.dir, '..')
process.chdir(dir)

const targetArg = process.argv.find((arg) => arg.startsWith('--target='))?.slice('--target='.length)
const target = targetArg ?? 'bun-windows-x64'
const outdir = path.join(dir, 'dist-windows')
const stageDir = path.join(outdir, 'stage')

console.log(`Packaging OCM for ${target}`)

await rm(outdir, { recursive: true, force: true })
await mkdir(stageDir, { recursive: true })

console.log('Building backend...')
await $`bun build backend/src/index.ts --compile --target=${target} --outfile=${path.join(stageDir, 'ocm.exe')}`

console.log('Building frontend...')
await $`pnpm build:frontend`

console.log('Staging frontend...')
await $`cp -r frontend/dist ${path.join(stageDir, 'web')}`

console.log('Writing default .env...')
await writeFile(
  path.join(stageDir, '.env'),
  [
    `PORT=5003`,
    `HOST=0.0.0.0`,
    `OPENCODE_PORT=5551`,
    `AUTH_SECURE_COOKIES=false`,
    '',
  ].join('\n'),
)

console.log('Downloading OpenCode server for Windows...')
const openCodeVersion = '2.4.4'
const openCodeUrl = `https://opencode.ai/files/bin/${openCodeVersion}/opencode-windows-x64.zip`
const zipPath = path.join(stageDir, 'opencode.zip')
const response = await fetch(openCodeUrl)
if (!response.ok) {
  console.warn(`Warning: could not download OpenCode (${response.status}); skipping opencode.exe`)
} else {
  await Bun.write(zipPath, await response.arrayBuffer())
  await $`unzip -o ${zipPath} -d ${stageDir}`
  await rm(zipPath, { force: true })
  console.log('OpenCode server staged')
}

console.log(`\nPackage ready in ${stageDir}`)
console.log('Contents:')
for (const file of await Array.fromAsync(new Bun.Glob('*').scan({ cwd: stageDir }))) {
  console.log(`  ${file}`)
}