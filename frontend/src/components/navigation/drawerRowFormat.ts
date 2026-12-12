const TILE_TONE_CLASSES = [
  'bg-info/20 text-foreground',
  'bg-success/20 text-foreground',
  'bg-warning/20 text-foreground',
  'bg-highlight/20 text-foreground',
  'bg-destructive/20 text-foreground',
  'bg-accent text-foreground',
] as const

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

export interface ProjectTile {
  initials: string
  toneClass: string
}

function hashText(text: string): number {
  let hash = 2_166_136_261
  for (const character of text) {
    hash ^= character.codePointAt(0) ?? 0
    hash = Math.imul(hash, 16_777_619)
  }
  return hash >>> 0
}

function nameWords(name: string): string[] {
  return name.trim().split(/\s+/).filter(Boolean)
}

function firstLetter(word: string | undefined): string {
  return (word ?? '?').slice(0, 1).toUpperCase()
}

function twoLetterInitials(words: string[]): string {
  if (words.length >= 2) return `${firstLetter(words[0])}${firstLetter(words[1])}`
  return (words[0] ?? '?').slice(0, 2).toUpperCase()
}

export function projectTileFor(name: string, siblings: readonly string[] = []): ProjectTile {
  const words = nameWords(name)
  const primary = firstLetter(words[0])
  const normalizedName = name.trim().toLowerCase()
  const sharesFirstLetter = siblings.some((sibling) => {
    const siblingWords = nameWords(sibling)
    if (siblingWords.length === 0 || sibling.trim().toLowerCase() === normalizedName) return false
    return firstLetter(siblingWords[0]) === primary
  })
  const toneIndex = hashText(normalizedName) % TILE_TONE_CLASSES.length
  return {
    initials: sharesFirstLetter ? twoLetterInitials(words) : primary,
    toneClass: TILE_TONE_CLASSES[toneIndex],
  }
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

export function formatPeekTimestamp(ms: number, now: number): string {
  const diff = Math.max(now - ms, 0)
  if (diff < MINUTE_MS) return 'Now'
  if (diff < HOUR_MS) return `${Math.floor(diff / MINUTE_MS)}m`
  if (diff < DAY_MS) return `${Math.floor(diff / HOUR_MS)}h`

  const date = new Date(ms)
  if (isSameDay(date, new Date(now - DAY_MS))) return 'Yesterday'
  if (diff < 7 * DAY_MS) return WEEKDAYS[date.getDay()]
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`
}
