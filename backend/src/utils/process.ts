import { spawn, type ChildProcess } from 'child_process'
import { z } from 'zod'
import { logger } from './logger'

export interface ExecuteCommandOptions {
  cwd?: string
  silent?: boolean
  env?: Record<string, string>
  ignoreExitCode?: boolean
  timeout?: number
  maxOutputChars?: number
  input?: string
}

export interface ExecuteCommandResult {
  exitCode: number
  stdout: string
  stderr: string
  truncated?: boolean
}

type ExecuteCommandReturn<O> = O extends { ignoreExitCode: true } ? ExecuteCommandResult : string

export interface CommandExecutor {
  (args: string[], cwdOrOptions?: string | ExecuteCommandOptions): Promise<string>
  (args: string[], options: ExecuteCommandOptions & { ignoreExitCode: true }): Promise<ExecuteCommandResult>
}


const ExecuteCommandOptionsSchema = z.object({
  cwd: z.string().optional(),
  silent: z.boolean().optional(),
  env: z.record(z.string(), z.string()).optional(),
  ignoreExitCode: z.boolean().optional(),
  timeout: z.number().optional(),
  maxOutputChars: z.number().optional(),
  input: z.string().optional(),
})

export function executeCommand<O extends ExecuteCommandOptions>(
  args: string[],
  cwdOrOptions: O | undefined
): Promise<ExecuteCommandReturn<O>>
export function executeCommand(args: string[], cwdOrOptions?: string): Promise<string>
export async function executeCommand(
  args: string[],
  cwdOrOptions?: string | ExecuteCommandOptions
): Promise<string | ExecuteCommandResult> {
  const parsedOptions = ExecuteCommandOptionsSchema.safeParse(cwdOrOptions)
  const parsedCwd = z.string().safeParse(cwdOrOptions)
  const options: ExecuteCommandOptions = parsedOptions.success
    ? parsedOptions.data
    : parsedCwd.success
      ? { cwd: parsedCwd.data }
      : {}
  
  return new Promise<string | ExecuteCommandResult>((resolve, reject) => {
    const [command, ...cmdArgs] = args
    
    const effectiveEnv = { ...process.env, ...options.env }
    
    if (command === 'git') {
      logger.debug(
        `executeCommand: ${args.join(' ')} | GIT_ASKPASS=${effectiveEnv.GIT_ASKPASS || '(not set)'} VSCODE_GIT_IPC_HANDLE=${effectiveEnv.VSCODE_GIT_IPC_HANDLE || '(not set)'} GIT_TERMINAL_PROMPT=${effectiveEnv.GIT_TERMINAL_PROMPT || '(not set)'} GIT_SSH_COMMAND=${effectiveEnv.GIT_SSH_COMMAND || '(not set)'} VSCODE_GIT_SSH_HOST_KEY=${effectiveEnv.VSCODE_GIT_SSH_HOST_KEY || '(not set)'}`
      )
    }
    
    const proc: ChildProcess = spawn(command || '', cmdArgs, {
      cwd: options.cwd,
      shell: false,
      env: effectiveEnv,
      stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    })

    if (options.input !== undefined) {
      proc.stdin?.on('error', () => {})
      proc.stdin?.end(options.input)
    }

    let stdout = ''
    let stderr = ''
    let isResolved = false
    let outputCapped = false

    const timeoutId = options.timeout ? setTimeout(() => {
      if (!isResolved) {
        isResolved = true
        proc.kill('SIGKILL')
        reject(new Error(`Command timed out after ${options.timeout}ms: ${args.join(' ')}`))
      }
    }, options.timeout) : undefined

    proc.stdout?.on('data', (data: Buffer) => {
      if (outputCapped) return

      stdout += data.toString()
      if (options.maxOutputChars !== undefined && stdout.length > options.maxOutputChars) {
        outputCapped = true
        stdout = stdout.slice(0, options.maxOutputChars)
        proc.kill('SIGKILL')
      }
    })

    proc.stderr?.on('data', (data: Buffer) => {
      stderr += data.toString()
    })

    proc.on('error', (error: Error) => {
      if (!isResolved) {
        isResolved = true
        if (timeoutId) clearTimeout(timeoutId)
        if (!options.silent) {
          logger.error(`Command failed: ${args.join(' ')}`, error)
        }
        reject(error)
      }
    })

    proc.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      if (isResolved) return
      
      isResolved = true
      if (timeoutId) clearTimeout(timeoutId)

      const terminatedBySignal = code === null && signal !== null
      const exitCode = code === null ? 1 : code
      const failureDetail = terminatedBySignal ? `signal ${signal}` : `code ${code}`

      if (outputCapped) {
        resolve(options.ignoreExitCode
          ? {
            exitCode,
            stdout,
            stderr: terminatedBySignal ? `${stderr}Command terminated by signal ${signal}` : stderr,
            truncated: true,
          }
          : stdout)
      } else if (options.ignoreExitCode) {
        resolve({
          exitCode,
          stdout,
          stderr: terminatedBySignal ? `${stderr}Command terminated by signal ${signal}` : stderr,
        })
      } else if (code === 0) {
        resolve(stdout)
      } else {
        const error = new Error(`Command failed with ${failureDetail}: ${stderr || stdout}`)
        if (!options.silent) {
          logger.error(`Command failed: ${args.join(' ')}`, error)
        }
        reject(error)
      }
    })
  })
}
