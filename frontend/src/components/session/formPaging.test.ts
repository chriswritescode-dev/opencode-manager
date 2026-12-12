import { describe, expect, it } from 'vitest'
import type { FormField } from '@opencode-manager/shared/opencode'
import { formPages, remainingCount } from './formPaging'

const fields: FormField[] = [
  { key: 'a', title: 'First', type: 'string' },
  { key: 'b', title: 'Second', type: 'boolean' },
  { key: 'c', title: 'Third', type: 'integer' },
]

describe('formPages', () => {
  it('gives every field its own page in order', () => {
    expect(formPages(fields)).toEqual([[fields[0]], [fields[1]], [fields[2]]])
  })

  it('returns no pages for an empty field list', () => {
    expect(formPages([])).toEqual([])
  })
})

describe('remainingCount', () => {
  it('counts every unanswered field', () => {
    expect(remainingCount(fields, {})).toBe(3)
  })

  it('drops answered fields, including false and zero values', () => {
    expect(remainingCount(fields, { a: 'done', b: false, c: 0 })).toBe(0)
  })

  it('treats blank text and empty selections as unanswered', () => {
    expect(remainingCount(fields, { a: '   ' })).toBe(3)
    expect(remainingCount([{ key: 'd', title: 'Many', type: 'multiselect', options: [] }], { d: [] })).toBe(1)
  })

  it('ignores external fields and fields hidden by their conditions', () => {
    const conditional: FormField[] = [
      {
        key: 'mode',
        title: 'Mode',
        type: 'string',
        options: [{ value: 'advanced', label: 'Advanced' }],
      },
      {
        key: 'extra',
        title: 'Extra',
        type: 'string',
        when: [{ key: 'mode', op: 'eq', value: 'advanced' }],
      },
      { key: 'link', title: 'Link', type: 'external', url: 'https://example.com' },
    ]

    expect(remainingCount(conditional, {})).toBe(1)
    expect(remainingCount(conditional, { mode: 'advanced' })).toBe(1)
    expect(remainingCount(conditional, { mode: 'advanced', extra: 'done' })).toBe(0)
  })
})
