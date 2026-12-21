import { useQuery } from '@tanstack/react-query'
import { FetchError } from '@opencode-manager/shared'
import type { FileInfo } from '@/types/files'
import { isLocalOpenCodeServer } from '@/contexts/opencode-server-context'
import { saveFile } from '@/lib/download'
import { serverScopedKey } from '@/lib/serverScope'
import { callOpenCode, openCodeApiBaseUrl } from './opencodeApi'

export const REMOTE_MAX_INLINE_FILE_BYTES = 512 * 1024

const BASE64_CHUNK_SIZE = 0x8000
const BINARY_MIME_TYPE = 'application/octet-stream'
const TEXT_MIME_TYPE = 'text/plain'
const UTF8_SAMPLE_BYTES = 8192

const TEXT_FILENAMES = new Set([
  'dockerfile',
  'makefile',
  'procfile',
  'license',
  'readme',
  'changelog',
  'brewfile',
  'gemfile',
  'rakefile',
  'vagrantfile',
  'jenkinsfile',
  'justfile',
  'caddyfile',
  'codeowners',
  'authors',
  'notice',
  '.gitignore',
  '.dockerignore',
  '.editorconfig',
  '.env',
  '.npmrc',
  '.nvmrc',
  '.prettierrc',
  '.eslintrc',
  '.babelrc',
])

