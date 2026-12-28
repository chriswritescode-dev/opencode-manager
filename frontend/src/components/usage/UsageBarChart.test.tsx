import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { UsageBucket, UsageProvider } from '@opencode-manager/shared/schemas'
import type { UsageMetric } from '@/hooks/useUsagePreferences'
import { makeUsageBucket, makeUsageProvider } from '@/test/fixtures/usage'
import { UsageBarChart } from './UsageBarChart'

const providers: UsageProvider[] = [
  makeUsageProvider({ providerId: 'anthropic', name: 'Anthropic' }),
  makeUsageProvider({ providerId: 'openai', name: 'OpenAI' }),
]

const baseBuckets: UsageBucket[] = [
  makeUsageBucket({
    start: Date.UTC(2026, 11, 21, 12, 0, 0),
    tokens: 1000,
    cost: 0.5,
    providers: [
      { providerId: 'anthropic', tokens: 700, cost: 0.3 },
      { providerId: 'openai', tokens: 300, cost: 0.2 },
    ],
  }),
  makeUsageBucket({
    start: Date.UTC(2026, 11, 21, 13, 0, 0),
    tokens: 2000,
    cost: 1,
    providers: [
      { providerId: 'anthropic', tokens: 1500, cost: 0.7 },
      { providerId: 'openai', tokens: 500, cost: 0.3 },
    ],
  }),
  makeUsageBucket({
    start: Date.UTC(2026, 11, 21, 14, 0, 0),
    tokens: 3012,
    cost: 1.5,
    providers: [
      { providerId: 'anthropic', tokens: 2000, cost: 1 },
      { providerId: 'openai', tokens: 1012, cost: 0.5 },
    ],
  }),
]

function renderChart(
  overrides: {
    buckets?: UsageBucket[]
    providers?: UsageProvider[]
    bucketUnit?: 'hour' | 'day'
    timezone?: string
    metric?: UsageMetric
  } = {},
) {
  return render(
    <UsageBarChart
      buckets={overrides.buckets ?? baseBuckets}
      providers={overrides.providers ?? providers}
      bucketUnit={overrides.bucketUnit ?? 'hour'}
      timezone={overrides.timezone ?? 'UTC'}
      metric={overrides.metric ?? 'tokens'}
    />,
  )
}

function barFill(index: number): HTMLElement {
  const bar = document.querySelector(`[data-usage-bar-index="${index}"]`)
  if (!(bar instanceof HTMLElement) || !(bar.firstElementChild instanceof HTMLElement)) {
    throw new Error(`Missing bar ${index}`)
  }
  return bar.firstElementChild
}

