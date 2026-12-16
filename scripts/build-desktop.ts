#!/usr/bin/env bun
import { $ } from 'bun'
import { mkdir, rm, writeFile, stat, readdir, copyFile } from 'fs/promises'
import path from 'path'
import crypto from 'crypto'

interface DesktopBuildOptions {
  version: string
  outdir: string
  artifactsDir: string
  openCodeVersion: string
  skipOpenCode: boolean
  target: 'windows' | 'linux' | 'darwin'
}

const OPENCODE_ASSETS: Record<DesktopBuildOptions['target'], { archive: string; binary: string }> = {
  windows: { archive: 'opencode-windows-x64.zip', binary: 'opencode.exe' },
  linux: { archive: 'opencode-linux-x64.tar.gz', binary: 'opencode' },
  darwin: { archive: 'opencode-darwin-x64.zip', binary: 'opencode' },
}

const SIDECAR_TARGETS: Record<DesktopBuildOptions['target'], { bun: string; triple: string; tauriTarget: string }> = {
  windows: { bun: 'bun-windows-x64', triple: 'ocm-x86_64-pc-windows-gnu.exe', tauriTarget: 'x86_64-pc-windows-gnu' },
  linux: { bun: 'bun-linux-x64', triple: 'ocm-x86_64-unknown-linux-gnu', tauriTarget: 'x86_64-unknown-linux-gnu' },
  darwin: { bun: 'bun-darwin-x64', triple: 'ocm-x86_64-apple-darwin', tauriTarget: 'x86_64-apple-darwin' },
}

function parseTarget(value: string): DesktopBuildOptions['target'] {
  if (value === 'windows' || value === 'linux' || value === 'darwin') return value
  throw new Error(`Unsupported target: ${value} (expected windows, linux, or darwin)`)
}

async function parseArgs(): Promise<DesktopBuildOptions> {
  const args = process.argv.slice(2)
  const get = (name: string, fallback: string): string => {
    const arg = args.find((a) => a.startsWith(`--${name}=`))
    return arg ? arg.slice(`--${name}=`.length) : fallback
  }
  const has = (name: string): boolean => args.includes(`--${name}`)

  const packageJson = JSON.parse(await Bun.file('package.json').text()) satisfies { version: string }
  const platform = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux'

  return {
    version: get('version', process.env.OCM_VERSION ?? packageJson.version),
    outdir: get('outdir', 'dist-desktop'),
    artifactsDir: get('artifacts', 'artifacts'),
    openCodeVersion: get('opencode-version', '2.4.4'),
    skipOpenCode: has('skip-opencode'),
    target: parseTarget(get('target', platform)),
  }
}

