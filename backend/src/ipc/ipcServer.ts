import * as http from 'http'
import * as crypto from 'crypto'
import * as path from 'path'
import * as os from 'os'
import * as fs from 'fs/promises'
import { JsonValueSchema, type JsonValue } from '@opencode-manager/shared/utils'
import { logger } from '../utils/logger'

function getIPCHandlePath(id: string): string {
  if (process.platform === 'win32') {
    return `//./pipe/opencode-git-${id}-sock`
  }
  if (process.platform !== 'darwin' && process.env['XDG_RUNTIME_DIR']) {
    return path.join(process.env['XDG_RUNTIME_DIR'], `opencode-git-${id}.sock`)
  }
  return path.join(os.tmpdir(), `opencode-git-${id}.sock`)
}

export interface IPCHandler {
  handle(request: JsonValue): Promise<JsonValue | void>
}

export interface IpcEnvironment {
  [key: string]: string
}

export class IPCServer {
  private handlers = new Map<string, IPCHandler>()

  constructor(
    private server: http.Server,
    public readonly ipcHandlePath: string
  ) {
    server.on('request', (req, res) => this.onRequest(req, res))
  }

  registerHandler(name: string, handler: IPCHandler): void {
    this.handlers.set(`/${name}`, handler)
  }

  getHandler(name: string): IPCHandler | undefined {
    return this.handlers.get(`/${name}`)
  }

  getEnv(): IpcEnvironment {
    return { VSCODE_GIT_IPC_HANDLE: this.ipcHandlePath }
  }

  private onRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    logger.info(`IPC request received: url=${req.url}, method=${req.method}`)
    const handler = this.handlers.get(req.url || '')
    if (!handler) {
      logger.warn(`IPC handler not found for path: ${req.url}, registered paths: ${Array.from(this.handlers.keys()).join(', ')}`)
      res.writeHead(404)
      res.end(JSON.stringify({ error: 'Handler not found' }))
      return
    }

    const chunks: Buffer[] = []
    req.on('data', (d: Buffer) => chunks.push(d))
    req.on('end', async () => {
      try {
        const body = Buffer.concat(chunks).toString('utf8')
        logger.info(`IPC request body: "${body}"`)
        if (!body) {
          logger.warn(`Empty request body for path: ${req.url}`)
          res.writeHead(400)
          res.end(JSON.stringify({ error: 'Empty request body' }))
          return
        }
        const request = JsonValueSchema.parse(JSON.parse(body))
        logger.info(`IPC calling handler for ${req.url} with:`, request)
        const result = await handler.handle(request)
        logger.info(`IPC handler result for ${req.url}:`, result)
        res.writeHead(200)
        res.end(JSON.stringify(result))
      } catch (error) {
        logger.error(`IPC request error for path ${req.url}:`, error)
        res.writeHead(500)
        res.end(JSON.stringify({ error: 'Internal server error' }))
      }
    })
  }

  dispose(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve())
    })
  }
}

export async function createIPCServer(context?: string): Promise<IPCServer> {
  const server = http.createServer()
  const hash = crypto.createHash('sha256')

  if (!context) {
    const buffer = crypto.randomBytes(20)
    hash.update(buffer)
  } else {
    hash.update(context)
  }

  const id = hash.digest('hex').substring(0, 10)

  if (process.platform === 'win32') {
    const port = 47600 + (crypto.randomBytes(2).readUInt16BE(0) % 1000)
    const ipcHandlePath = `http://127.0.0.1:${port}`
    return new Promise((resolve, reject) => {
      server.on('error', reject)
      server.listen(port, '127.0.0.1', () => {
        resolve(new IPCServer(server, ipcHandlePath))
      })
    })
  }

  const ipcHandlePath = getIPCHandlePath(id)

  try {
    await fs.unlink(ipcHandlePath)
  } catch {
  }

  return new Promise((resolve, reject) => {
    server.on('error', reject)
    server.listen(ipcHandlePath, () => {
      resolve(new IPCServer(server, ipcHandlePath))
    })
  })
}
