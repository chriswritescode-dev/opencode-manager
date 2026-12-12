import { describe, expect, it } from 'vitest'
import type {
  PromptFileAttachment,
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageInfo,
  SessionMessageUser,
} from '@opencode-manager/shared/opencode'
import {
  buildSessionMediaIndex,
  groupByMonth,
  waveformBars,
} from './sessionMediaIndex'

const DIRECTORY = '/repo'

function userMessage(
  id: string,
  text: string,
  created: number,
  files?: PromptFileAttachment[],
): SessionMessageUser {
  const message: SessionMessageUser = { id, type: 'user', text, time: { created } }
  if (files) message.files = files
  return message
}

function toolPart(part: SessionMessageAssistantTool): SessionMessageAssistantTool {
  return part
}

function assistantMessage(
  id: string,
  created: number,
  content: SessionMessageAssistant['content'],
  error?: SessionMessageAssistant['error'],
): SessionMessageAssistant {
  const message: SessionMessageAssistant = {
    id,
    type: 'assistant',
    agent: 'build',
    model: { providerID: 'test', id: 'model' },
    content,
    time: { created },
  }
  if (error) message.error = error
  return message
}

const imageAttachment: PromptFileAttachment = {
  data: 'aW1hZ2U=',
  mime: 'image/png',
  source: { type: 'inline' },
  name: 'shot.png',
}

const textAttachment: PromptFileAttachment = {
  data: 'aGVsbG8=',
  mime: 'text/plain',
  source: { type: 'inline' },
  name: 'notes.txt',
}

const failedAssistant = assistantMessage('a2', 300, [
  { type: 'text', text: 'Failed https://failed.example/page' },
], { type: 'provider', message: 'boom' })

const erroredToolAssistant = assistantMessage('a3', 400, [
  toolPart({
    type: 'tool',
    id: 'tool-error',
    name: 'read',
    state: {
      status: 'error',
      input: { filePath: '/repo/error.ts' },
      error: { type: 'tool.failed', message: 'no' },
    },
    time: { created: 400 },
  }),
])

const fixture: SessionMessageInfo[] = [
  userMessage(
    'u1',
    'Read [the docs](https://Example.com/docs/) and https://example.com/docs#intro.',
    100,
    [imageAttachment, textAttachment],
  ),
  assistantMessage('a1', 200, [
    { type: 'text', text: 'The docs live at https://example.com/docs.' },
    toolPart({
      type: 'tool',
      id: 'tool-path-a',
      name: 'read',
      state: { status: 'completed', input: { filePath: '/repo/src//app.ts' }, content: [{ type: 'text', text: 'ok' }] },
      time: { created: 200 },
    }),
    toolPart({
      type: 'tool',
      id: 'tool-path-b',
      name: 'write',
      state: { status: 'completed', input: { filePath: '/repo/./src/app.ts' }, content: [{ type: 'text', text: 'ok' }] },
      time: { created: 200 },
    }),
    toolPart({
      type: 'tool',
      id: 'tool-image',
      name: 'read',
      state: {
        status: 'completed',
        input: {},
        content: [{ type: 'file', uri: 'data:image/png;base64,dG9vbA==', mime: 'image/png', name: 'tool-shot.png' }],
      },
      time: { created: 200 },
    }),
    toolPart({
      type: 'tool',
      id: 'tool-file',
      name: 'write',
      state: {
        status: 'completed',
        input: {},
        content: [{ type: 'file', uri: 'file:///repo/logs/run.log', mime: 'text/plain', name: 'run.log' }],
      },
      time: { created: 200 },
    }),
  ]),
  failedAssistant,
  erroredToolAssistant,
]

describe('buildSessionMediaIndex', () => {
  it('is idempotent for duplicated input messages', () => {
    expect(buildSessionMediaIndex([...fixture, ...fixture], { directory: DIRECTORY }))
      .toEqual(buildSessionMediaIndex(fixture, { directory: DIRECTORY }))
  })

  it('returns media newest first and de-duplicates data content', () => {
    const index = buildSessionMediaIndex(fixture, { directory: DIRECTORY })

    expect(index.media.map((item) => item.name)).toEqual(['tool-shot.png', 'shot.png'])
    expect(index.media.map((item) => item.kind)).toEqual(['image', 'image'])
    expect(index.media[0]?.origin).toBe('Tool')
    expect(index.media[1]?.origin).toBe('You')
  })

  it('normalizes and de-duplicates paths and URLs', () => {
    const index = buildSessionMediaIndex(fixture, { directory: DIRECTORY })

    const paths = index.files.filter((item) => item.path !== undefined).map((item) => item.path)
    expect(paths).toEqual(['/repo/src//app.ts', '/repo/logs/run.log'])
    expect(index.files.map((item) => item.name)).toEqual(['app.ts', 'run.log', 'notes.txt'])
    expect(index.links).toHaveLength(1)
    expect(index.links[0]?.url).toBe('https://example.com/docs')
    expect(index.links[0]?.host).toBe('example.com')
  })

  it('excludes failed assistant messages and errored tool parts', () => {
    const index = buildSessionMediaIndex(fixture, { directory: DIRECTORY })

    expect(index.links.some((item) => item.host === 'failed.example')).toBe(false)
    expect(index.files.some((item) => item.name === 'error.ts')).toBe(false)
  })

  it('keeps failed and errored parts out when they are the only input', () => {
    const index = buildSessionMediaIndex([failedAssistant, erroredToolAssistant], { directory: DIRECTORY })

    expect(index.media).toHaveLength(0)
    expect(index.files).toHaveLength(0)
    expect(index.links).toHaveLength(0)
  })
})

describe('groupByMonth', () => {
  it('labels this month, earlier months and earlier years', () => {
    const now = new Date(2026, 11, 15).getTime()
    const items = [
      { time: new Date(2026, 11, 2).getTime() },
      { time: new Date(2026, 10, 10).getTime() },
      { time: new Date(2025, 11, 20).getTime() },
    ]

    expect(groupByMonth(items, now).map((group) => group.label)).toEqual([
      'This Month',
      'November',
      'December 2025',
    ])
  })
})

describe('waveformBars', () => {
  it('produces deterministic heights within range', () => {
    const bars = waveformBars('media:one', 9)

    expect(bars).toEqual(waveformBars('media:one', 9))
    expect(bars).toHaveLength(9)
    expect(bars.every((value) => value >= 0.25 && value <= 1)).toBe(true)
    expect(waveformBars('media:two', 9)).not.toEqual(bars)
  })
})