async function main(): Promise<void> {
  const options = await parseArgs()
  const dir = path.resolve(import.meta.dir, '..')
  process.chdir(dir)

  const stageDir = path.join(options.outdir, 'stage')
  const sidecar = SIDECAR_TARGETS[options.target]
  const opencode = OPENCODE_ASSETS[options.target]

  console.log(`\n=== Building OCM Desktop ${options.version} for ${options.target} ===\n`)

  await rm(options.outdir, { recursive: true, force: true })
  await mkdir(stageDir, { recursive: true })
  await mkdir(path.join('desktop', 'src-tauri', 'binaries'), { recursive: true })

  console.log('[1/6] Building backend sidecar...')
  await $`bun build backend/src/index.ts --compile --target=${sidecar.bun} --outfile=${path.join('desktop', 'src-tauri', 'binaries', sidecar.triple)}`

  console.log('[2/6] Building Tauri application (frontend builds via beforeBuildCommand)...')
  if (options.target === 'windows') {
    await $`pnpm --dir desktop tauri build --target ${sidecar.tauriTarget} --no-bundle`
  } else {
    await $`pnpm --dir desktop tauri build --target ${sidecar.tauriTarget}`
  }

  console.log('[3/6] Staging portable application...')
  const binDir = path.join('desktop', 'src-tauri', 'target', sidecar.tauriTarget, 'release')
  if (options.target === 'windows') {
    await copyFile(path.join(binDir, 'ocm-desktop.exe'), path.join(stageDir, 'ocm-desktop.exe'))
    await copyFile(
      path.join('desktop', 'src-tauri', 'binaries', sidecar.triple),
      path.join(stageDir, sidecar.triple),
    )
  } else {
    const bundleDir = path.join(binDir, 'bundle')
    await $`cp -r ${bundleDir}/* ${stageDir}/`
  }

  console.log('[4/6] Writing configuration...')
  await writeFile(
    path.join(stageDir, '.env'),
    [
      `PORT=5003`,
      `HOST=127.0.0.1`,
      `NODE_ENV=production`,
      `OPENCODE_PORT=5551`,
      `AUTH_SECURE_COOKIES=false`,
      `AUTH_SECRET=${crypto.randomUUID()}${crypto.randomUUID()}`,
      ``,
    ].join('\n'),
  )

  if (!options.skipOpenCode) {
    console.log('[5/6] Downloading OpenCode server...')
    const url = `https://opencode.ai/files/bin/${options.openCodeVersion}/${opencode.archive}`
    const archivePath = path.join(stageDir, 'opencode-download')
    const response = await fetch(url)
    if (!response.ok) {
      console.warn(`  Warning: could not download OpenCode (${response.status}); skipping`)
    } else {
      await Bun.write(archivePath, await response.arrayBuffer())
      if (opencode.archive.endsWith('.tar.gz')) {
        await $`tar -xzf ${archivePath} -C ${stageDir}`
      } else {
        await $`unzip -o ${archivePath} -d ${stageDir}`
      }
      await rm(archivePath, { force: true })
      console.log(`  OpenCode ${options.openCodeVersion} staged`)
    }
  } else {
    console.log('[5/6] Skipping OpenCode server (--skip-opencode)')
  }

  console.log('[6/6] Writing README...')
  await writeFile(
    path.join(stageDir, 'README.txt'),
    [
      `OCM Desktop ${options.version} — ${options.target} (portable)`,
      ``,
      `Portable windowed application. No installation required:`,
      `unzip into any folder and launch the executable.`,
      ``,
      `Contents:`,
      `  ocm-desktop.exe                     Desktop window (WebView2 on Windows)`,
      `  ocm-x86_64-pc-windows-gnu.exe       Backend sidecar (port 5003)`,
      `  opencode.exe                        OpenCode server (port 5551)`,
      `  .env                                Configuration`,
      ``,
      `Run:`,
      `  Launch ocm-desktop.exe — opens a native window with the`,
      `  OCM UI. The backend and OpenCode server start automatically`,
      `  next to the executable.`,
      ``,
      `All data is stored in a workspace/ directory next to the`,
      `application. Copy the whole folder to move to another machine.`,
      ``,
    ].join('\n'),
  )

  const artifactsDir = path.join(dir, options.artifactsDir)
  await mkdir(artifactsDir, { recursive: true })
  console.log('\nCreating artifact archives...')
  const entries = await readdir(stageDir)
  if (options.target === 'windows') {
    const archiveName = `OCM-Desktop-${options.version}-windows-portable.zip`
    await $`cd ${stageDir} && zip -r -q ${path.join(artifactsDir, archiveName)} .`
    console.log(`  Archive: artifacts/${archiveName}`)
  } else {
    for (const entry of entries) {
      const entryPath = path.join(stageDir, entry)
      const entryStats = await stat(entryPath)
      if (!entryStats.isDirectory()) continue
      const archiveName = `OCM-Desktop-${options.version}-${options.target}-${entry}.zip`
      await $`cd ${stageDir} && zip -r -q ${path.join(artifactsDir, archiveName)} ${entry}`
      console.log(`  Archive: artifacts/${archiveName}`)
    }
  }

  console.log(`\n=== Build complete ===`)
  console.log(`Output: ${stageDir}`)
  console.log('Contents:')
  for (const file of entries) {
    const filePath = path.join(stageDir, file)
    const stats = await stat(filePath)
    const size = stats.isDirectory() ? 'dir' : `${(stats.size / 1024 / 1024).toFixed(1)}M`
    console.log(`  ${file.padEnd(30)} ${size}`)
  }
}

main().catch((error) => {
  console.error('Desktop build failed:', error)
  process.exit(1)
})