import { useState } from 'react'
import { Link, useLoaderData } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useAuth } from '@/hooks/useAuth'
import { Button } from '@/components/ui/button'
import { AuthField, AuthPageShell } from '@/components/auth/AuthForm'
import { Loader2, UserPlus } from 'lucide-react'
import type { AuthConfig } from '@/lib/auth-loaders'

const registerSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.string().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ['confirmPassword'],
})

type RegisterFormData = z.infer<typeof registerSchema>

export function Register() {
  const { signUpWithEmail } = useAuth()
  const { config } = useLoaderData<{ config: AuthConfig }>()
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
  })

  const onSubmit = async (data: RegisterFormData) => {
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
    <AuthPageShell
      subtitle={config.isFirstUser ? 'Create the first admin account' : 'Create your account'}
      error={error}
      footer={
        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{' '}
          <Link to="/login" className="text-primary hover:underline transition-colors">
            Sign in
          </Link>
        </p>
      }
    >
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
          placeholder="you@example.com"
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
        <AuthField
          id="confirmPassword"
          label="Confirm Password"
          type="password"
          placeholder="Confirm your password"
          registration={register('confirmPassword')}
          error={errors.confirmPassword}
        />
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <UserPlus className="mr-2 h-4 w-4" />
          )}
          {config.isFirstUser ? 'Create Admin Account' : 'Create Account'}
        </Button>
      </form>
    </AuthPageShell>
  )
}
