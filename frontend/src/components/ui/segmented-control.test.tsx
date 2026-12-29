import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SegmentedControl } from './segmented-control'

const options = [
  { value: 'cost', label: 'Cost' },
  { value: 'tokens', label: 'Tokens' },
  { value: 'sessions', label: 'Sessions' },
] as const

type Range = (typeof options)[number]['value']

describe('SegmentedControl', () => {
  it('renders a labelled radiogroup with one native radio per option sharing a name', () => {
    render(
      <SegmentedControl
        label="Usage metric"
        name="usage-metric"
        value="cost"
        options={options}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByRole('radiogroup', { name: 'Usage metric' })).toBeInTheDocument()
    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(3)
    for (const radio of radios) {
      expect(radio).toHaveAttribute('type', 'radio')
      expect(radio).toHaveAttribute('name', 'usage-metric')
    }
    expect(screen.getByRole('radio', { name: 'Cost' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Tokens' })).not.toBeChecked()
  })

  it('calls onChange with the clicked option value', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <SegmentedControl
        label="Usage metric"
        name="usage-metric"
        value="cost"
        options={options}
        onChange={onChange}
      />,
    )

    await user.click(screen.getByText('Sessions'))

    expect(onChange).toHaveBeenCalledWith('sessions')
  })

  it('moves the checked state and selected styling when the value changes', () => {
    const { rerender } = render(
      <SegmentedControl
        label="Usage metric"
        name="usage-metric"
        value="cost"
        options={options}
        onChange={vi.fn()}
      />,
    )

    const labelFor = (text: string) => screen.getByText(text).closest('label')

    expect(labelFor('Cost')).toHaveClass('bg-background')
    expect(labelFor('Tokens')).toHaveClass('text-muted-foreground')
    expect(labelFor('Tokens')).not.toHaveClass('bg-background')

    rerender(
      <SegmentedControl
        label="Usage metric"
        name="usage-metric"
        value={'tokens' satisfies Range}
        options={options}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByRole('radio', { name: 'Tokens' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Cost' })).not.toBeChecked()
    expect(labelFor('Tokens')).toHaveClass('bg-background')
    expect(labelFor('Cost')).toHaveClass('text-muted-foreground')
  })
})