const MIME_TYPES_BY_EXTENSION = new Map<string, string>([
  ['.txt', 'text/plain'],
  ['.md', 'text/markdown'],
  ['.mdx', 'text/markdown'],
  ['.html', 'text/html'],
  ['.htm', 'text/html'],
  ['.css', 'text/css'],
  ['.scss', 'text/x-scss'],
  ['.js', 'text/javascript'],
  ['.mjs', 'text/javascript'],
  ['.cjs', 'text/javascript'],
  ['.ts', 'text/typescript'],
  ['.mts', 'text/typescript'],
  ['.cts', 'text/typescript'],
  ['.jsx', 'text/javascript'],
  ['.tsx', 'text/typescript'],
  ['.json', 'application/json'],
  ['.jsonc', 'application/json'],
  ['.xml', 'application/xml'],
  ['.yaml', 'text/yaml'],
  ['.yml', 'text/yaml'],
  ['.toml', 'text/plain'],
  ['.ini', 'text/plain'],
  ['.env', 'text/plain'],
  ['.sh', 'text/x-shellscript'],
  ['.bash', 'text/x-shellscript'],
  ['.zsh', 'text/x-shellscript'],
  ['.py', 'text/x-python'],
  ['.rb', 'text/x-ruby'],
  ['.go', 'text/x-go'],
  ['.rs', 'text/x-rust'],
  ['.java', 'text/x-java'],
  ['.kt', 'text/x-kotlin'],
  ['.swift', 'text/x-swift'],
  ['.c', 'text/x-c'],
  ['.cpp', 'text/x-c++'],
  ['.h', 'text/x-c'],
  ['.hpp', 'text/x-c++'],
  ['.sql', 'text/x-sql'],
  ['.csv', 'text/csv'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.pdf', 'application/pdf'],
  ['.zip', 'application/zip'],
  ['.wasm', 'application/wasm'],
  ['.mp4', 'video/mp4'],
  ['.webm', 'video/webm'],
  ['.mp3', 'audio/mpeg'],
  ['.wav', 'audio/wav'],
])

export interface RemoteFileTarget {
  directory: string
  path?: string
}

function normalizeRemotePath(input: string): string {
  const normalized = input.replace(/\\/g, '/').replace(/\/+/g, '/')
  if (normalized.length > 1 && normalized.endsWith('/')) {
    return normalized.slice(0, -1)
  }
  return normalized
}

function normalizeBasePath(basePath: string): string {
  const normalized = normalizeRemotePath(basePath)
  return normalized === '.' ? '' : normalized
}

function joinRemotePath(basePath: string, relativePath: string): string {
  const base = normalizeBasePath(basePath)
  const relative = normalizeRemotePath(relativePath).replace(/^\/+/, '')
  if (!base) return relative
  if (!relative) return base
  return base === '/' ? `/${relative}` : `${base}/${relative}`
}

function baseNameOf(path: string): string {
  const normalized = normalizeRemotePath(path)
  if (!normalized || normalized === '/') return ''
  const slash = normalized.lastIndexOf('/')
  return slash === -1 ? normalized : normalized.slice(slash + 1)
}

function resolveRemoteTarget(
  basePath: string,
  targetPath: string,
  absoluteAsDirectory: boolean,
): RemoteFileTarget {
  const normalizedBase = normalizeBasePath(basePath)
  const normalizedTarget = normalizeRemotePath(targetPath)
  if (!normalizedTarget || normalizedTarget === '.' || normalizedTarget === normalizedBase) {
    return { directory: normalizedBase }
  }
  if (
    normalizedBase &&
    normalizedTarget.startsWith(normalizedBase === '/' ? '/' : `${normalizedBase}/`)
  ) {
    const relativePath = normalizedTarget.slice(normalizedBase.length).replace(/^\/+/, '')
    return { directory: normalizedBase, path: relativePath }
  }
  if (!normalizedTarget.startsWith('/')) {
    const relativePath = normalizedTarget.startsWith('./')
      ? normalizedTarget.slice(2)
      : normalizedTarget
    return { directory: normalizedBase, path: relativePath }
  }
  if (absoluteAsDirectory) {
    return { directory: normalizedTarget }
  }
  if (normalizedTarget === '/') {
    return { directory: '/' }
  }
  const slash = normalizedTarget.lastIndexOf('/')
  const directory = slash === 0 ? '/' : normalizedTarget.slice(0, slash)
  return { directory, path: normalizedTarget.slice(slash + 1) }
}

export function resolveRemoteFileTarget(basePath: string, targetPath: string): RemoteFileTarget {
  return resolveRemoteTarget(basePath, targetPath, false)
}

function resolveRemoteDirectoryTarget(basePath: string, dirPath: string): RemoteFileTarget {
  return resolveRemoteTarget(basePath, dirPath, true)
}

export function getRemoteFileRawUrl(serverId: string, basePath: string, filePath: string): string {
  const target = resolveRemoteFileTarget(basePath, filePath)
  if (!target.path || !target.directory) return ''
  const encodedPath = target.path.split('/').map(encodeURIComponent).join('/')
  return `${openCodeApiBaseUrl(serverId)}/api/fs/read/${encodedPath}?location%5Bdirectory%5D=${encodeURIComponent(target.directory)}`
}

export function guessMimeType(fileName: string): string {
  const normalizedName = baseNameOf(fileName).toLowerCase()
  if (TEXT_FILENAMES.has(normalizedName)) return TEXT_MIME_TYPE
  const dotIndex = normalizedName.lastIndexOf('.')
  const hasExtension = dotIndex > 0 && dotIndex < normalizedName.length - 1
  if (!hasExtension) return BINARY_MIME_TYPE
  return MIME_TYPES_BY_EXTENSION.get(normalizedName.slice(dotIndex)) ?? BINARY_MIME_TYPE
}

function isLikelyUtf8Text(bytes: Uint8Array): boolean {
  let sampleEnd = Math.min(bytes.byteLength, UTF8_SAMPLE_BYTES)
  if (bytes.byteLength > UTF8_SAMPLE_BYTES) {
    let cursor = sampleEnd
    for (let step = 0; step < 4 && cursor > 0; step += 1) {
      const byte = bytes[cursor - 1]
      if (byte === undefined || byte < 0x80) break
      if (byte >= 0xc0) {
        cursor -= 1
        break
      }
      cursor -= 1
    }
    sampleEnd = cursor
  }
  const sample = bytes.subarray(0, sampleEnd)
  if (sample.byteLength === 0) return true
  if (sample.includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample)
    return true
  } catch {
    return false
  }
}

export function encodeBytesBase64(bytes: Uint8Array): string {
  const chunks: string[] = []
  for (let offset = 0; offset < bytes.byteLength; offset += BASE64_CHUNK_SIZE) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + BASE64_CHUNK_SIZE)))
  }
  return btoa(chunks.join(''))
}

export async function fetchRemoteDirectory(
  serverId: string,
  basePath: string,
  dirPath: string,
): Promise<FileInfo> {
  const normalizedBase = normalizeBasePath(basePath)
  const target = resolveRemoteDirectoryTarget(basePath, dirPath)
  const location = target.directory ? { directory: target.directory } : undefined
  const listInput = target.path ? { location, path: target.path } : { location }
  const response = await callOpenCode((api) => api.file.list(listInput), serverId)
  const children = response.data
    .map((entry) => {
      const entryPath = entry.path.replace(/\/+$/, '')
      return {
        name: baseNameOf(entryPath),
        path: joinRemotePath(target.directory, entryPath),
        isDirectory: entry.type === 'directory',
        size: 0,
        lastModified: new Date(0),
      }
    })
    .sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) {
        return a.isDirectory ? -1 : 1
      }
      return a.name.localeCompare(b.name)
    })
  const resolvedPath = target.path
    ? joinRemotePath(target.directory, target.path)
    : target.directory || '/'
  return {
    name: baseNameOf(resolvedPath) || resolvedPath,
    path: resolvedPath,
    isDirectory: true,
    size: 0,
    children,
    lastModified: new Date(0),
    workspaceRoot: normalizedBase || '/',
  }
}

