import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FileBrowser, type FileBrowserHandle } from './FileBrowser'
import { FileBrowserSheet } from './FileBrowserSheet'
import { renderWithProviders } from '@/test/render'
import { installPointerCapture } from '@/test/browserFakes'
import type { FetchRoute, FetchRouteResult } from '@/test/fetchFake'

const SERVER_ID = 'srv_remote'
const BASE_PATH = '/srv/app'
const PREFIX = '/api/opencode/servers/srv_remote'
const LIST_PATH = `${PREFIX}/api/fs/list`
const READ_PATH = `${PREFIX}/api/fs/read/*`

interface RemoteEntry {
  path: string
  type: 'file' | 'directory'
}

function remoteRoutes(
  listings: Record<string, RemoteEntry[]>,
  files: Record<string, string> = {},
): FetchRoute[] {
  return [
    {
      method: 'GET',
      path: LIST_PATH,
      respond: (request): FetchRouteResult => {
        const path = request.searchParams.get('path') ?? ''
        return {
          json: {
            location: { directory: BASE_PATH },
            data: listings[path] ?? [],
          },
        }
      },
    },
    {
      method: 'GET',
      path: READ_PATH,
      respond: (request): FetchRouteResult => {
        const relativePath = request.path.slice(`${PREFIX}/api/fs/read/`.length)
        const content = files[relativePath]
        if (content === undefined) {
          return { status: 404, json: { _tag: 'FileNotFoundError', message: 'not found' } }
        }
        return { text: content }
      },
    },
  ]
}

function renderOptions(routes: FetchRoute[]) {
  return {
    auth: false as const,
    theme: false,
    toaster: false,
    fetchRoutes: routes,
  }
}

