import { z } from 'zod'

const CONTENT_EDITABLE_VALUES = new Set(['', 'true', 'plaintext-only'])

const radixOutsideEventDetailSchema = z.object({
  originalEvent: z
    .object({
      target: z.instanceof(EventTarget).nullable().optional(),
    })
    .optional(),
})

export function isTextEntryElement(element: Element): boolean {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return true
  if (!(element instanceof HTMLElement)) return false
  if (element.isContentEditable) return true
  const contentEditable = element.getAttribute('contenteditable')
  return contentEditable !== null && CONTENT_EDITABLE_VALUES.has(contentEditable.toLowerCase())
}

export function isPromptInput(element: Element): boolean {
  return element.hasAttribute('data-prompt-input')
}

export const PROMPT_INPUT_SELECTOR = 'textarea[data-prompt-input]'

function isTtsChromeTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-tts-chrome]') !== null
}

export function isTtsChromeEvent(event: Event): boolean {
  if (isTtsChromeTarget(event.target)) return true
  if (!(event instanceof CustomEvent)) return false
  const parsed = radixOutsideEventDetailSchema.safeParse(event.detail)
  return isTtsChromeTarget(parsed.success ? (parsed.data.originalEvent?.target ?? null) : null)
}