export async function fetchRemoteFile(
  serverId: string,
  basePath: string,
  filePath: string,
): Promise<FileInfo> {
  const target = resolveRemoteFileTarget(basePath, filePath)
  if (!target.path) {
    return fetchRemoteDirectory(serverId, basePath, filePath)
  }
  const targetPath = target.path
  const name = baseNameOf(targetPath)
  const resolvedPath = joinRemotePath(target.directory, targetPath)
  const url = getRemoteFileRawUrl(serverId, basePath, filePath)
  if (!url) {
    throw new FetchError('Missing remote project directory', 400)
  }
  const response = await fetch(url, {
    credentials: 'include',
  })
  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined)
    try {
      return await fetchRemoteDirectory(serverId, basePath, filePath)
    } catch (fallbackError) {
      if (fallbackError instanceof FetchError && fallbackError.statusCode === 404) {
        throw new FetchError('File not found', 404)
      }
      throw fallbackError
    }
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new FetchError(
      `Failed to load file: ${response.statusText || response.status}`,
      response.status,
    )
  }
  const headerLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(headerLength) && headerLength > REMOTE_MAX_INLINE_FILE_BYTES) {
    await response.body?.cancel().catch(() => undefined)
    return {
      name,
      path: resolvedPath,
      isDirectory: false,
      size: headerLength,
      mimeType: guessMimeType(name),
      lastModified: new Date(0),
    }
  }
  let bytes: Uint8Array
  if (response.body) {
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let totalBytes = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        totalBytes += value.byteLength
        if (totalBytes > REMOTE_MAX_INLINE_FILE_BYTES) {
          await reader.cancel().catch(() => undefined)
          const knownSize = Number.isFinite(headerLength) && headerLength > 0 ? headerLength : 0
          return {
            name,
            path: resolvedPath,
            isDirectory: false,
            size: knownSize,
            mimeType: guessMimeType(name),
            lastModified: new Date(0),
          }
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    bytes = new Uint8Array(totalBytes)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
  } else {
    const buffer = new Uint8Array(await response.arrayBuffer())
    if (buffer.byteLength > REMOTE_MAX_INLINE_FILE_BYTES) {
      return {
        name,
        path: resolvedPath,
        isDirectory: false,
        size: buffer.byteLength,
        mimeType: guessMimeType(name),
        lastModified: new Date(0),
      }
    }
    bytes = buffer
  }
  let mimeType = guessMimeType(name)
  const dotIndex = name.lastIndexOf('.')
  const hasDotExtension = dotIndex > 0 && dotIndex < name.length - 1
  if (mimeType === BINARY_MIME_TYPE && !hasDotExtension && isLikelyUtf8Text(bytes)) {
    mimeType = TEXT_MIME_TYPE
  }
  return {
    name,
    path: resolvedPath,
    isDirectory: false,
    size: bytes.byteLength,
    mimeType,
    lastModified: new Date(0),
    content: encodeBytesBase64(bytes),
  }
}

export async function downloadRemoteFile(
  serverId: string,
  basePath: string,
  filePath: string,
  fileName: string,
): Promise<boolean> {
  const target = resolveRemoteFileTarget(basePath, filePath)
  if (!target.path) {
    throw new Error('Cannot download directory')
  }
  const targetPath = target.path
  const location = target.directory ? { directory: target.directory } : undefined
  const bytes = await callOpenCode((api) => api.file.read({ location, path: targetPath }), serverId)
  const blob = new Blob([new Uint8Array(bytes)], { type: guessMimeType(fileName) })
  return saveFile(blob, fileName)
}

export function useRemoteFile(
  serverId: string | undefined,
  basePath: string,
  path: string | undefined,
) {
  const enabled = Boolean(serverId && !isLocalOpenCodeServer(serverId) && basePath && path)
  return useQuery({
    queryKey: serverScopedKey(['remote-file', basePath, path], serverId),
    queryFn: () => {
      if (!serverId || !path) {
        throw new Error('Missing remote file parameters')
      }
      return fetchRemoteFile(serverId, basePath, path)
    },
    enabled,
  })
}
