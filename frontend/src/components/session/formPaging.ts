import type { FormAnswer, FormField } from '@opencode-manager/shared/opencode'
import { buildAnswer, visibleFields } from '@/lib/formFields'

export function formPages<T extends FormField>(fields: readonly T[]): T[][] {
  return fields.map((field) => [field])
}

export function remainingCount(fields: readonly FormField[], answers: FormAnswer): number {
  const answered = buildAnswer(fields, answers)
  return visibleFields(fields, answers).filter(
    (field) => field.type !== 'external' && answered[field.key] === undefined,
  ).length
}
