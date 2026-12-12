import { X } from 'lucide-react'
import type { FormAnswer, FormInfo } from '@opencode-manager/shared/opencode'
import { getFormText } from '@opencode-manager/shared/notifications'
import { visibleFields } from '@/lib/formFields'
import { loadFormDraft } from '@/lib/formDrafts'
import { remainingCount } from './formPaging'

function draftAnswers(formId: string): FormAnswer {
  const draft = loadFormDraft(formId)
  if (!draft) return {}
  const answers: FormAnswer = { ...draft.answer }
  for (const [key, values] of Object.entries(draft.customValues)) {
    const existing = answers[key]
    answers[key] = Array.isArray(existing) ? [...existing, ...values] : values
  }
  for (const [key, value] of Object.entries(draft.customDrafts)) {
    if (value.trim() !== '') answers[key] = value
  }
  return answers
}

interface MinimizedFormIndicatorProps {
  form: FormInfo
  onRestore: () => void
  onDismiss: () => void
  variant?: 'bar' | 'slim'
}

export function MinimizedFormIndicator({
  form,
  onRestore,
  onDismiss,
  variant = 'bar',
}: MinimizedFormIndicatorProps) {
  const caption = getFormText(form) || 'Form pending'

  if (variant === 'slim') {
    const answers = draftAnswers(form.id)
    const remaining = remainingCount(visibleFields(form.fields, answers), answers)

    return (
      <div className="mb-2 flex items-center gap-2 overflow-hidden rounded-xl border border-highlight/40 bg-highlight/5 px-2">
        <button
          type="button"
          onClick={onRestore}
          className="min-h-11 flex-1 truncate text-left text-sm font-medium text-foreground"
        >
          {`${caption} · ${remaining} left`}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss form"
          className="flex h-11 w-11 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:text-destructive"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    )
  }

  return (
    <div className="w-full bg-background bg-gradient-to-br from-highlight/10 to-highlight/20 border-2 border-highlight/40 rounded-lg shadow-lg mb-2 overflow-hidden">
      <div className="flex items-center px-3 py-2 sm:px-4 sm:py-2.5 border-b border-highlight/20 bg-highlight/5">
        <button
          onClick={onRestore}
          className="flex-1 text-left text-xs font-semibold text-highlight"
        >
          {caption}
        </button>
        <button
          onClick={onDismiss}
          aria-label="Dismiss form"
          className="p-1.5 hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors hidden sm:block"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
}
