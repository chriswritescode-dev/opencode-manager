import type { ReactNode } from 'react'
import type { FieldError, UseFormRegisterReturn } from 'react-hook-form'
import { AlertCircle } from 'lucide-react'
import { useTheme } from '@/hooks/useTheme'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface AuthPageShellProps {
  subtitle: string
  error: string | null
  children: ReactNode
  footer?: ReactNode
}

export function AuthPageShell({ subtitle, error, children, footer }: AuthPageShellProps) {
  const theme = useTheme()

  return (
    <div className="h-full overflow-y-auto bg-gradient-to-br from-background via-background to-background p-4">
      <div className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center space-y-6">
        <div className="flex flex-col items-center space-y-2">
          <img
            src={theme === 'light' ? "/opencode-wordmark-light.svg" : "/opencode-wordmark-dark.svg"}
            alt="OpenCode Manager"
            className="h-8 w-auto"
          />
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
        <div className="rounded-lg border border-border bg-card p-6 space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {children}
        </div>
        {footer}
      </div>
    </div>
  )
}

interface AuthFieldProps {
  id: string
  label: string
  type: string
  placeholder: string
  registration: UseFormRegisterReturn
  error?: FieldError
}

export function AuthField({ id, label, type, placeholder, registration, error }: AuthFieldProps) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-sm text-muted-foreground">{label}</Label>
      <Input
        id={id}
        type={type}
        placeholder={placeholder}
        className="bg-input border-border focus:border-primary"
        {...registration}
        aria-invalid={!!error}
      />
      {error && (
        <p className="text-sm text-destructive">{error.message}</p>
      )}
    </div>
  )
}
