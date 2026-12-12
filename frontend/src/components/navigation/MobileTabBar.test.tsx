import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MobileTabBar } from './MobileTabBar'
import { installWindowSize } from '@/test/browserFakes'
import { renderWithProviders } from '@/test/render'
import { LocationCatcher } from '@/test/test-components'

interface RenderOptions {
  mobile?: boolean
}

function renderTabBar(route = '/repos/123/schedules', options: RenderOptions = {}) {
  installWindowSize(options.mobile === false ? 1024 : 500)
  const capturedSearch = { current: '' }
  const result = renderWithProviders(
    <>
      <MobileTabBar />
      <LocationCatcher capturedSearch={capturedSearch} />
    </>,
    {
      route,
      auth: false,
      theme: false,
      toaster: false,
    },
  )
  return { ...result, capturedSearch }
}

describe('MobileTabBar', () => {
  it('renders nothing when the viewport is not mobile', () => {
    const { container } = renderTabBar('/repos/123/schedules', { mobile: false })

    expect(container.firstChild).toBeNull()
  })

  it.each(['/', '/repos/123', '/schedules', '/repos/123/sessions/abc', '/servers/srv_kitchen/projects'])(
    'renders nothing on %s',
    (route) => {
      const { container } = renderTabBar(route)

      expect(container.firstChild).toBeNull()
    },
  )

  it.each(['?mobileTab=drawer', '?mobileTab=catchup'])(
    'renders nothing while the mobile overlay owns the screen (%s)',
    (search) => {
      const { container } = renderTabBar(`/repos/123/schedules${search}`)

      expect(container.firstChild).toBeNull()
    },
  )

  it('renders the schedule tabs on the repo schedules path', () => {
    renderTabBar('/repos/123/schedules')

    expect(screen.getByText('Jobs')).toBeInTheDocument()
    expect(screen.getByText('Detail')).toBeInTheDocument()
    expect(screen.getByText('Runs')).toBeInTheDocument()
    expect(screen.queryByText('Sessions')).not.toBeInTheDocument()
    expect(screen.queryByText('More')).not.toBeInTheDocument()
  })

  it('wraps the schedule tabs in a Schedule navigation landmark with the current tab marked', () => {
    renderTabBar('/repos/123/schedules')

    const nav = screen.getByRole('navigation', { name: 'Schedule navigation' })
    const jobs = screen.getByRole('button', { name: 'Jobs' })
    expect(nav).toContainElement(jobs)
    expect(jobs).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: 'Runs' })).not.toHaveAttribute('aria-current')
  })

  it('marks the tab from the scheduleTab search param', () => {
    renderTabBar('/repos/123/schedules?scheduleTab=detail')

    expect(screen.getByRole('button', { name: 'Detail' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: 'Jobs' })).not.toHaveAttribute('aria-current')
  })

  it('switches the schedule tab through the URL', async () => {
    const user = userEvent.setup()
    const { capturedSearch } = renderTabBar('/repos/123/schedules')

    await user.click(screen.getByRole('button', { name: 'Runs' }))

    await waitFor(() => expect(capturedSearch.current).toContain('scheduleTab=runs'))
    expect(screen.getByRole('button', { name: 'Runs' })).toHaveAttribute('aria-current', 'true')
  })
})