describe('UsageBarChart', () => {
  it('shows hourly labels, initial tooltip, and slider attributes for the last bucket', () => {
    renderChart()

    expect(screen.getByText('12 PM')).toBeInTheDocument()
    expect(screen.getByText('2 PM')).toBeInTheDocument()

    const tooltipText = '2 PM · 3k tokens · $1.50'
    expect(screen.getByText(tooltipText)).toBeInTheDocument()

    const slider = screen.getByRole('slider', { name: 'Usage chart' })
    expect(slider).toHaveAttribute('tabindex', '0')
    expect(slider).toHaveAttribute('aria-valuemin', '0')
    expect(slider).toHaveAttribute('aria-valuemax', '2')
    expect(slider).toHaveAttribute('aria-valuenow', '2')
    expect(slider).toHaveAttribute('aria-valuetext', tooltipText)
  })

  it('styles the tooltip box with popover surface tokens', () => {
    renderChart()

    expect(screen.getByText('2 PM · 3k tokens · $1.50')).toHaveClass(
      'bg-popover',
      'border-border',
      'shadow-md',
    )
  })

  it('selects bars on hover, pointer down, and click', async () => {
    const user = userEvent.setup()
    renderChart()

    const slider = screen.getByRole('slider', { name: 'Usage chart' })
    const firstBar = document.querySelector('[data-usage-bar-index="0"]')
    const secondBar = document.querySelector('[data-usage-bar-index="1"]')
    if (!(firstBar instanceof HTMLElement) || !(secondBar instanceof HTMLElement)) {
      throw new Error('Missing bars')
    }

    await user.hover(firstBar)
    expect(slider).toHaveAttribute('aria-valuenow', '0')
    expect(slider).toHaveAttribute('aria-valuetext', '12 PM · 1k tokens · $0.50')

    fireEvent.pointerDown(secondBar)
    expect(slider).toHaveAttribute('aria-valuenow', '1')
    expect(slider).toHaveAttribute('aria-valuetext', '1 PM · 2k tokens · $1.00')

    fireEvent.mouseOver(firstBar)
    expect(slider).toHaveAttribute('aria-valuenow', '0')

    fireEvent.click(secondBar)
    expect(slider).toHaveAttribute('aria-valuenow', '1')
    expect(screen.getByText('1 PM · 2k tokens · $1.00')).toBeInTheDocument()
  })

  it('moves selection with arrow keys, Home, and End', () => {
    renderChart()

    const slider = screen.getByRole('slider', { name: 'Usage chart' })

    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(slider).toHaveAttribute('aria-valuenow', '1')
    expect(slider).toHaveAttribute('aria-valuetext', '1 PM · 2k tokens · $1.00')

    fireEvent.keyDown(slider, { key: 'Home' })
    expect(slider).toHaveAttribute('aria-valuenow', '0')
    expect(slider).toHaveAttribute('aria-valuetext', '12 PM · 1k tokens · $0.50')

    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(slider).toHaveAttribute('aria-valuenow', '0')

    fireEvent.keyDown(slider, { key: 'End' })
    expect(slider).toHaveAttribute('aria-valuenow', '2')
    expect(slider).toHaveAttribute('aria-valuetext', '2 PM · 3k tokens · $1.50')

    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(slider).toHaveAttribute('aria-valuenow', '2')

    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(slider).toHaveAttribute('aria-valuenow', '2')
    expect(slider).toHaveAttribute('aria-valuetext', '2 PM · 3k tokens · $1.50')
  })

  it('scales bar heights by the active metric', () => {
    const buckets: UsageBucket[] = [
      makeUsageBucket({
        start: Date.UTC(2026, 11, 21, 12, 0, 0),
        tokens: 1000,
        cost: 1,
        providers: [{ providerId: 'anthropic', tokens: 1000, cost: 1 }],
      }),
      makeUsageBucket({
        start: Date.UTC(2026, 11, 21, 13, 0, 0),
        tokens: 500,
        cost: 4,
        providers: [{ providerId: 'anthropic', tokens: 500, cost: 4 }],
      }),
    ]

    const { rerender } = renderChart({ buckets, metric: 'tokens' })
    expect(barFill(0).style.height).toBe('100%')
    expect(barFill(1).style.height).toBe('50%')

    rerender(
      <UsageBarChart
        buckets={buckets}
        providers={providers}
        bucketUnit="hour"
        timezone="UTC"
        metric="cost"
      />,
    )
    expect(barFill(0).style.height).toBe('25%')
    expect(barFill(1).style.height).toBe('100%')
  })

  it('renders zero bars at 0% and non-zero bars at least 2%', () => {
    const buckets: UsageBucket[] = [
      makeUsageBucket({
        start: Date.UTC(2026, 11, 21, 12, 0, 0),
        tokens: 0,
        cost: 0,
        providers: [],
      }),
      makeUsageBucket({
        start: Date.UTC(2026, 11, 21, 13, 0, 0),
        tokens: 1,
        cost: 0,
        providers: [{ providerId: 'anthropic', tokens: 1, cost: 0 }],
      }),
      makeUsageBucket({
        start: Date.UTC(2026, 11, 21, 14, 0, 0),
        tokens: 1000,
        cost: 0,
        providers: [{ providerId: 'anthropic', tokens: 1000, cost: 0 }],
      }),
    ]

    renderChart({ buckets, metric: 'tokens' })
    expect(barFill(0).style.height).toBe('0%')
    expect(barFill(1).style.height).toBe('2%')
    expect(barFill(2).style.height).toBe('100%')
  })

  it('colors provider segments by rank and uses muted for unknown providers and remainder', () => {
    const rankProviders: UsageProvider[] = ['a', 'b', 'c', 'd'].map((providerId) =>
      makeUsageProvider({ providerId, name: providerId.toUpperCase() }),
    )
    const buckets: UsageBucket[] = [
      makeUsageBucket({
        start: Date.UTC(2026, 11, 21, 12, 0, 0),
        tokens: 100,
        cost: 0,
        providers: [
          { providerId: 'a', tokens: 10, cost: 0 },
          { providerId: 'b', tokens: 10, cost: 0 },
          { providerId: 'c', tokens: 10, cost: 0 },
          { providerId: 'd', tokens: 10, cost: 0 },
          { providerId: 'unknown', tokens: 10, cost: 0 },
        ],
      }),
    ]

    renderChart({ buckets, providers: rankProviders, metric: 'tokens' })
    const bar = document.querySelector('[data-usage-bar-index="0"]')
    if (!(bar instanceof HTMLElement)) {
      throw new Error('Missing bar')
    }
    const segments = Array.from(bar.querySelectorAll('[data-usage-bar-segment]'))
    expect(segments).toHaveLength(6)
    expect(segments[0]).toHaveClass('bg-highlight')
    expect(segments[1]).toHaveClass('bg-info')
    expect(segments[2]).toHaveClass('bg-success')
    expect(segments[3]).toHaveClass('bg-warning')
    expect(segments[4]).toHaveClass('bg-muted-foreground')
    expect(segments[5]).toHaveClass('bg-muted-foreground')
  })

  it('normalizes segment flexGrow values to the drawn total for sub-dollar cost buckets', () => {
    const buckets: UsageBucket[] = [
      makeUsageBucket({
        start: Date.UTC(2026, 11, 21, 12, 0, 0),
        tokens: 100,
        cost: 0.05,
        providers: [
          { providerId: 'anthropic', tokens: 60, cost: 0.03 },
          { providerId: 'openai', tokens: 20, cost: 0.01 },
        ],
      }),
    ]

    renderChart({ buckets, metric: 'cost' })
    const bar = document.querySelector('[data-usage-bar-index="0"]')
    if (!(bar instanceof HTMLElement)) {
      throw new Error('Missing bar')
    }
    const segments = Array.from(bar.querySelectorAll<HTMLElement>('[data-usage-bar-segment]'))
    const grows = segments.map((segment) => Number(segment.style.flexGrow))
    expect(grows).toHaveLength(3)
    expect(grows[0]).toBeCloseTo(0.6)
    expect(grows[1]).toBeCloseTo(0.2)
    expect(grows[2]).toBeCloseTo(0.2)
    expect(grows.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1)
  })

  it('uses tighter bar gaps when there are more than 31 buckets', () => {
    const makeBuckets = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        makeUsageBucket({
          start: Date.UTC(2026, 11, 1, 0, 0, 0) + index * 86_400_000,
          tokens: 1000,
          cost: 1,
          providers: [{ providerId: 'anthropic', tokens: 1000, cost: 1 }],
        }),
      )

    const { rerender } = renderChart({ buckets: makeBuckets(90), bucketUnit: 'day' })
    const slider = screen.getByRole('slider', { name: 'Usage chart' })
    expect(slider).toHaveClass('gap-px')
    expect(slider).not.toHaveClass('gap-1')

    rerender(
      <UsageBarChart
        buckets={makeBuckets(30)}
        providers={providers}
        bucketUnit="day"
        timezone="UTC"
        metric="tokens"
      />,
    )
    expect(slider).toHaveClass('gap-1')
  })
})
