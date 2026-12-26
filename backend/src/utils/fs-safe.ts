import path from 'path'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { promises as fs, mkdirSync, accessSync, constants, realpathSync, writeFileSync, renameSync, rmSync } from 'node:fs'

interface MkdirSafeOptions {
  mode?: number
}

const ErrorCodeSchema = z.object({ code: z.string().optional() })

function isPermissionError(cause: unknown): boolean {
  const parsed = ErrorCodeSchema.safeParse(cause)
  return parsed.success && (parsed.data.code === 'EACCES' || parsed.data.code === 'EPERM')
}

export async function canonicalPath(target: string): Promise<string> {
  try {
    return await fs.realpath(target)
  } catch {
    return target
  }
}

export function canonicalPathSync(target: string): string {
  try {
    return realpathSync(target)
  } catch {
    return target
  }
}

export function isPathWithinRoot(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function atomicTempPath(filePath: string): string {
  const dir = path.dirname(filePath)
  return path.join(dir, `.${path.basename(filePath)}.ocm-tmp-${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`)
}

async function resolveWriteTarget(filePath: string): Promise<string> {
  try {
    const stats = await fs.lstat(filePath)
    if (!stats.isSymbolicLink()) return filePath
    return await fs.realpath(filePath)
  } catch {
    return filePath
  }
}

export async function writeFileAtomic(
  filePath: string,
  content: string | Buffer,
  options: { mode?: number; preserveMode?: boolean } = {},
): Promise<void> {
  const targetPath = await resolveWriteTarget(filePath)
  const existingMode = options.preserveMode ? await existingFileMode(targetPath) : undefined
  const effectiveMode = existingMode ?? options.mode ?? 0o600
  const tempPath = atomicTempPath(targetPath)
  await mkdirSafe(path.dirname(targetPath))
  try {
    await fs.writeFile(tempPath, content, { encoding: 'utf-8', mode: effectiveMode })
    if (existingMode !== undefined) {
      await fs.chmod(tempPath, existingMode)
    }
    await fs.rename(tempPath, targetPath)
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined)
    throw error
  }
}

export async function writeFileAtomicPreservingMode(
  filePath: string,
  content: string | Buffer,
  options: { defaultMode?: number } = {},
): Promise<void> {
  await writeFileAtomic(filePath, content, { mode: options.defaultMode ?? 0o666, preserveMode: true })
}

export function writeFileAtomicSync(filePath: string, content: string, options: { mode?: number } = {}): void {
  const tempPath = atomicTempPath(filePath)
  mkdirSyncSafe(path.dirname(filePath))
  try {
    writeFileSync(tempPath, content, { encoding: 'utf-8', mode: options.mode ?? 0o600 })
    renameSync(tempPath, filePath)
  } catch (error) {
    rmSync(tempPath, { force: true })
    throw error
  }
}

export async function existingFileMode(filePath: string): Promise<number | undefined> {
  try {
    return (await fs.stat(filePath)).mode & 0o777
  } catch {
    return undefined
  }
}

export async function mkdirSafe(dirPath: string, options: MkdirSafeOptions = {}): Promise<void> {
  try {
    await fs.mkdir(dirPath, { ...options, recursive: true })
  } catch (error) {
    if (!isPermissionError(error)) throw error
    try {
      await fs.access(dirPath, constants.X_OK)
    } catch {
      throw error
    }
  }
}

export function mkdirSyncSafe(dirPath: string, options: MkdirSafeOptions = {}): void {
  try {
    mkdirSync(dirPath, { ...options, recursive: true })
  } catch (error) {
    if (!isPermissionError(error)) throw error
    try {
      accessSync(dirPath, constants.X_OK)
    } catch {
      throw error
    }
  }
}
