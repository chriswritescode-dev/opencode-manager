import { useState } from 'react'
import { useAuth } from '@/hooks/useAuth'

export function useSignUpSubmit() {
  const { signUpWithEmail } = useAuth()
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const submitSignUp = async (data: { name: string; email: string; password: string }) => {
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

  return { error, isSubmitting, submitSignUp }
}
