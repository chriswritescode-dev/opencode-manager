import { callOpenCode } from './opencodeApi'
import type { FileInfo } from '@/types/files'

const REMOTE_MAX_INLINE_FILE_BYTES = 2 * 1024 * 1024

const MIME_TYPES_BY_EXTENSION = new Map<string, string>([
  ['.txt', 'text/plain'],
  ['.md', 'text/markdown'],
  ['.mdx', 'text/markdown'],
  ['.html', 'text/html'],
  ['.htm', 'text/html'],
  ['.css', 'text/css'],
  ['.js', 'text/javascript'],
  ['.mjs', 'text/javascript'],
  ['.ts', 'text/typescript'],
  ['.jsx', 'text/javascript'],
  ['.tsx', 'text/typescript'],
  ['.json', 'application/json'],
  ['.jsonc', 'application/json'],
  ['.xml', 'application/xml'],
  ['.yaml', 'text/yaml'],
  ['.yml', 'text/yaml'],
  ['.toml', 'text/plain'],
  ['.ini', 'text/plain'],
  ['.sh', 'text/x-shellscript'],
  ['.py', 'text/x-python'],
  ['.rb', 'text/x-ruby'],
  ['.go', 'text/x-go'],
  ['.rs', 'text/x-rust'],
  ['.java', 'text/x-java'],
  ['.c', 'text/x-c'],
  ['.cpp', 'text/x-c++'],
  ['.h', 'text/x-c'],
  ['.sql', 'text/x-sql'],
  ['.csv', 'text/csv'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.pdf', 'application/pdf'],
])

function guessMimeType(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  if (dot === -1) return 'text/plain'
  return MIME_TYPES_BY_EXTENSION.get(fileName.slice(dot).toLowerCase()) ?? 'text/plain'
}

const encodeBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

interface RemotePathSplit {
  directory: string
  name: string
}

function splitRemotePath(filePath: string): RemotePathSplit {
  const normalized = filePath.replace(/\/+$/, '')
  const separator = normalized.lastIndexOf('/')
  if (separator === -1) return { directory: '', name: normalized }
  return { directory: normalized.slice(0, separator), name: normalized.slice(separator + 1) }
}

function joinRemotePath(basePath: string, entryPath: string): string {
  const trimmedBase = basePath.replace(/\/+$/, '')
  const trimmedEntry = entryPath.replace(/\/+$/, '')
  if (!trimmedBase) return `/${trimmedEntry}`
  return `${trimmedBase}/${trimmedEntry}`
}

function baseNameOf(remotePath: string): string {
  const trimmed = remotePath.replace(/\/+$/, '')
  const index = trimmed.lastIndexOf('/')
  return index === -1 ? trimmed : trimmed.slice(index + 1)
}

function resolveLocation(directory: string): { location: { directory: string } } | { location?: undefined } {
  return directory ? { location: { directory } } : {}
}

export async function fetchRemoteDirectory(serverId: string, directory: string): Promise<FileInfo> {
  const { data } = await callOpenCode(
    (api) => api.file.list({ ...resolveLocation(directory) }),
    serverId,
  )
  const children = (data ?? [])
    .map((entry) => ({
      name: baseNameOf(entry.path),
      path: joinRemotePath(directory, entry.path),
      isDirectory: entry.type === 'directory',
      size: 0,
      lastModified: new Date(0),
    }))
    .sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      return a.name.localeCompare(b.name)
    })

  return {
    name: baseNameOf(directory) || directory || '/',
    path: directory || '/',
    isDirectory: true,
    size: 0,
    children,
    lastModified: new Date(0),
    workspaceRoot: directory || '/',
  }
}

export async function fetchRemoteFile(serverId: string, filePath: string): Promise<FileInfo> {
  const { directory, name } = splitRemotePath(filePath)

  const bytes = await callOpenCode(
    (api) => api.file.read({ ...resolveLocation(directory), path: name }),
    serverId,
  )
  const fileInfo: FileInfo = {
    name,
    path: filePath,
    isDirectory: false,
    size: bytes.byteLength,
    mimeType: guessMimeType(name),
    lastModified: new Date(),
  }

  if (bytes.byteLength <= REMOTE_MAX_INLINE_FILE_BYTES) {
    fileInfo.content = encodeBase64(bytes)
  }

  return fileInfo
}
