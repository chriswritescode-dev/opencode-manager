import { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { OpenCodeServer, UsageFilterOption } from '@opencode-manager/shared/schemas'
import { installWindowSize } from '@/test/browserFakes'
import { UsageFilter, type UsageFilterProps } from './UsageFilter'
import {
  EMPTY_USAGE_FILTER,
  hasActiveUsageFilter,
  isModelChecked,
  isProviderChecked,
  providerCheckState,
  toggleModelSelection,
  toggleProviderSelection,
  type UsageFilterSelection,
} from './usageFilterState'

const anthropicOption: UsageFilterOption = {
  providerId: 'anthropic',
  name: 'Anthropic',
  models: [
    { modelId: 'sonnet', name: 'Claude Sonnet' },
    { modelId: 'opus', name: 'Claude Opus' },
  ],
}

const openaiOption: UsageFilterOption = {
  providerId: 'openai',
  name: 'OpenAI',
  models: [{ modelId: 'gpt-5', name: 'GPT-5' }],
}

const filterOptions: UsageFilterOption[] = [anthropicOption, openaiOption]

function makeServer(overrides: Partial<OpenCodeServer> = {}): OpenCodeServer {
  return {
    id: 'srv_1',
    name: 'Remote One',
    baseUrl: 'http://localhost:4096',
    username: 'opencode',
    enabled: true,
    hasPassword: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

function FilterHarness({
  initialFilter = EMPTY_USAGE_FILTER,
  initialServer = 'all',
  options = filterOptions,
  enabledLinkedServers = [],
  onFilterChange,
  onServerChange,
}: {
  initialFilter?: UsageFilterSelection
  initialServer?: string
  options?: readonly UsageFilterOption[]
  enabledLinkedServers?: readonly OpenCodeServer[]
  onFilterChange?: (filter: UsageFilterSelection) => void
  onServerChange?: (serverId: string) => void
}) {
  const [filter, setFilter] = useState<UsageFilterSelection>(initialFilter)
  const [serverSelection, setServerSelection] = useState(initialServer)
  const handleFilterChange: UsageFilterProps['onFilterChange'] = (next) => {
    setFilter(next)
    onFilterChange?.(next)
  }
  const handleServerChange: UsageFilterProps['onServerChange'] = (next) => {
    setServerSelection(next)
    onServerChange?.(next)
  }
  return (
    <UsageFilter
      filter={filter}
      onFilterChange={handleFilterChange}
      filterOptions={options}
      serverSelection={serverSelection}
      onServerChange={handleServerChange}
      enabledLinkedServers={enabledLinkedServers}
    />
  )
}

describe('usageFilterState', () => {
  it('reports whether any filter is active', () => {
    expect(hasActiveUsageFilter(EMPTY_USAGE_FILTER)).toBe(false)
    expect(hasActiveUsageFilter({ providers: ['anthropic'], models: [] })).toBe(true)
    expect(hasActiveUsageFilter({ providers: [], models: [{ providerID: 'anthropic', id: 'sonnet' }] })).toBe(true)
  })

  it('checks a provider by selecting it and covering all its models', () => {
    const selection = toggleProviderSelection(EMPTY_USAGE_FILTER, anthropicOption)

    expect(selection).toEqual({ providers: ['anthropic'], models: [] })
    expect(isProviderChecked(selection, anthropicOption)).toBe(true)
    expect(providerCheckState(selection, anthropicOption)).toBe(true)
    expect(isModelChecked(selection, 'anthropic', 'sonnet')).toBe(true)
    expect(isModelChecked(selection, 'anthropic', 'opus')).toBe(true)
  })

  it('keeps other models when unchecking one model of a fully checked provider', () => {
    const allChecked = toggleProviderSelection(EMPTY_USAGE_FILTER, anthropicOption)
    const selection = toggleModelSelection(allChecked, anthropicOption, 'opus')

    expect(selection).toEqual({
      providers: [],
      models: [{ providerID: 'anthropic', id: 'sonnet' }],
    })
    expect(isProviderChecked(selection, anthropicOption)).toBe(false)
    expect(providerCheckState(selection, anthropicOption)).toBe('indeterminate')
    expect(isModelChecked(selection, 'anthropic', 'sonnet')).toBe(true)
    expect(isModelChecked(selection, 'anthropic', 'opus')).toBe(false)
    expect(allChecked).toEqual({ providers: ['anthropic'], models: [] })
  })

  it('collapses to a checked provider when the last model is selected', () => {
    const partial: UsageFilterSelection = {
      providers: [],
      models: [{ providerID: 'anthropic', id: 'sonnet' }],
    }
    const selection = toggleModelSelection(partial, anthropicOption, 'opus')

    expect(selection).toEqual({ providers: ['anthropic'], models: [] })
    expect(providerCheckState(selection, anthropicOption)).toBe(true)
    expect(partial).toEqual({ providers: [], models: [{ providerID: 'anthropic', id: 'sonnet' }] })
  })

  it('toggles a provider off, clearing its models and keeping other selections sorted', () => {
    const initial: UsageFilterSelection = {
      providers: ['openai'],
      models: [{ providerID: 'anthropic', id: 'sonnet' }],
    }
    const checked = toggleProviderSelection(initial, anthropicOption)
    expect(checked).toEqual({ providers: ['anthropic', 'openai'], models: [] })

    const unchecked = toggleProviderSelection(checked, anthropicOption)
    expect(unchecked).toEqual({ providers: ['openai'], models: [] })
    expect(providerCheckState(unchecked, anthropicOption)).toBe(false)

    const allModelsSelected: UsageFilterSelection = {
      providers: [],
      models: [
        { providerID: 'anthropic', id: 'opus' },
        { providerID: 'anthropic', id: 'sonnet' },
      ],
    }
    expect(toggleProviderSelection(allModelsSelected, anthropicOption)).toEqual({
      providers: [],
      models: [],
    })
  })
})

describe('UsageFilter', () => {
  it('opens the desktop popover, orders server rows, and updates the server selection', async () => {
    installWindowSize(1024)
    const user = userEvent.setup()
    const onServerChange = vi.fn()
    render(
      <FilterHarness
        enabledLinkedServers={[
          makeServer({ id: 'srv_1', name: 'Remote One' }),
          makeServer({ id: 'srv_2', name: 'Remote Two' }),
        ]}
        onServerChange={onServerChange}
      />,
    )

    const trigger = screen.getByRole('button', { name: 'Filter usage' })
    expect(trigger).toHaveAttribute('title', 'Filter usage')
    expect(trigger.querySelector('.bg-highlight')).toBeNull()

    await user.click(trigger)
    expect(await screen.findByText('Server')).toBeInTheDocument()

    const serverRows = Array.from(document.querySelectorAll('[data-usage-server-list] button'))
    expect(serverRows.map((row) => row.textContent)).toEqual([
      'All servers',
      'OC Manager',
      'Remote One',
      'Remote Two',
    ])

    const allServers = screen.getByRole('button', { name: 'All servers' })
    const localServer = screen.getByRole('button', { name: 'OC Manager' })
    const linkedOne = screen.getByRole('button', { name: 'Remote One' })
    const linkedTwo = screen.getByRole('button', { name: 'Remote Two' })
    expect(allServers).toHaveAttribute('aria-pressed', 'true')
    expect(localServer).toHaveAttribute('aria-pressed', 'false')
    expect(linkedOne).toHaveAttribute('aria-pressed', 'false')

    await user.click(localServer)
    expect(onServerChange).toHaveBeenLastCalledWith('local')
    expect(localServer).toHaveAttribute('aria-pressed', 'true')
    expect(allServers).toHaveAttribute('aria-pressed', 'false')

    await user.click(linkedTwo)
    expect(onServerChange).toHaveBeenLastCalledWith('srv_2')
    expect(linkedTwo).toHaveAttribute('aria-pressed', 'true')
    expect(linkedOne).toHaveAttribute('aria-pressed', 'false')

    await user.click(allServers)
    expect(onServerChange).toHaveBeenLastCalledWith('all')
    expect(allServers).toHaveAttribute('aria-pressed', 'true')
  })

  it('toggles provider and model filters, shows the active trigger state, and resets only the filter', async () => {
    installWindowSize(1024)
    const user = userEvent.setup()
    const onFilterChange = vi.fn()
    const onServerChange = vi.fn()
    render(<FilterHarness onFilterChange={onFilterChange} onServerChange={onServerChange} />)

    await user.click(screen.getByRole('button', { name: 'Filter usage' }))
    await screen.findByText('Providers and models')
    expect(screen.queryByText('Server')).not.toBeInTheDocument()
    expect(screen.queryByText('All servers')).not.toBeInTheDocument()

    await user.click(screen.getByText('Anthropic'))
    expect(onFilterChange).toHaveBeenLastCalledWith({ providers: ['anthropic'], models: [] })
    expect(screen.getByRole('checkbox', { name: 'Anthropic' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Claude Sonnet' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Claude Opus' })).toBeChecked()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Anthropic' })).not.toBeInTheDocument())
    const activeTrigger = screen.getByRole('button', { name: 'Filter usage, active' })
    expect(activeTrigger).toHaveAttribute('title', 'Filter usage, active')
    expect(activeTrigger.querySelector('.bg-highlight')).not.toBeNull()

    await user.click(activeTrigger)
    await screen.findByText('Providers and models')
    await user.click(screen.getByRole('checkbox', { name: 'Claude Opus' }))
    expect(onFilterChange).toHaveBeenLastCalledWith({
      providers: [],
      models: [{ providerID: 'anthropic', id: 'sonnet' }],
    })
    expect(screen.getByRole('checkbox', { name: 'Anthropic' })).toHaveAttribute('aria-checked', 'mixed')
    expect(screen.getByRole('checkbox', { name: 'Claude Opus' })).not.toBeChecked()

    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(onFilterChange).toHaveBeenLastCalledWith(EMPTY_USAGE_FILTER)
    expect(onServerChange).not.toHaveBeenCalled()
    expect(screen.getByRole('checkbox', { name: 'Anthropic' })).not.toBeChecked()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Anthropic' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Filter usage' })).toBeInTheDocument()
  })

  it('opens a mobile bottom sheet with a header, 44px controls, and a working close button', async () => {
    installWindowSize(500)
    const user = userEvent.setup()
    render(
      <FilterHarness
        enabledLinkedServers={[makeServer({ id: 'srv_1', name: 'Remote One' })]}
      />,
    )

    const trigger = screen.getByRole('button', { name: 'Filter usage' })
    expect(trigger).toHaveClass('size-11')

    await user.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: 'Filter usage' })
    expect(dialog).toHaveClass('h-[85dvh]')
    const headings = screen.getAllByRole('heading', { name: 'Filter usage' })
    expect(headings.some((heading) => !heading.classList.contains('sr-only'))).toBe(true)

    const closeButton = screen.getByRole('button', { name: 'Close' })
    expect(closeButton).toHaveClass('size-11')
    expect(screen.getByRole('button', { name: 'All servers' })).toHaveClass('min-h-11')
    expect(screen.getByText('Anthropic').closest('label')).toHaveClass('min-h-11')
    expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument()

    await user.click(closeButton)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Filter usage' })).not.toBeInTheDocument())
  })
})
