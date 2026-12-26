import { promises as fs } from 'node:fs'
import { z, type ZodType } from 'zod'
import { logger } from './logger'
import { getErrorMessage } from './error-utils'

const fileLockPromises = new Map<string, Promise<unknown>>()

export async function readJsonSafe<Schema extends ZodType>(
  filePath: string,
  schema: Schema,
  fallback: z.infer<Schema>,
): Promise<z.infer<Schema>> {
  try {
    const content = await fs.readFile(filePath, 'utf8')
    const parsed = schema.safeParse(JSON.parse(content))
    return parsed.success ? parsed.data : fallback
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') {
      return fallback
    }
    logger.warn(`Failed to read or parse JSON from ${filePath}: ${getErrorMessage(cause)}`)
    return fallback
  }
}

export async function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const absolutePath = filePath
  const previousLock = fileLockPromises.get(absolutePath)

  const executeWithLock = async (): Promise<T> => {
    try {
      return await fn()
    } finally {
      if (fileLockPromises.get(absolutePath) === newLock) {
        fileLockPromises.delete(absolutePath)
      }
    }
  }

  const newLock = previousLock ? previousLock.then(executeWithLock, executeWithLock) : executeWithLock()
  fileLockPromises.set(absolutePath, newLock)

  return newLock
}
