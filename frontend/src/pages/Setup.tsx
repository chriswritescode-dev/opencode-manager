import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AuthField, AuthPageShell, AuthSubmitButton } from '@/components/auth/AuthForm'
import { useSignUpSubmit } from '@/hooks/useSignUpSubmit'

const setupSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  email: z.string().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
})

type SetupFormData = z.infer<typeof setupSchema>

export function Setup() {
  const { error, isSubmitting, submitSignUp } = useSignUpSubmit()

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SetupFormData>({
    resolver: zodResolver(setupSchema),
  })

  return (
    <AuthPageShell subtitle="Create Admin Account" error={error}>
      <form onSubmit={handleSubmit(submitSignUp)} className="space-y-4">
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
        <AuthSubmitButton label="Create Admin Account" isSubmitting={isSubmitting} />
      </form>
    </AuthPageShell>
  )
}
