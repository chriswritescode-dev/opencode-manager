const MENTION_TOKEN_CHAR = /[A-Za-z0-9_./-]/

export interface MentionTokenDeletion {
  text: string
  caret: number
  removedKey: string | null
}

export function deleteMentionTokenBefore(
  text: string,
  caret: number,
  mentionKeys: Iterable<string>,
): MentionTokenDeletion {
  const unchanged: MentionTokenDeletion = { text, caret, removedKey: null }
  if (caret <= 0 || caret > text.length) return unchanged

  let start = caret
  while (start > 0 && MENTION_TOKEN_CHAR.test(text[start - 1])) start -= 1
  if (start === caret || start === 0 || text[start - 1] !== '@') return unchanged

  const removedKey = text.slice(start, caret).toLowerCase()
  const known = Array.from(mentionKeys, (key) => key.toLowerCase())
  if (!known.includes(removedKey)) return unchanged

  return {
    text: text.slice(0, start - 1) + text.slice(caret),
    caret: start - 1,
    removedKey,
  }
}
