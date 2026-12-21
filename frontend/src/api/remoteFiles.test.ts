import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFetchFake, type FetchFake, type FetchRoute } from '@/test/fetchFake'
import { installObjectUrl } from '@/test/browserFakes'
import { openCodeApiBaseUrl } from './opencodeApi'
import {
  REMOTE_MAX_INLINE_FILE_BYTES,
  downloadRemoteFile,
  fetchRemoteDirectory,
  fetchRemoteFile,
  getRemoteFileRawUrl,
  guessMimeType,
  resolveRemoteFileTarget,
} from './remoteFiles'

const SERVER_ID = 'srv_remote'
const BASE_PATH = '/workspace'
const OPENCODE_PREFIX = '/api/opencode/servers/srv_remote'
const LIST_PATH = `${OPENCODE_PREFIX}/api/fs/list`
const READ_PATH = `${OPENCODE_PREFIX}/api/fs/read/*`

function installRoutes(routes: FetchRoute[]): FetchFake {
  const fetchFake = createFetchFake(routes)
  fetchFake.install()
  return fetchFake
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('resolveRemoteFileTarget', () => {
  it('returns the base directory for empty, dot, or matching base targets', () => {
    expect(resolveRemoteFileTarget('/workspace/', '')).toEqual({ directory: '/workspace' })
    expect(resolveRemoteFileTarget('/workspace', '.')).toEqual({ directory: '/workspace' })
    expect(resolveRemoteFileTarget('/workspace', '/workspace')).toEqual({ directory: '/workspace' })
  })

  it('handles root targets', () => {
    expect(resolveRemoteFileTarget('/workspace', '/')).toEqual({ directory: '/' })
    expect(resolveRemoteFileTarget('/', '/src/a.ts')).toEqual({
      directory: '/',
      path: 'src/a.ts',
    })
  })

  it('returns a relative path for targets inside the base path', () => {
    expect(resolveRemoteFileTarget('/workspace', '/workspace/src/index.ts')).toEqual({
      directory: '/workspace',
      path: 'src/index.ts',
    })
  })

  it('anchors relative paths to the base path and strips leading ./', () => {
    expect(resolveRemoteFileTarget('/workspace', './src/a.ts')).toEqual({
      directory: '/workspace',
      path: 'src/a.ts',
    })
  })

  it('splits absolute targets outside the base path into parent and file name', () => {
    expect(resolveRemoteFileTarget('/workspace', '/etc/hosts')).toEqual({
      directory: '/etc',
      path: 'hosts',
    })
  })

  it('normalizes backslashes and duplicate slashes', () => {
    expect(resolveRemoteFileTarget('\\workspace\\', '\\workspace\\src\\a.ts')).toEqual({
      directory: '/workspace',
      path: 'src/a.ts',
    })
    expect(resolveRemoteFileTarget('/workspace//', '/workspace//src//a.ts')).toEqual({
      directory: '/workspace',
      path: 'src/a.ts',
    })
  })
})

describe('getRemoteFileRawUrl', () => {
  it('encodes path segments and the location directory query parameter', () => {
    const url = getRemoteFileRawUrl(SERVER_ID, BASE_PATH, '/workspace/src/my files/App.tsx')

    expect(url).toBe(
      `${openCodeApiBaseUrl(SERVER_ID)}/api/fs/read/src/my%20files/App.tsx?location%5Bdirectory%5D=%2Fworkspace`,
    )
  })

  it('returns an empty string when there is no file path or directory', () => {
    expect(getRemoteFileRawUrl(SERVER_ID, BASE_PATH, BASE_PATH)).toBe('')
    expect(getRemoteFileRawUrl(SERVER_ID, BASE_PATH, '')).toBe('')
    expect(getRemoteFileRawUrl(SERVER_ID, '', 'src/a.ts')).toBe('')
  })
})

describe('guessMimeType', () => {
  it.each([
    ['README.md', 'text/markdown'],
    ['app.ts', 'text/typescript'],
    ['config.json', 'application/json'],
    ['styles.scss', 'text/x-scss'],
    ['notes.txt', 'text/plain'],
    ['logo.png', 'image/png'],
    ['photo.JPG', 'image/jpeg'],
    ['report.pdf', 'application/pdf'],
    ['video.mp4', 'video/mp4'],
    ['Dockerfile', 'text/plain'],
    ['Makefile', 'text/plain'],
    ['LICENSE', 'text/plain'],
    ['.gitignore', 'text/plain'],
    ['.env', 'text/plain'],
    ['archive.bin', 'application/octet-stream'],
    ['database.sqlite', 'application/octet-stream'],
    ['bundle.tar', 'application/octet-stream'],
    ['bin/my-binary', 'application/octet-stream'],
    ['scripts/deploy', 'application/octet-stream'],
  ])('maps %s to %s', (fileName, expected) => {
    expect(guessMimeType(fileName)).toBe(expected)
  })
})

describe('fetchRemoteDirectory', () => {
  it('lists the base root with directories sorted first and trailing slashes stripped', async () => {
    const fetchFake = installRoutes([
      {
        method: 'GET',
        path: LIST_PATH,
        respond: () => ({
          json: {
            location: { directory: BASE_PATH },
            data: [
              { path: 'zeta.txt', type: 'file' },
              { path: 'beta/', type: 'directory' },
              { path: 'alpha.txt', type: 'file' },
              { path: 'alpha/', type: 'directory' },
            ],
          },
        }),
      },
    ])

    const result = await fetchRemoteDirectory(SERVER_ID, BASE_PATH, BASE_PATH)

    expect(result).toEqual({
      name: 'workspace',
      path: '/workspace',
      isDirectory: true,
      size: 0,
      children: [
        {
          name: 'alpha',
          path: '/workspace/alpha',
          isDirectory: true,
          size: 0,
          lastModified: new Date(0),
        },
        {
          name: 'beta',
          path: '/workspace/beta',
          isDirectory: true,
          size: 0,
          lastModified: new Date(0),
        },
        {
          name: 'alpha.txt',
          path: '/workspace/alpha.txt',
          isDirectory: false,
          size: 0,
          lastModified: new Date(0),
        },
        {
          name: 'zeta.txt',
          path: '/workspace/zeta.txt',
          isDirectory: false,
          size: 0,
          lastModified: new Date(0),
        },
      ],
      lastModified: new Date(0),
      workspaceRoot: '/workspace',
    })
    const request = fetchFake.lastRequest('GET', LIST_PATH)
    expect(request?.searchParams.get('location[directory]')).toBe(BASE_PATH)
    expect(request?.searchParams.get('path')).toBeNull()
  })

  it('lists a subdirectory and joins entry paths relative to the location directory', async () => {
    const fetchFake = installRoutes([
      {
        method: 'GET',
        path: LIST_PATH,
        respond: () => ({
          json: {
            location: { directory: BASE_PATH },
            data: [
              { path: 'src/components/Button.tsx', type: 'file' },
              { path: 'src/components/icons/', type: 'directory' },
              { path: 'src/components/App.tsx', type: 'file' },
            ],
          },
        }),
      },
    ])

    const result = await fetchRemoteDirectory(SERVER_ID, BASE_PATH, 'src/components')

    expect(result.name).toBe('components')
    expect(result.path).toBe('/workspace/src/components')
    expect(result.workspaceRoot).toBe('/workspace')
    expect(result.children?.map((child) => child.path)).toEqual([
      '/workspace/src/components/icons',
      '/workspace/src/components/App.tsx',
      '/workspace/src/components/Button.tsx',
    ])
    expect(result.children?.map((child) => child.isDirectory)).toEqual([true, false, false])
    const request = fetchFake.lastRequest('GET', LIST_PATH)
    expect(request?.searchParams.get('location[directory]')).toBe(BASE_PATH)
    expect(request?.searchParams.get('path')).toBe('src/components')
  })
})

describe('fetchRemoteFile', () => {
  it('reads bytes and base64-encodes text files below the inline limit', async () => {
    const fetchFake = installRoutes([
      {
        method: 'GET',
        path: READ_PATH,
        respond: () => ({ text: '# hello' }),
      },
    ])

    const result = await fetchRemoteFile(SERVER_ID, BASE_PATH, 'docs/README.md')

    expect(result).toEqual({
      name: 'README.md',
      path: '/workspace/docs/README.md',
      isDirectory: false,
      size: 7,
      mimeType: 'text/markdown',
      content: btoa('# hello'),
      lastModified: new Date(0),
    })
    const request = fetchFake.lastRequest('GET', READ_PATH)
    expect(request?.searchParams.get('location[directory]')).toBe(BASE_PATH)
    expect(request?.path).toBe('/api/opencode/servers/srv_remote/api/fs/read/docs/README.md')
  })

  it('infers binary MIME types from the file extension', async () => {
    installRoutes([
      {
        method: 'GET',
        path: READ_PATH,
        respond: () => ({ text: 'PNGDATA' }),
      },
    ])

    const result = await fetchRemoteFile(SERVER_ID, BASE_PATH, 'assets/logo.png')

    expect(result.name).toBe('logo.png')
    expect(result.mimeType).toBe('image/png')
    expect(result.size).toBe(7)
    expect(result.content).toBe(btoa('PNGDATA'))
  })

  it('omits content for files larger than the inline limit', async () => {
    const largeText = 'a'.repeat(REMOTE_MAX_INLINE_FILE_BYTES + 1)
    installRoutes([
      {
        method: 'GET',
        path: READ_PATH,
        respond: () => ({ text: largeText }),
      },
    ])

    const result = await fetchRemoteFile(SERVER_ID, BASE_PATH, 'data/large.bin')

    expect(result.size).toBe(0)
    expect(result.mimeType).toBe('application/octet-stream')
    expect(result.content).toBeUndefined()
  })

  it('cancels the body without reading it when Content-Length exceeds the inline limit', async () => {
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array([65]))
      },
      cancel,
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(stream, {
            headers: { 'Content-Length': String(REMOTE_MAX_INLINE_FILE_BYTES + 1) },
          }),
      ),
    )

    const result = await fetchRemoteFile(SERVER_ID, BASE_PATH, 'data/large.bin')

    expect(result.size).toBe(REMOTE_MAX_INLINE_FILE_BYTES + 1)
    expect(result.mimeType).toBe('application/octet-stream')
    expect(result.content).toBeUndefined()
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('cancels the reader once streamed bytes exceed the inline limit', async () => {
    let pulled = 0
    let cancelled = false
    const firstChunk = new Uint8Array(REMOTE_MAX_INLINE_FILE_BYTES)
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        controller.enqueue(pulled === 1 ? firstChunk : new Uint8Array([1]))
      },
      cancel() {
        cancelled = true
      },
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(stream)),
    )

    const result = await fetchRemoteFile(SERVER_ID, BASE_PATH, 'data/large.txt')

    expect(result.size).toBe(0)
    expect(result.content).toBeUndefined()
    expect(cancelled).toBe(true)
  })

  it('keeps NUL-containing extensionless binaries as application/octet-stream', async () => {
    installRoutes([
      {
        method: 'GET',
        path: READ_PATH,
        respond: () => ({
          text: '\u007fELF\u0000\u0001',
        }),
      },
    ])

    const result = await fetchRemoteFile(SERVER_ID, BASE_PATH, 'bin/app')

    expect(result.mimeType).toBe('application/octet-stream')
    expect(result.size).toBe(6)
    expect(result.content).toBeDefined()
  })

  it('previews extensionless UTF-8 scripts as text/plain', async () => {
    installRoutes([
      {
        method: 'GET',
        path: READ_PATH,
        respond: () => ({ text: '#!/bin/sh\necho hi\n' }),
      },
    ])

    const result = await fetchRemoteFile(SERVER_ID, BASE_PATH, 'scripts/deploy')

    expect(result.mimeType).toBe('text/plain')
    expect(result.content).toBe(btoa('#!/bin/sh\necho hi\n'))
  })

  it('falls back to directory listing when read returns 404', async () => {
    const fetchFake = installRoutes([
      {
        method: 'GET',
        path: READ_PATH,
        respond: () => ({
          status: 404,
          json: { _tag: 'FileNotFoundError', message: 'not a file' },
        }),
      },
      {
        method: 'GET',
        path: LIST_PATH,
        respond: () => ({
          json: {
            location: { directory: BASE_PATH },
            data: [{ path: 'src/main.ts', type: 'file' }],
          },
        }),
      },
    ])

    const result = await fetchRemoteFile(SERVER_ID, BASE_PATH, 'src')

    expect(result.isDirectory).toBe(true)
    expect(result.name).toBe('src')
    expect(result.path).toBe('/workspace/src')
    expect(result.children).toEqual([
      {
        name: 'main.ts',
        path: '/workspace/src/main.ts',
        isDirectory: false,
        size: 0,
        lastModified: new Date(0),
      },
    ])
    expect(fetchFake.findRequests('GET', READ_PATH)).toHaveLength(1)
    expect(fetchFake.findRequests('GET', LIST_PATH)).toHaveLength(1)
    const listRequest = fetchFake.lastRequest('GET', LIST_PATH)
    expect(listRequest?.searchParams.get('path')).toBe('src')
  })

  it('throws a 404 FetchError when directory fallback also fails', async () => {
    installRoutes([
      {
        method: 'GET',
        path: READ_PATH,
        respond: () => ({
          status: 404,
          json: { _tag: 'FileNotFoundError', message: 'read missing' },
        }),
      },
      {
        method: 'GET',
        path: LIST_PATH,
        respond: () => ({
          status: 404,
          json: { _tag: 'FileNotFoundError', message: 'list missing' },
        }),
      },
    ])

    await expect(fetchRemoteFile(SERVER_ID, BASE_PATH, 'src')).rejects.toMatchObject({
      message: 'File not found',
      statusCode: 404,
    })
  })

  it('propagates non-404 errors from the directory fallback', async () => {
    installRoutes([
      {
        method: 'GET',
        path: READ_PATH,
        respond: () => ({
          status: 404,
          json: { _tag: 'FileNotFoundError', message: 'read missing' },
        }),
      },
      {
        method: 'GET',
        path: LIST_PATH,
        respond: () => ({
          status: 503,
          json: { _tag: 'ServiceUnavailableError', message: 'server offline' },
        }),
      },
    ])

    await expect(fetchRemoteFile(SERVER_ID, BASE_PATH, 'src')).rejects.toMatchObject({
      statusCode: 503,
    })
  })

  it('throws a FetchError with the response status for non-404 failures', async () => {
    installRoutes([
      {
        method: 'GET',
        path: READ_PATH,
        respond: () => ({ status: 500, text: 'boom' }),
      },
    ])

    await expect(fetchRemoteFile(SERVER_ID, BASE_PATH, 'src/main.ts')).rejects.toMatchObject({
      message: 'Failed to load file: 500',
      statusCode: 500,
    })
  })

  it('lists the directory directly when the target has no file path', async () => {
    const fetchFake = installRoutes([
      {
        method: 'GET',
        path: LIST_PATH,
        respond: () => ({
          json: {
            location: { directory: BASE_PATH },
            data: [{ path: 'index.ts', type: 'file' }],
          },
        }),
      },
    ])

    const result = await fetchRemoteFile(SERVER_ID, BASE_PATH, BASE_PATH)

    expect(result.isDirectory).toBe(true)
    expect(result.children?.map((child) => child.path)).toEqual(['/workspace/index.ts'])
    expect(fetchFake.findRequests('GET', READ_PATH)).toHaveLength(0)
  })
})