describe('FileBrowser remote mode', () => {
  it('lists remote directories with sorted entries and hides local mutation controls', async () => {
    installPointerCapture()
    const user = userEvent.setup()
    const { fetchFake } = renderWithProviders(
      <FileBrowser basePath={BASE_PATH} serverId={SERVER_ID} embedded />,
      renderOptions(remoteRoutes({
        '': [
          { path: 'zeta.txt', type: 'file' },
          { path: 'src/', type: 'directory' },
          { path: 'alpha.txt', type: 'file' },
          { path: 'docs/', type: 'directory' },
        ],
      })),
    )

    expect(await screen.findByText('src')).toBeInTheDocument()
    const names = ['docs', 'src', 'alpha.txt', 'zeta.txt'].map((name) => screen.getByText(name))
    for (let index = 0; index < names.length - 1; index++) {
      expect(
        names[index].compareDocumentPosition(names[index + 1]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }

    const listRequests = fetchFake.findRequests('GET', LIST_PATH)
    expect(listRequests).toHaveLength(1)
    expect(listRequests[0].searchParams.get('location[directory]')).toBe(BASE_PATH)
    expect(listRequests[0].searchParams.get('path')).toBeNull()
    expect(fetchFake.findRequests('GET', '/api/files')).toHaveLength(0)

    expect(screen.queryByRole('button', { name: 'Upload files' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create file or folder' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Actions for src' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Actions for docs' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Actions for alpha.txt' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText('Download')).toBeInTheDocument()
    expect(within(menu).queryByText('Rename')).not.toBeInTheDocument()
    expect(within(menu).queryByText('Delete')).not.toBeInTheDocument()
  })

  it('navigates into a subdirectory and returns to the base with its leading slash', async () => {
    const ref = createRef<FileBrowserHandle>()
    const { fetchFake } = renderWithProviders(
      <FileBrowser ref={ref} basePath={BASE_PATH} serverId={SERVER_ID} embedded />,
      renderOptions(remoteRoutes({
        '': [
          { path: 'src/', type: 'directory' },
          { path: 'README.md', type: 'file' },
        ],
        src: [{ path: 'src/app.ts', type: 'file' }],
      })),
    )

    expect(await screen.findByText('src')).toBeInTheDocument()
    expect(screen.queryByText('..')).not.toBeInTheDocument()
    expect(ref.current?.getCurrentPath()).toBe(BASE_PATH)

    fireEvent.click(screen.getByText('src'))

    expect(await screen.findByText('app.ts')).toBeInTheDocument()
    expect(screen.getByText('..')).toBeInTheDocument()
    const subRequest = fetchFake.lastRequest('GET', LIST_PATH)
    expect(subRequest?.searchParams.get('location[directory]')).toBe(BASE_PATH)
    expect(subRequest?.searchParams.get('path')).toBe('src')
    expect(ref.current?.getCurrentPath()).toBe('/srv/app/src')

    fireEvent.click(screen.getByText('..'))

    expect(await screen.findByText('README.md')).toBeInTheDocument()
    await waitFor(() => expect(ref.current?.getCurrentPath()).toBe(BASE_PATH))
    expect(screen.queryByText('..')).not.toBeInTheDocument()
    const backRequest = fetchFake.lastRequest('GET', LIST_PATH)
    expect(backRequest?.searchParams.get('location[directory]')).toBe(BASE_PATH)
    expect(backRequest?.searchParams.get('path')).toBeNull()
    expect(fetchFake.findRequests('GET', '/api/files')).toHaveLength(0)
  })

  it('hides the navigate-up item when a remote browser lands on the filesystem root', async () => {
    renderWithProviders(
      <FileBrowser basePath={BASE_PATH} initialSelectedFile="/" serverId={SERVER_ID} embedded />,
      renderOptions(remoteRoutes({
        '': [{ path: 'README.md', type: 'file' }],
      })),
    )

    expect(await screen.findByText('README.md')).toBeInTheDocument()
    expect(screen.queryByText('..')).not.toBeInTheDocument()
  })

  it('opens a remote file read-only in compact preview mode', async () => {
    const { fetchFake } = renderWithProviders(
      <FileBrowser basePath={BASE_PATH} serverId={SERVER_ID} embedded compact />,
      renderOptions(remoteRoutes(
        {
          '': [{ path: 'src/', type: 'directory' }],
          src: [{ path: 'src/app.ts', type: 'file' }],
        },
        { 'src/app.ts': 'export const app = true' },
      )),
    )

    fireEvent.click(await screen.findByText('src'))
    fireEvent.click(await screen.findByText('app.ts'))

    expect(await screen.findByText('export const app = true')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByPlaceholderText('Search')).not.toBeInTheDocument())
    expect(screen.getByTitle('Close preview')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit file' })).not.toBeInTheDocument()

    const readRequests = fetchFake.findRequests('GET', READ_PATH)
    expect(readRequests).toHaveLength(1)
    expect(readRequests[0].path).toBe(`${PREFIX}/api/fs/read/src/app.ts`)
    expect(readRequests[0].searchParams.get('location[directory]')).toBe(BASE_PATH)
    expect(fetchFake.findRequests('GET', '/api/files')).toHaveLength(0)

    fireEvent.click(screen.getByTitle('Close preview'))
    await waitFor(() => expect(screen.getByPlaceholderText('Search')).toBeInTheDocument())
  })
})

describe('FileBrowserSheet remote mode', () => {
  it('shows repo-relative display paths and hides the local zip download menu', async () => {
    renderWithProviders(
      <FileBrowserSheet
        isOpen
        onClose={vi.fn()}
        basePath={BASE_PATH}
        serverId={SERVER_ID}
        repoId={1}
        repoName="app"
      />,
      renderOptions(remoteRoutes({
        '': [
          { path: 'src/', type: 'directory' },
          { path: 'README.md', type: 'file' },
        ],
        src: [{ path: 'src/app.ts', type: 'file' }],
      })),
    )

    const sheet = screen.getByTestId('file-browser-sheet')
    expect(await screen.findByText('src')).toBeInTheDocument()
    await waitFor(() => expect(within(sheet).getByTitle('/')).toBeInTheDocument())
    expect(sheet.querySelector('.lucide-download')).toBeNull()

    fireEvent.click(screen.getByText('src'))

    expect(await screen.findByText('app.ts')).toBeInTheDocument()
    await waitFor(() => expect(within(sheet).getByTitle('/src')).toBeInTheDocument())
  })
})
