import type { ComponentProps } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { buildServerDirectoryKey } from '@opencode-manager/shared/schemas'
import { ModelPicker } from './ModelPicker'
import { useModelStore, locationAgentKey } from '@/stores/modelStore'
import { installElementScrollMetrics } from '@/test/browserFakes'
import { renderWithProviders } from '@/test/render'
import type { FetchRoute } from '@/test/fetchFake'

type ModelPickerTestProps = ComponentProps<typeof ModelPicker>

interface Selection {
  providerID: string
  modelID: string
}

interface CatalogModel {
  id: string
  providerID: string
  name: string
  contextLimit?: number
  released?: number
}

interface CatalogProvider {
  id: string
  name: string
  activation?: 'auto' | 'enabled' | 'disabled'
}

interface QuickState {
  favorite?: Selection[]
  recent?: Selection[]
  model?: Selection
  defaultModel?: Selection
  providers?: CatalogProvider[]
  models?: CatalogModel[]
}

const defaultProviders: CatalogProvider[] = [
  { id: 'opencode-go', name: 'OpenCode Go' },
  { id: 'opencode', name: 'OpenCode' },
  { id: 'anthropic', name: 'Anthropic' },
  { id: 'openai', name: 'OpenAI' },
]

const defaultModels: CatalogModel[] = [
  { id: 'go-1', providerID: 'opencode-go', name: 'Go Model One' },
  { id: 'zen-1', providerID: 'opencode', name: 'Zen One' },
  { id: 'claude-sonnet-4', providerID: 'anthropic', name: 'Claude Sonnet 4', contextLimit: 200000, released: 2 },
  { id: 'claude-opus-5-5-fast', providerID: 'anthropic', name: 'Claude Opus 5.5', contextLimit: 1000000, released: 1 },
  { id: 'gpt-5', providerID: 'openai', name: 'GPT-5' },
]

const modelDirectoryKey = locationAgentKey(buildServerDirectoryKey(LOCAL_OPENCODE_SERVER_ID, ''), undefined)

const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })
})

afterAll(() => {
  if (originalClientHeight) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight)
    return
  }
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
})

function rawModel(model: CatalogModel) {
  return {
    id: model.id,
    modelID: model.id,
    providerID: model.providerID,
    name: model.name,
    capabilities: {},
    enabled: true,
    status: 'active',
    limit: { context: model.contextLimit ?? 200000, output: 8192 },
    time: { released: model.released ?? 1 },
    cost: [{ input: 3, output: 15 }],
    variants: [],
  }
}

function selectionRoutes(state: QuickState): FetchRoute[] {
  return [
    {
      method: 'GET',
      path: '/api/opencode/api/provider',
      respond: () => ({ json: { data: state.providers ?? defaultProviders } }),
    },
    {
      method: 'GET',
      path: '/api/opencode/api/model',
      respond: () => ({ json: { data: (state.models ?? defaultModels).map(rawModel) } }),
    },
    {
      method: 'GET',
      path: '/api/opencode/api/model/default',
      respond: () => ({ json: { data: state.defaultModel ?? null } }),
    },
    { method: 'GET', path: '/api/opencode/api/config', respond: () => ({ json: {} }) },
    {
      method: 'GET',
      path: '/api/providers/model-state',
      respond: () => ({
        json: { favorite: state.favorite ?? [], recent: state.recent ?? [], variant: {} },
      }),
    },
    {
      method: 'POST',
      path: '/api/providers/model-state',
      respond: () => ({ json: { favorite: state.favorite ?? [], recent: state.recent ?? [], variant: {} } }),
    },
  ]
}

async function renderModelPicker(props: Partial<ModelPickerTestProps> = {}, state: QuickState = {}) {
  if (state.model) useModelStore.setState({ newSessionPicks: { [modelDirectoryKey]: state.model } })
  const result = renderWithProviders(
    <ModelPicker active onBack={() => undefined} {...props} />,
    {
      auth: false,
      theme: false,
      toaster: false,
      fetchRoutes: selectionRoutes(state),
    },
  )
  await waitFor(() => expect(result.fetchFake.lastRequest('GET', '/api/opencode/api/model')).toBeDefined())
  await waitFor(() => expect(result.queryClient.isFetching()).toBe(0))

  return result
}

