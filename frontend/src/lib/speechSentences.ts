const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'vs',
  'etc',
  'e.g',
  'i.e',
  'fig',
  'no',
  'st',
])

const CLOSING_CHARS = new Set(['"', "'", '”', '’', ')', ']'])

export function normalizeSpeechWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function endsWithAbbreviation(sentence: string): boolean {
  const beforeDot = sentence.slice(0, -1)
  const match = /([A-Za-z](?:[A-Za-z.]*[A-Za-z])?)$/.exec(beforeDot)
  if (!match) return false
  return ABBREVIATIONS.has(match[1]!.toLowerCase())
}

function splitLineIntoSentences(line: string): string[] {
  const sentences: string[] = []
  let buffer = ''
  let index = 0

  while (index < line.length) {
    const char = line[index]!
    buffer += char
    index += 1

    if (char !== '.' && char !== '!' && char !== '?') continue

    const previous = char === '.' ? line[index - 2] ?? '' : ''
    const following = line[index] ?? ''
    if (char === '.' && /\d/.test(previous) && /\d/.test(following)) continue

    let end = index
    while (end < line.length && CLOSING_CHARS.has(line[end]!)) {
      buffer += line[end]!
      end += 1
    }

    const next = line[end]
    if (next !== undefined && !/\s/.test(next)) {
      index = end
      continue
    }

    const closingCount = end - index
    const punctuationSentence = buffer.slice(0, buffer.length - closingCount)
    if (char === '.' && endsWithAbbreviation(punctuationSentence)) {
      index = end
      continue
    }

    const sentence = normalizeSpeechWhitespace(buffer)
    if (sentence) sentences.push(sentence)
    buffer = ''
    index = end
  }

  const trailing = normalizeSpeechWhitespace(buffer)
  if (trailing) sentences.push(trailing)
  return sentences
}

export function splitIntoSentences(text: string): string[] {
  if (!text.trim()) return []
  return text.split(/\r?\n/).flatMap((line) => splitLineIntoSentences(line))
}
