import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '@/test/render'
import { installClipboard } from '@/test/browserFakes'
import { ComposerPlusMenu } from './ComposerPlusMenu'

const baseProps = {
  goalDisabled: false,
  showGoal: true,
  onToggleGoal: () => {},
  onFiles: () => {},
  acceptedFileTypes: 'image/png,application/pdf',
}

function GoalHarness() {
  const [goalArmed, setGoalArmed] = useState(false)
  return (
    <ComposerPlusMenu
      {...baseProps}
      goalArmed={goalArmed}
      onToggleGoal={() => setGoalArmed((armed) => !armed)}
    />
  )
}

async function openMenu() {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Attach image or PDF' }))
  return user
}

describe('ComposerPlusMenu', () => {
  it('arms goal mode from the goal toggle', async () => {
    renderWithProviders(<GoalHarness />)
    const user = await openMenu()

    const toggle = await screen.findByRole('menuitemcheckbox', { name: /Goal mode/ })
    expect(toggle).toHaveAttribute('aria-checked', 'false')

    await user.click(toggle)

    await openMenu()
    expect(await screen.findByRole('menuitemcheckbox', { name: /Goal mode/ })).toHaveAttribute('aria-checked', 'true')
  })

  it('hides the paste entry when the clipboard cannot be read', async () => {
    installClipboard()
    renderWithProviders(<ComposerPlusMenu {...baseProps} goalArmed={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Attach image or PDF' }))

    expect(await screen.findByRole('menuitem', { name: 'Files' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Paste image' })).not.toBeInTheDocument()
  })

  it('hides the goal toggle when goals are unsupported', async () => {
    renderWithProviders(<ComposerPlusMenu {...baseProps} goalArmed={false} showGoal={false} />)
    await openMenu()

    expect(await screen.findByRole('menuitem', { name: 'Files' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitemcheckbox', { name: /Goal mode/ })).not.toBeInTheDocument()
  })

  it('hands picked files to the composer', async () => {
    const onFiles = vi.fn()
    renderWithProviders(
      <ComposerPlusMenu {...baseProps} goalArmed={false} onFiles={onFiles} />,
    )
    await openMenu()

    const fileInput = document.querySelector('input[accept="image/png,application/pdf"]')
    if (!(fileInput instanceof HTMLInputElement)) throw new Error('files input is missing')
    const file = new File(['doc'], 'doc.pdf', { type: 'application/pdf' })
    await userEvent.upload(fileInput, file)

    expect(onFiles).toHaveBeenCalledWith([file])
  })
})
