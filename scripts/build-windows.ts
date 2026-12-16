#!/usr/bin/env bun
import { $ } from 'bun'
import { mkdir, rm, writeFile, copyFile, stat } from 'fs/promises'
import path from 'path'
import { existsSync } from 'fs'
import crypto from 'crypto'

interface BuildOptions {
  target: string
  version: string
  outdir: string
  artifactsDir: string
  openCodeVersion: string
  skipOpenCode: boolean
  zip: boolean
}

async function parseArgs(): Promise<BuildOptions> {
  const args = process.argv.slice(2)
  const get = (name: string, fallback: string): string => {
    const arg = args.find((a) => a.startsWith(`--${name}=`))
    return arg ? arg.slice(`--${name}=`.length) : fallback
  }
  const has = (name: string): boolean => args.includes(`--${name}`)

  const packageJson = JSON.parse(await Bun.file('package.json').text()) satisfies { version: string }

  return {
    target: get('target', 'bun-windows-x64'),
    version: get('version', process.env.OCM_VERSION ?? packageJson.version),
    outdir: get('outdir', 'dist-windows'),
    artifactsDir: get('artifacts', 'artifacts'),
    openCodeVersion: get('opencode-version', '2.4.4'),
    skipOpenCode: has('skip-opencode'),
    zip: has('zip'),
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

async function main(): Promise<void> {
  const options = await parseArgs()
  const dir = path.resolve(import.meta.dir, '..')
  process.chdir(dir)

  const stageDir = path.join(options.outdir, 'stage')
  const exeName = options.target.includes('windows') ? 'ocm.exe' : 'ocm'

  console.log(`\n=== Building OCM ${options.version} for ${options.target} ===\n`)

  await rm(options.outdir, { recursive: true, force: true })
  await mkdir(stageDir, { recursive: true })

  console.log('[1/6] Building backend...')
  await $`bun build backend/src/index.ts --compile --target=${options.target} --outfile=${path.join(stageDir, exeName)}`

  console.log('[2/6] Building frontend...')
  await $`pnpm build:frontend`

  console.log('[3/6] Staging frontend...')
  await mkdir(path.join(stageDir, 'frontend'), { recursive: true })
  await $`cp -r frontend/dist ${path.join(stageDir, 'frontend', 'dist')}`

  console.log('[4/6] Writing configuration...')
  await writeFile(
    path.join(stageDir, '.env'),
    [
      `PORT=5003`,
      `HOST=0.0.0.0`,
      `NODE_ENV=production`,
      `OPENCODE_PORT=5551`,
      `AUTH_SECURE_COOKIES=false`,
      `AUTH_SECRET=${crypto.randomUUID()}${crypto.randomUUID()}`,
      ``,
    ].join('\n'),
  )

  await writeFile(
    path.join(stageDir, 'README.txt'),
    [
      `OCM ${options.version} — Windows Portable`,
      ``,
      `Contents:`,
      `  ${exeName}       Backend + API server (port 5003)`,
      `  opencode.exe     OpenCode server (port 5551)`,
      `  launcher.ts      Launch script (opens browser)`,
      `  frontend/dist/   Frontend (static)`,
      `  .env             Configuration`,
      ``,
      `Run:`,
      `  With Bun:    bun launcher.ts`,
      `  Directly:    ${exeName}  (then open http://localhost:5003)`,
      ``,
      `All data is stored in workspace/ next to the executable.`,
      `Portable: copy the whole folder to move to another machine.`,
      ``,
    ].join('\n'),
  )

  if (!options.skipOpenCode) {
    console.log('[5/6] Downloading OpenCode server...')
    const url = `https://opencode.ai/files/bin/${options.openCodeVersion}/opencode-windows-x64.zip`
    const zipPath = path.join(stageDir, 'opencode.zip')
    const response = await fetch(url)
    if (!response.ok) {
      console.warn(`  Warning: could not download OpenCode (${response.status}); skipping`)
    } else {
      await Bun.write(zipPath, await response.arrayBuffer())
      await $`unzip -o ${zipPath} -d ${stageDir}`
      await rm(zipPath, { force: true })
      console.log(`  OpenCode ${options.openCodeVersion} staged`)
    }
  } else {
    console.log('[5/6] Skipping OpenCode server (--skip-opencode)')
  }

  console.log('[6/6] Staging launcher...')
  await copyFile(path.join(dir, 'scripts', 'windows-launcher.ts'), path.join(stageDir, 'launcher.ts'))

  if (options.zip) {
    console.log('\nCreating zip archive...')
    const artifactsDir = path.join(dir, options.artifactsDir)
    await mkdir(artifactsDir, { recursive: true })
    const zipName = `OCM-${options.version}-${options.target.replace('bun-', '')}.zip`
    await $`cd ${stageDir} && zip -r ${path.join(artifactsDir, zipName)} .`
    console.log(`  Archive: ${path.join(artifactsDir, zipName)}`)
  }

  console.log(`\n=== Build complete ===`)
  console.log(`Output: ${stageDir}`)
  console.log('Contents:')
  for await (const file of new Bun.Glob('*').scan({ cwd: stageDir })) {
    const filePath = path.join(stageDir, file)
    const stats = await stat(filePath)
    const size = stats.isDirectory() ? 'dir' : `${(stats.size / 1024 / 1024).toFixed(1)}M`
    console.log(`  ${file.padEnd(20)} ${size}`)
  }
}

main().catch((error) => {
  console.error('Build failed:', error)
  process.exit(1)
})