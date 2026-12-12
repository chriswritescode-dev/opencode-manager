export const PASTE_LINE_THRESHOLD = 12
export const PASTE_CHARACTER_THRESHOLD = 1000

export function countPastedLines(text: string): number {
  return text.length === 0 ? 0 : text.split('\n').length
}

export function shouldConvertPaste(text: string): boolean {
  return countPastedLines(text) > PASTE_LINE_THRESHOLD || text.length > PASTE_CHARACTER_THRESHOLD
}

export function composePromptWithPastedTexts(prompt: string, pasted: readonly string[]): string {
  return [prompt, ...pasted].filter((part) => part.length > 0).join('\n\n')
}
