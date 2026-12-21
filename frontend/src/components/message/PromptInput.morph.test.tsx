import { describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeAgent, promptTextarea, renderPromptInput } from '@/test/promptInput'

const composer = () => screen.getByTestId('composer-input-row')

const MODELS = [
  { id: 'claude-sonnet-4-5', providerID: 'anthropic', name: 'Claude Sonnet 4.5' },
  { id: 'claude-opus-5', providerID: 'anthropic', name: 'Claude Opus 5' },
]

async function openModelPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(promptTextarea())
  const chip = await screen.findByRole('button', { name: /^Change model:/ })
  expect(screen.queryByTestId('composer-model-panel')).toBeNull()
  await user.click(chip)
  expect(await screen.findByTestId('composer-model-panel')).toBeInTheDocument()
}

describe('PromptInput phone composer morph', () => {
  it('keeps the same focused textarea mounted through expand and collapse', async () => {
    const user = userEvent.setup()
    await renderPromptInput({ mobile: true })
    const textarea = promptTextarea()

    expect(composer()).toHaveAttribute('data-composer-state', 'collapsed')

    await user.click(textarea)

    expect(document.activeElement).toBe(textarea)
    expect(composer()).toHaveAttribute('data-composer-state', 'expanded')

    fireEvent.change(textarea, { target: { value: 'hello world' } })

    expect(promptTextarea()).toBe(textarea)
    expect(document.activeElement).toBe(textarea)

    fireEvent.change(textarea, { target: { value: '' } })
    fireEvent.blur(textarea)

    await waitFor(() => expect(composer()).toHaveAttribute('data-composer-state', 'collapsed'))
    expect(promptTextarea()).toBe(textarea)
  })

  it('opens the model panel from the chip, closes it on pick and shows the picked model', async () => {
    const user = userEvent.setup()
    await renderPromptInput({
      mobile: true,
      models: [
        { id: 'claude-sonnet-4-5', providerID: 'anthropic', name: 'Claude Sonnet 4.5' },
        { id: 'claude-opus-5', providerID: 'anthropic', name: 'Claude Opus 5' },
      ],
    })

    await user.click(promptTextarea())

    const chip = await screen.findByRole('button', { name: /^Change model: Claude Sonnet 4\.5/ })
    expect(screen.queryByTestId('composer-model-panel')).toBeNull()

    await user.click(chip)
    expect(await screen.findByTestId('composer-model-panel')).toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: /Claude Opus 5/ }))

    await waitFor(() => expect(screen.queryByTestId('composer-model-panel')).toBeNull())
    expect(await screen.findByRole('button', { name: /^Change model: Claude Opus 5/ })).toBeInTheDocument()
  })

  it('shows the current variant on the model chip and saves a new one', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderPromptInput({
      mobile: true,
      models: [
        { id: 'claude-sonnet-4-5', providerID: 'anthropic', name: 'Claude Sonnet 4.5', variants: ['high', 'low'] },
      ],
      modelState: { variant: { 'anthropic/claude-sonnet-4-5': 'high' } },
    })

    await user.click(promptTextarea())

    const chip = await screen.findByRole('button', { name: /^Change model: Claude Sonnet 4\.5/ })
    expect(chip).toHaveTextContent('high')

    await user.click(chip)
    const variantStrip = await screen.findByRole('group', { name: 'Model variant' })
    expect(variantStrip).toHaveClass('flex-nowrap', 'overflow-x-auto')
    await user.click(await screen.findByRole('menuitemradio', { name: 'low' }))

    await waitFor(() => expect(chip).toHaveTextContent('low'))
    expect(fetchFake.lastRequest('POST', '/api/providers/model-state')?.body).toMatchObject({
      variant: { model: { providerID: 'anthropic', modelID: 'claude-sonnet-4-5' }, value: 'low' },
    })
  })

  it('closes the open model panel when the attach menu opens', async () => {
    const user = userEvent.setup()
    await renderPromptInput({ mobile: true, models: MODELS })

    await openModelPanel(user)

    await user.click(screen.getByRole('button', { name: 'Attach image or PDF' }))

    expect(await screen.findByRole('menuitem', { name: 'Files' })).toBeInTheDocument()
    expect(screen.queryByTestId('composer-model-panel')).toBeNull()
  })

  it('closes the open model panel when the agent menu opens', async () => {
    const user = userEvent.setup()
    await renderPromptInput({
      mobile: true,
      models: MODELS,
      agents: [makeAgent({ id: 'build', mode: 'primary' }), makeAgent({ id: 'plan', mode: 'primary' })],
    })

    await openModelPanel(user)

    await user.click(screen.getByRole('button', { name: /^Change agent: Build/ }))

    expect(await screen.findByRole('menuitemradio', { name: /Plan/ })).toBeInTheDocument()
    expect(screen.queryByTestId('composer-model-panel')).toBeNull()
  })

  it('closes the open model panel on escape', async () => {
    const user = userEvent.setup()
    await renderPromptInput({ mobile: true, models: MODELS })

    await openModelPanel(user)

    fireEvent.keyDown(document, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByTestId('composer-model-panel')).toBeNull())
  })

  it('hides the agent chip with a single primary agent', async () => {
    const user = userEvent.setup()
    await renderPromptInput({ mobile: true, agents: [makeAgent({ id: 'build', mode: 'primary' })] })

    await user.click(promptTextarea())

    expect(await screen.findByRole('button', { name: /^Change model:/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Change agent:/ })).toBeNull()
  })

  it('switches the agent from the chip when more than one agent exists', async () => {
    const user = userEvent.setup()
    await renderPromptInput({
      mobile: true,
      agents: [makeAgent({ id: 'build', mode: 'primary' }), makeAgent({ id: 'plan', mode: 'primary' })],
    })

    await user.click(promptTextarea())

    const chip = await screen.findByRole('button', { name: /^Change agent: Build/ })
    await user.click(chip)
    await user.click(await screen.findByRole('menuitemradio', { name: /Plan/ }))

    expect(await screen.findByRole('button', { name: /^Change agent: Plan/ })).toBeInTheDocument()
  })
})
