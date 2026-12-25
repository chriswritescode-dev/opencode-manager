import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useAuth } from '@/hooks/useAuth'
import { Button } from '@/components/ui/button'
import { AuthField, AuthPageShell } from '@/components/auth/AuthForm'
import { Loader2, UserPlus } from 'lucide-react'

const setupSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.string().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
})

type SetupFormData = z.infer<typeof setupSchema>

export function Setup() {
  const { signUpWithEmail } = useAuth()
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SetupFormData>({
    resolver: zodResolver(setupSchema),
  })

  const onSubmit = async (data: SetupFormData) => {
    setError(null)
    setIsSubmitting(true)
    try {
      const result = await signUpWithEmail(data.email, data.password, data.name)
      if (result.error) {
        setError(result.error)
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthPageShell subtitle="Create Admin Account" error={error}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <AuthField
          id="name"
          label="Name"
          type="text"
          placeholder="Your name"
          registration={register('name')}
          error={errors.name}
        />
        <AuthField
          id="email"
          label="Email"
          type="email"
          placeholder="admin@example.com"
          registration={register('email')}
          error={errors.email}
        />
        <AuthField
          id="password"
          label="Password"
          type="password"
          placeholder="At least 8 characters"
          registration={register('password')}
          error={errors.password}
        />
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <UserPlus className="mr-2 h-4 w-4" />
          )}
          Create Admin Account
        </Button>
      </form>
    </AuthPageShell>
  )
}