function selection(providerID: string, modelID: string): Selection {
  return { providerID, modelID }
}

function sectionFor(title: string) {
  const heading = screen.getByText(title)
  const section = heading.closest('section')
  if (!section) throw new Error(`No section for ${title}`)
  return section
}

function firstOf(name: string) {
  return screen.getAllByText(name)[0]
}

function isBefore(first: HTMLElement, second: HTMLElement) {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

const DARK_ONLY_CLASS = /text-white|bg-zinc-950|bg-white\/|border-white\//

function findDarkOnlyClassOffenders(root: HTMLElement) {
  return Array.from(root.querySelectorAll('*')).filter((element) =>
    DARK_ONLY_CLASS.test(element.getAttribute('class') ?? ''),
  )
}

function focusDetachedTextarea() {
  const textarea = document.createElement('textarea')
  document.body.appendChild(textarea)
  textarea.focus()
  return textarea
}

function providerModelList() {
  const lists = Array.from(document.querySelectorAll('.overflow-y-auto.px-3.pb-2'))
  const list = lists.find((element) => !element.classList.contains('pt-1'))
  if (!list) throw new Error('No provider model list found')
  return list
}

function lastModelStateRequest(fetchFake: Awaited<ReturnType<typeof renderModelPicker>>['fetchFake']) {
  return fetchFake.lastRequest('POST', '/api/providers/model-state')?.body
}

describe('ModelPicker theme tokens', () => {
  it('renders the quick view with theme tokens instead of dark-only classes', async () => {
    const { container } = await renderModelPicker()

    expect(findDarkOnlyClassOffenders(container)).toEqual([])

    const moreModels = screen.getByRole('button', { name: /More models/ })
    expect(moreModels).toHaveClass('text-foreground')
  })

  it('renders the provider view with theme tokens instead of dark-only classes', async () => {
    const user = userEvent.setup()
    const { container } = await renderModelPicker()

    await user.click(screen.getByRole('button', { name: /More models/ }))

    expect(findDarkOnlyClassOffenders(container)).toEqual([])
  })
})

describe('ModelPicker header', () => {
  it('places the More models icon button in the header and removes the quick list bottom safe gap', async () => {
    const { container } = await renderModelPicker()

    const heading = screen.getByRole('heading', { name: 'Model' })
    const header = heading.parentElement
    if (!header) throw new Error('No model picker header found')
    expect(within(header).getByRole('button', { name: 'More models' })).toHaveClass('h-9', 'w-9', 'text-foreground')

    const list = screen.getByRole('heading', { name: 'Models' }).closest('div.overflow-y-auto')
    expect(list).not.toBeNull()
    expect(list).toHaveClass('space-y-2.5', 'px-3', 'pb-2')
    expect(list).not.toHaveClass('pb-safe')
    expect(container.querySelector('.pb-safe')).toBeNull()
  })

  it('returns to the config panel from the quick list back arrow', async () => {
    const user = userEvent.setup()
    const onBack = vi.fn()
    await renderModelPicker({ onBack })

    await user.click(screen.getByRole('button', { name: 'Back to session config' }))

    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('walks back from a provider to the provider list and then to the quick list', async () => {
    const user = userEvent.setup()
    await renderModelPicker()

    await user.click(screen.getByRole('button', { name: /More models/ }))
    await user.click(screen.getAllByRole('button', { name: /Anthropic 2 models/ })[0])
    expect(screen.getAllByText('Claude Sonnet 4').length).toBeGreaterThan(0)

    await user.click(screen.getByRole('button', { name: 'Back to quick models' }))
    expect(screen.getByRole('button', { name: /Anthropic 2 models/ })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Back to quick models' }))
    expect(screen.getByRole('button', { name: /More models/ })).toBeInTheDocument()
  })
})

describe('ModelPicker quick view', () => {
  it('lists every valid favorite in catalog order', async () => {
    await renderModelPicker({}, { favorite: [selection('anthropic', 'claude-sonnet-4'), selection('openai', 'gpt-5')] })

    const section = sectionFor('Favorites')
    expect(section.textContent).toContain('Claude Sonnet 4')
    expect(section.textContent).toContain('GPT-5')
    expect(section.textContent!.indexOf('Claude Sonnet 4')).toBeLessThan(section.textContent!.indexOf('GPT-5'))
  })

  it('keeps a favorite listed when it is also the default model', async () => {
    await renderModelPicker(
      {},
      {
        favorite: [selection('anthropic', 'claude-sonnet-4'), selection('openai', 'gpt-5')],
        defaultModel: selection('openai', 'gpt-5'),
      },
    )

    const section = sectionFor('Favorites')
    expect(section.textContent).toContain('Claude Sonnet 4')
    expect(section.textContent).toContain('GPT-5')
  })

  it('lists the valid recents that are not favorites', async () => {
    await renderModelPicker(
      {},
      {
        favorite: [selection('anthropic', 'claude-sonnet-4')],
        recent: [selection('anthropic', 'claude-sonnet-4'), selection('openai', 'gpt-5')],
      },
    )

    const section = sectionFor('Recent')
    expect(section.textContent).toContain('GPT-5')
    expect(section.textContent).not.toContain('Claude Sonnet 4')
  })

  it('keeps the active model listed with its check mark', async () => {
    await renderModelPicker(
      {},
      {
        favorite: [selection('anthropic', 'claude-sonnet-4')],
        model: selection('anthropic', 'claude-sonnet-4'),
      },
    )

    const section = sectionFor('Favorites')
    expect(section.textContent).toContain('Claude Sonnet 4')
    expect(section.querySelector('.text-highlight')).not.toBeNull()
  })

  it('shows the first catalog models under Models when there are no favorites or recents', async () => {
    await renderModelPicker()

    const section = sectionFor('Models')
    expect(section.textContent).toContain('Go Model One')
    expect(section.textContent).toContain('Zen One')
    expect(section.textContent).toContain('Claude Sonnet 4')
    expect(section.textContent).not.toContain('GPT-5')
  })

  it('writes the favorite and remove-recent changes to the server', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderModelPicker(
      {},
      {
        favorite: [selection('anthropic', 'claude-sonnet-4')],
        recent: [selection('openai', 'gpt-5')],
      },
    )

    await user.click(screen.getByRole('button', { name: 'Remove from favorites' }))
    await waitFor(() =>
      expect(fetchFake.lastRequest('POST', '/api/providers/model-state')?.body).toEqual({
        favorite: selection('anthropic', 'claude-sonnet-4'),
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Remove from recent' }))
    await waitFor(() =>
      expect(fetchFake.lastRequest('POST', '/api/providers/model-state')?.body).toEqual({
        removeRecent: selection('openai', 'gpt-5'),
      }),
    )
  })
})

describe('ModelPicker more models', () => {
  it('lists providers in catalog order', async () => {
    const user = userEvent.setup()
    await renderModelPicker()

    await user.click(screen.getByRole('button', { name: /More models/ }))

    const labels = ['OpenCode Go', 'OpenCode', 'Anthropic', 'OpenAI'].map(firstOf)
    for (let index = 1; index < labels.length; index += 1) {
      expect(isBefore(labels[index - 1], labels[index])).toBe(true)
    }
  })

  it('keeps a favorite visible in its provider list and count', async () => {
    const user = userEvent.setup()
    await renderModelPicker({}, { favorite: [selection('openai', 'gpt-5')] })

    await user.click(screen.getByRole('button', { name: /More models/ }))

    const providerButton = screen.getAllByRole('button', { name: /OpenAI 1 model/ })[0]
    expect(providerButton).toBeInTheDocument()

    await user.click(providerButton)

    expect(screen.getAllByText('GPT-5').length).toBeGreaterThan(0)
  })

  it('searches into one flat list with favorites first', async () => {
    const user = userEvent.setup()
    await renderModelPicker({}, { favorite: [selection('openai', 'gpt-5')] })

    await user.click(screen.getByRole('button', { name: /More models/ }))
    await user.type(screen.getByPlaceholderText('Search models...'), '5')

    const favorite = (await screen.findAllByText('GPT-5'))[0]
    const other = screen.getAllByText('Claude Opus 5.5')[0]

    expect(screen.getAllByText('GPT-5')).toHaveLength(1)
    expect(isBefore(favorite, other)).toBe(true)
  })

  it('scopes the search to the selected provider', async () => {
    const user = userEvent.setup()
    await renderModelPicker()

    await user.click(screen.getByRole('button', { name: /More models/ }))
    await user.click(screen.getAllByRole('button', { name: /Anthropic 2 models/ })[0])
    await user.type(screen.getByPlaceholderText('Search models...'), '5')

    expect((await screen.findAllByText('Claude Opus 5.5')).length).toBeGreaterThan(0)
    expect(screen.queryByText('GPT-5')).not.toBeInTheDocument()
  })

  it('selects a model, records it as recent and notifies the panel', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const { fetchFake } = await renderModelPicker({ onSelect }, { favorite: [selection('anthropic', 'claude-sonnet-4')] })

    const section = sectionFor('Favorites')
    await user.click(within(section).getByRole('button', { name: /Claude Sonnet 4/ }))

    expect(lastModelStateRequest(fetchFake)).toEqual({
      recent: selection('anthropic', 'claude-sonnet-4'),
    })
    expect(onSelect).toHaveBeenCalledTimes(1)
  })
})

describe('ModelPicker keyboard navigation', () => {
  it('moves the active quick row with ArrowDown and selects it with Enter', async () => {
    const { fetchFake } = await renderModelPicker({}, { model: selection('opencode-go', 'go-1') })

    const textarea = focusDetachedTextarea()

    expect(fireEvent.keyDown(textarea, { key: 'ArrowDown' })).toBe(false)
    expect(fireEvent.keyDown(textarea, { key: 'Enter' })).toBe(false)

    await waitFor(() =>
      expect(lastModelStateRequest(fetchFake)).toEqual({ recent: selection('opencode', 'zen-1') }),
    )
  })

  it('clamps at the first quick row and jumps to the last with End', async () => {
    const { fetchFake } = await renderModelPicker({}, { model: selection('opencode-go', 'go-1') })

    fireEvent.keyDown(document.body, { key: 'ArrowUp' })
    fireEvent.keyDown(document.body, { key: 'Enter' })
    await waitFor(() =>
      expect(lastModelStateRequest(fetchFake)).toEqual({ recent: selection('opencode-go', 'go-1') }),
    )

    fetchFake.reset()

    fireEvent.keyDown(document.body, { key: 'End' })
    fireEvent.keyDown(document.body, { key: 'Enter' })
    await waitFor(() =>
      expect(lastModelStateRequest(fetchFake)).toEqual({ recent: selection('anthropic', 'claude-sonnet-4') }),
    )
  })

  it('navigates the search results with the arrow keys and Enter', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderModelPicker()

    await user.click(screen.getByRole('button', { name: /More models/ }))
    const searchInput = screen.getByPlaceholderText('Search models...')
    await user.type(searchInput, '5')

    await screen.findAllByText('Claude Opus 5.5')

    expect(fireEvent.keyDown(searchInput, { key: 'ArrowDown' })).toBe(false)
    expect(fireEvent.keyDown(searchInput, { key: 'Enter' })).toBe(false)

    await waitFor(() => expect(lastModelStateRequest(fetchFake)).toEqual({ recent: selection('openai', 'gpt-5') }))
  })

  it('does not select a model when Enter is pressed on a row button', async () => {
    const { fetchFake } = await renderModelPicker({}, { favorite: [selection('anthropic', 'claude-sonnet-4')] })

    const star = screen.getByRole('button', { name: /favorites/ })
    star.focus()

    fireEvent.keyDown(star, { key: 'Enter' })

    expect(lastModelStateRequest(fetchFake)).toBeUndefined()
  })

  it('does not intercept arrow keys while inactive', async () => {
    renderWithProviders(<ModelPicker active={false} onBack={() => undefined} />, {
      auth: false,
      theme: false,
      toaster: false,
      fetchRoutes: selectionRoutes({}),
    })

    const textarea = focusDetachedTextarea()

    expect(fireEvent.keyDown(textarea, { key: 'ArrowDown' })).toBe(true)
  })

  it('ignores keyboard navigation while the provider list hides the models', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderModelPicker()

    await user.click(screen.getByRole('button', { name: /More models/ }))

    const textarea = focusDetachedTextarea()

    expect(fireEvent.keyDown(textarea, { key: 'ArrowDown' })).toBe(true)
    expect(fireEvent.keyDown(textarea, { key: 'Enter' })).toBe(true)

    expect(lastModelStateRequest(fetchFake)).toBeUndefined()
  })

  it('navigates the provider models after drilling into a provider', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderModelPicker()

    await user.click(screen.getByRole('button', { name: /More models/ }))
    await user.click(screen.getAllByRole('button', { name: /Anthropic 2 models/ })[0])

    const textarea = focusDetachedTextarea()

    expect(fireEvent.keyDown(textarea, { key: 'ArrowDown' })).toBe(false)
    expect(fireEvent.keyDown(textarea, { key: 'Enter' })).toBe(false)

    await waitFor(() =>
      expect(lastModelStateRequest(fetchFake)).toEqual({
        recent: selection('anthropic', 'claude-opus-5-5-fast'),
      }),
    )
  })

  it('ignores keydown events while an IME composition is active', async () => {
    const { fetchFake } = await renderModelPicker({}, { model: selection('opencode-go', 'go-1') })

    const textarea = focusDetachedTextarea()

    expect(fireEvent.keyDown(textarea, { key: 'ArrowDown', isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true })).toBe(true)

    expect(lastModelStateRequest(fetchFake)).toBeUndefined()
  })

  it('does not select while the deferred search query is still catching up', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderModelPicker()

    await user.click(screen.getByRole('button', { name: /More models/ }))

    const searchInput = screen.getByPlaceholderText('Search models...')
    act(() => {
      fireEvent.change(searchInput, { target: { value: '5' } })
      fireEvent.keyDown(searchInput, { key: 'Enter' })
    })

    expect(lastModelStateRequest(fetchFake)).toBeUndefined()
  })

  it('scrolls the provider model list to follow the active row', async () => {
    const user = userEvent.setup()
    const scrollFake = installElementScrollMetrics({ clientHeight: 60 })
    await renderModelPicker()

    await user.click(screen.getByRole('button', { name: /More models/ }))
    await user.click(screen.getAllByRole('button', { name: /Anthropic 2 models/ })[0])

    const list = providerModelList()
    expect(scrollFake.getScrollTop(list)).toBe(0)

    const textarea = focusDetachedTextarea()
    fireEvent.keyDown(textarea, { key: 'ArrowDown' })

    expect(scrollFake.getScrollTop(list)).toBe(44)
  })
})

describe('ModelPicker model descriptions', () => {
  it('formats the context limit like the context strip', async () => {
    await renderModelPicker({}, { favorite: [selection('anthropic', 'claude-sonnet-4')] })

    expect(screen.getByText('Anthropic · 200k context')).toBeInTheDocument()
  })

  it('formats million-token limits without a trailing decimal', async () => {
    await renderModelPicker({}, { favorite: [selection('anthropic', 'claude-opus-5-5-fast')] })

    expect(screen.getByText('Anthropic · 1M context')).toBeInTheDocument()
  })
})
