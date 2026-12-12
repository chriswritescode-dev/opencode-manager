import { describe, expect, it, vi, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ShellPreview, ToolDetails, useToolDetailsState } from './ToolDetails'
import { installWindowSize } from '@/test/browserFakes'

const DESKTOP_WIDTH = 1024
const MOBILE_WIDTH = 500
const MOBILE_SWIPE_WIDTH = 400

afterEach(() => {
  vi.useRealTimers()
})

const Details = ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) => (
  <ToolDetails open={open} onOpenChange={onOpenChange} title="$ git status">
    <p>detail body</p>
  </ToolDetails>
)

function StateProbe({ defaultOpen }: { defaultOpen: boolean }) {
  const [open, setOpen] = useToolDetailsState(defaultOpen)
  return (
    <>
      <span>{open ? 'open' : 'closed'}</span>
      <button type="button" onClick={() => setOpen(false)}>
        close details
      </button>
    </>
  )
}

function shrinkToMobile(): void {
  installWindowSize(MOBILE_WIDTH)
  fireEvent(window, new Event('resize'))
}

describe('ToolDetails', () => {
  it('renders the detail inline on desktop when open', () => {
    installWindowSize(DESKTOP_WIDTH)

    render(<Details open onOpenChange={vi.fn()} />)

    expect(screen.getByText('detail body')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders nothing inline on desktop when closed', () => {
    installWindowSize(DESKTOP_WIDTH)

    render(<Details open={false} onOpenChange={vi.fn()} />)

    expect(screen.queryByText('detail body')).not.toBeInTheDocument()
  })

  it('renders the detail inside a dialog on mobile when open', () => {
    installWindowSize(MOBILE_WIDTH)

    render(<Details open onOpenChange={vi.fn()} />)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('detail body')).toBeInTheDocument()
    expect(screen.getByText('$ git status')).toBeInTheDocument()
  })

  it('renders nothing on mobile when closed', () => {
    installWindowSize(MOBILE_WIDTH)

    render(<Details open={false} onOpenChange={vi.fn()} />)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('detail body')).not.toBeInTheDocument()
  })

  it('calls onOpenChange(false) when swiped down on mobile', () => {
    vi.useFakeTimers()
    installWindowSize(MOBILE_SWIPE_WIDTH)
    const onOpenChange = vi.fn()

    render(<Details open onOpenChange={onOpenChange} />)

    const panel = screen.getByRole('dialog', { name: 'Tool details' })

    fireEvent.touchStart(panel, { touches: [{ clientX: 10, clientY: 0 }], changedTouches: [{ clientX: 10, clientY: 0 }] })
    fireEvent.touchMove(panel, { touches: [{ clientX: 10, clientY: 120 }], changedTouches: [{ clientX: 10, clientY: 120 }] })
    fireEvent.touchEnd(panel, { touches: [], changedTouches: [{ clientX: 10, clientY: 120 }] })

    act(() => {
      vi.advanceTimersByTime(400)
    })

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('calls onOpenChange(false) when the close button is clicked on mobile', () => {
    installWindowSize(MOBILE_WIDTH)
    const onOpenChange = vi.fn()

    render(<Details open onOpenChange={onOpenChange} />)

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})

describe('useToolDetailsState', () => {
  it('starts closed on mobile even when the default is open', () => {
    installWindowSize(MOBILE_WIDTH)

    render(<StateProbe defaultOpen />)

    expect(screen.getByText('closed')).toBeInTheDocument()
  })

  it('starts open on desktop when the default is open', () => {
    installWindowSize(DESKTOP_WIDTH)

    render(<StateProbe defaultOpen />)

    expect(screen.getByText('open')).toBeInTheDocument()
  })

  it('starts closed on desktop when the default is closed', () => {
    installWindowSize(DESKTOP_WIDTH)

    render(<StateProbe defaultOpen={false} />)

    expect(screen.getByText('closed')).toBeInTheDocument()
  })

  it('follows a default that turns open after mount on desktop', () => {
    installWindowSize(DESKTOP_WIDTH)

    const { rerender } = render(<StateProbe defaultOpen={false} />)

    expect(screen.getByText('closed')).toBeInTheDocument()

    rerender(<StateProbe defaultOpen />)

    expect(screen.getByText('open')).toBeInTheDocument()
  })

  it('keeps the user choice when a later default differs', () => {
    installWindowSize(DESKTOP_WIDTH)

    const { rerender } = render(<StateProbe defaultOpen />)

    expect(screen.getByText('open')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'close details' }))

    expect(screen.getByText('closed')).toBeInTheDocument()

    rerender(<StateProbe defaultOpen />)

    expect(screen.getByText('closed')).toBeInTheDocument()
  })

  it('closes when the viewport shrinks to mobile after opening on desktop', () => {
    installWindowSize(DESKTOP_WIDTH)

    render(<StateProbe defaultOpen />)

    expect(screen.getByText('open')).toBeInTheDocument()

    shrinkToMobile()

    expect(screen.getByText('closed')).toBeInTheDocument()
  })
})

describe('ShellPreview', () => {
  const output = Array.from({ length: 25 }, (_, index) => `line ${index + 1}`).join('\n')

  it('shows the last 10 output lines on desktop', () => {
    installWindowSize(DESKTOP_WIDTH)

    render(<ShellPreview command="ls" output={output} onClick={vi.fn()} />)

    expect(screen.getByText('(15 earlier lines)')).toBeInTheDocument()
  })

  it('shows only the last 4 output lines on mobile', () => {
    installWindowSize(MOBILE_WIDTH)

    render(<ShellPreview command="ls" output={output} onClick={vi.fn()} />)

    expect(screen.getByText('(21 earlier lines)')).toBeInTheDocument()
  })
})
