import type { Control, FieldValues, Path, PathValue } from 'react-hook-form'
import { FormControl, FormDescription, FormField, FormItem, FormLabel } from '@/components/ui/form'
import { Switch } from '@/components/ui/switch'

type BooleanFieldName<TFieldValues extends FieldValues> = {
  [K in Path<TFieldValues>]: PathValue<TFieldValues, K> extends boolean ? K : never
}[Path<TFieldValues>]

type SwitchFormFieldProps<TFieldValues extends FieldValues> = {
  control: Control<TFieldValues>
  name: BooleanFieldName<TFieldValues>
  label: string
  description: string
  labelClassName?: string
  itemClassName?: string
  switchAriaLabel?: string
}

const DEFAULT_LABEL_CLASS_NAME = 'text-base'
const DEFAULT_ITEM_CLASS_NAME = 'flex flex-row items-center justify-between rounded-lg border border-border p-4'

export function SwitchFormField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  description,
  labelClassName = DEFAULT_LABEL_CLASS_NAME,
  itemClassName = DEFAULT_ITEM_CLASS_NAME,
  switchAriaLabel,
}: SwitchFormFieldProps<TFieldValues>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={itemClassName}>
          <div className="space-y-0.5">
            <FormLabel className={labelClassName}>{label}</FormLabel>
            <FormDescription>
              {description}
            </FormDescription>
          </div>
          <FormControl>
            <Switch
              checked={field.value}
              onCheckedChange={field.onChange}
              aria-label={switchAriaLabel}
            />
          </FormControl>
        </FormItem>
      )}
    />
  )
}
