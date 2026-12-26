import type { Control, FieldValues, Path, PathValue } from 'react-hook-form'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { FormControl, FormDescription, FormField, FormItem, FormLabel } from '@/components/ui/form'
import { Switch } from '@/components/ui/switch'

type VoiceSettingsHeaderProps = {
  title: string
  saveStatus: 'idle' | 'saving' | 'saved' | 'error'
  isDirty: boolean
  isValid: boolean
}

type VoiceSwitchFieldName<TFieldValues extends FieldValues> = {
  [K in Path<TFieldValues>]: PathValue<TFieldValues, K> extends boolean ? K : never
}[Path<TFieldValues>] & ('enabled' | 'autoPlay')

type VoiceSwitchFieldProps<TFieldValues extends FieldValues> = {
  control: Control<TFieldValues>
  name: VoiceSwitchFieldName<TFieldValues>
  label: string
  description: string
}

export function VoiceSettingsHeader({ title, saveStatus, isDirty, isValid }: VoiceSettingsHeaderProps) {
  return (
    <div className="flex items-center justify-between mb-6">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      <div className="flex items-center gap-2 text-sm">
        {saveStatus === 'saving' && (
          <>
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            <span className="text-muted-foreground">Saving...</span>
          </>
        )}
        {saveStatus === 'saved' && (
          <>
            <CheckCircle2 className="h-4 w-4 text-success" />
            <span className="text-success">Saved</span>
          </>
        )}
        {saveStatus === 'idle' && isDirty && isValid && (
          <span className="text-warning">Unsaved changes</span>
        )}
        {saveStatus === 'idle' && !isDirty && (
          <span className="text-muted-foreground">All changes saved</span>
        )}
      </div>
    </div>
  )
}

export function VoiceSwitchField<TFieldValues extends FieldValues>({
  control, name, label, description,
}: VoiceSwitchFieldProps<TFieldValues>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className="flex flex-row items-center justify-between rounded-lg border border-border p-4">
          <div className="space-y-0.5">
            <FormLabel className="text-base">{label}</FormLabel>
            <FormDescription>
              {description}
            </FormDescription>
          </div>
          <FormControl>
            <Switch
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          </FormControl>
        </FormItem>
      )}
    />
  )
}
