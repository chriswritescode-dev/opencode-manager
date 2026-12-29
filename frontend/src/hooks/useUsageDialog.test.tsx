import { useEffect, useRef, useState } from 'react'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { renderHookWithRouter, renderHookWithRouterAndLocation } from '@/test/test-utils'
import { useUsageDialog } from './useUsageDialog'

describe('useUsageDialog', () => {
  it('is closed by default', () => {
    const { result } = renderHookWithRouter(() => useUsageDialog())
    expect(result.current.isOpen).toBe(false)
  })

  it('reads open state from the URL', () => {
    const { result } = renderHookWithRouter(() => useUsageDialog(), ['/?usage=open'])
    expect(result.current.isOpen).toBe(true)
  })

  it('open sets usage=open and clears mobileTab', () => {
    const { result, capturedSearch } = renderHookWithRouterAndLocation(
      () => useUsageDialog(),
      ['/?mobileTab=more'],
    )
    expect(result.current.isOpen).toBe(false)

    act(() => { result.current.open() })

    expect(result.current.isOpen).toBe(true)
    expect(capturedSearch.current).toBe('?usage=open')
  })

  it('close removes usage and preserves other params', () => {
    const { result, capturedSearch } = renderHookWithRouterAndLocation(
      () => useUsageDialog(),
      ['/?usage=open&keep=1'],
    )
    expect(result.current.isOpen).toBe(true)

    act(() => { result.current.close() })

    expect(result.current.isOpen).toBe(false)
    expect(capturedSearch.current).toBe('?keep=1')
  })

  describe('history entries', () => {
    function UsageHarness() {
      const { isOpen, open, close } = useUsageDialog()
      const location = useLocation()
      const navigate = useNavigate()

      return (
        <div>
          <span data-testid="dialog-state">{isOpen ? 'open' : 'closed'}</span>
          <span data-testid="pathname">{location.pathname}</span>
          <button onClick={open}>open</button>
          <button onClick={close}>close</button>
          <button onClick={() => navigate(-1)}>back</button>
        </div>
      )
    }

    it('open pushes so navigate(-1) closes usage', () => {
      function Harness() {
        const { isOpen, open } = useUsageDialog()
        const navigate = useNavigate()
        const [step, setStep] = useState<'start' | 'opened' | 'back'>('start')
        const handled = useRef(false)

        useEffect(() => {
          if (handled.current) return
          if (step === 'opened') {
            handled.current = true
            open()
          } else if (step === 'back') {
            handled.current = true
            navigate(-1)
          }
        }, [step, open, navigate])

        return (
          <div>
            <span data-testid="dialog-state">{isOpen ? 'open' : 'closed'}</span>
            <button onClick={() => { handled.current = false; setStep('opened') }}>
              open
            </button>
            <button onClick={() => { handled.current = false; setStep('back') }}>
              back
            </button>
          </div>
        )
      }

      render(
        <MemoryRouter initialEntries={['/']}>
          <Harness />
        </MemoryRouter>,
      )

      expect(screen.getByTestId('dialog-state').textContent).toBe('closed')

      act(() => { screen.getByText('open').click() })
      expect(screen.getByTestId('dialog-state').textContent).toBe('open')

      act(() => { screen.getByText('back').click() })
      expect(screen.getByTestId('dialog-state').textContent).toBe('closed')
    })

    it('closing usage the app opened goes back instead of leaving a dead history entry', () => {
      render(
        <MemoryRouter initialEntries={['/repos/2', '/']} initialIndex={1}>
          <UsageHarness />
        </MemoryRouter>,
      )

      act(() => { screen.getByText('open').click() })
      expect(screen.getByTestId('dialog-state').textContent).toBe('open')

      act(() => { screen.getByText('close').click() })
      expect(screen.getByTestId('dialog-state').textContent).toBe('closed')
      expect(screen.getByTestId('pathname').textContent).toBe('/')

      act(() => { screen.getByText('back').click() })
      expect(screen.getByTestId('pathname').textContent).toBe('/repos/2')
    })

    it('closing deep-linked usage replaces the entry instead of leaving the route', () => {
      render(
        <MemoryRouter initialEntries={['/repos/2', '/?usage=open']} initialIndex={1}>
          <UsageHarness />
        </MemoryRouter>,
      )

      expect(screen.getByTestId('dialog-state').textContent).toBe('open')

      act(() => { screen.getByText('close').click() })
      expect(screen.getByTestId('dialog-state').textContent).toBe('closed')
      expect(screen.getByTestId('pathname').textContent).toBe('/')

      act(() => { screen.getByText('back').click() })
      expect(screen.getByTestId('pathname').textContent).toBe('/repos/2')
    })
  })

  describe('stable identity', () => {
    it('open and close are stable across rerenders', () => {
      const { result, rerender } = renderHookWithRouter(() => useUsageDialog())
      const firstOpen = result.current.open
      const firstClose = result.current.close

      rerender()

      expect(result.current.open).toBe(firstOpen)
      expect(result.current.close).toBe(firstClose)
    })

    it('open and close are stable across search changes', () => {
      const { result, rerender } = renderHookWithRouter(() => useUsageDialog(), ['/?a=1'])

      const firstOpen = result.current.open
      const firstClose = result.current.close

      act(() => { result.current.open() })

      rerender()

      expect(result.current.open).toBe(firstOpen)
      expect(result.current.close).toBe(firstClose)
    })
  })
})