describe('downloadRemoteFile', () => {
  it('reads bytes and saves the blob with the provided file name', async () => {
    const fetchFake = installRoutes([
      {
        method: 'GET',
        path: READ_PATH,
        respond: () => ({ text: '%PDF' }),
      },
    ])
    const { createObjectURL } = installObjectUrl()
    const anchors: HTMLAnchorElement[] = []
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        anchors.push(this)
      })

    const saved = await downloadRemoteFile(
      SERVER_ID,
      BASE_PATH,
      'reports/My Report.pdf',
      'My Report.pdf',
    )

    expect(saved).toBe(true)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(anchors[0]?.download).toBe('My Report.pdf')
    const createdBlob = createObjectURL.mock.calls[0]?.[0]
    expect(createdBlob).toBeInstanceOf(Blob)
    if (!(createdBlob instanceof Blob)) {
      throw new Error('expected saveFile to receive a Blob')
    }
    expect(createdBlob.type).toBe('application/pdf')
    expect(createdBlob.size).toBe(4)
    const request = fetchFake.lastRequest('GET', READ_PATH)
    expect(request?.searchParams.get('location[directory]')).toBe(BASE_PATH)
    expect(request?.path).toBe(
      '/api/opencode/servers/srv_remote/api/fs/read/reports/My%20Report.pdf',
    )
  })

  it('rejects directory targets without issuing a request', async () => {
    const fetchFake = installRoutes([])

    await expect(
      downloadRemoteFile(SERVER_ID, BASE_PATH, BASE_PATH, 'workspace'),
    ).rejects.toThrow('Cannot download directory')
    expect(fetchFake.requests).toHaveLength(0)
  })
})
