import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Toaster } from 'sonner'
import { PwaUpdatePrompt } from './PwaUpdatePrompt'

const originalLocation = window.location

function installUpdateSignal() {
  let listener: (() => void) | null = null
  const unsubscribe = vi.fn()
  const props = {
    subscribeToUpdate: (callback: () => void) => {
      listener = callback
    },
    unsubscribeFromUpdate: unsubscribe,
  }
  return {
    ...props,
    unsubscribe,
    signalUpdate: () => {
      if (!listener) throw new Error('update listener was not registered')
      act(() => listener?.())
    },
  }
}

function renderPrompt(signal: ReturnType<typeof installUpdateSignal>) {
  return render(
    <>
      <Toaster closeButton />
      <PwaUpdatePrompt {...signal} />
    </>,
  )
}

function installReloadSpy() {
  const reload = vi.fn()
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: { ...originalLocation, reload },
  })
  return reload
}

describe('PwaUpdatePrompt', () => {
  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: originalLocation,
    })
  })

  it('shows nothing until an update is signalled', () => {
    const signal = installUpdateSignal()
    renderPrompt(signal)

    expect(screen.queryByText('Update ready')).not.toBeInTheDocument()
  })

  it('shows a toast that can be dismissed when an update is signalled', async () => {
    const signal = installUpdateSignal()
    renderPrompt(signal)

    signal.signalUpdate()
    expect(await screen.findByText('Update ready')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close toast' }))

    await waitFor(() => expect(screen.queryByText('Update ready')).not.toBeInTheDocument())
  })

  it('reloads the page when Reload is clicked', async () => {
    const reload = installReloadSpy()
    const signal = installUpdateSignal()
    renderPrompt(signal)

    signal.signalUpdate()
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }))

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('stops listening and dismisses the toast on unmount', async () => {
    const signal = installUpdateSignal()
    const { rerender } = renderPrompt(signal)

    signal.signalUpdate()
    expect(await screen.findByText('Update ready')).toBeInTheDocument()
    rerender(
      <>
        <Toaster closeButton />
      </>,
    )

    expect(signal.unsubscribe).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByText('Update ready')).not.toBeInTheDocument())
  })
})
