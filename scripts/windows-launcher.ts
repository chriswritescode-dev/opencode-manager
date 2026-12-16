#!/usr/bin/env bun
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const dir = path.dirname(fileURLToPath(import.meta.url))
const port = process.env.PORT ?? '5003'
const openCodePort = process.env.OPENCODE_PORT ?? '5551'

function openBrowser(url: string): void {
  const platform = process.platform
  if (platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
  } else if (platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  }
}

async function waitForHealth(url: string, timeoutMs = 30000): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url)
      if (response.ok) return true
    } catch {
      void 0
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return false
}

async function main(): Promise<void> {
  const opencodeExe = path.join(dir, 'opencode.exe')
  const hasOpenCode = existsSync(opencodeExe) || process.env.OPENCODE_BIN !== undefined

  if (hasOpenCode && existsSync(opencodeExe)) {
    const server = spawn(opencodeExe, ['serve', '--port', openCodePort], {
      cwd: dir,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, OPENCODE_PORT: openCodePort },
    })
    server.unref()
    console.log(`OpenCode server started on port ${openCodePort}`)
  }

  const backend = spawn(path.join(dir, 'ocm.exe'), [], {
    cwd: dir,
    detached: true,
    stdio: 'inherit',
    env: { ...process.env, PORT: port },
  })
  backend.unref()
  console.log(`OCM backend starting on port ${port}`)

  const ready = await waitForHealth(`http://localhost:${port}/api/health`)
  if (ready) {
    console.log(`OCM is ready, opening http://localhost:${port}`)
    openBrowser(`http://localhost:${port}`)
  } else {
    console.log(`OCM backend started; open http://localhost:${port} manually`)
  }
}

main().catch((error) => {
  console.error('Launcher failed:', error)
  process.exit(1)
})