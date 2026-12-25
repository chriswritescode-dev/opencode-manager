import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertCircle, Loader2 } from 'lucide-react'
import { showToast } from '@/lib/toast'
import {
  DevicePairingCodeSchema,
  PAIRING_CODE_INVALID_MESSAGE,
  readPairingCodeFromHash,
} from '@opencode-manager/shared/schemas'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { readFailureMessage } from '@/components/jsonValue'
import { Button } from '@/components/ui/button'
import { AuthPageShell } from '@/components/auth/AuthForm'
import { useAuth } from '@/hooks/useAuth'
import { getSession } from '@/lib/auth-client'

type PairState = 'redeeming' | 'missing' | 'error'

const CONNECT_PATH_PREFIX = '/auth/connect/'

function readPairingCode(pathname: string, hash: string): string | null {
  const fromHash = readPairingCodeFromHash(hash)
  if (fromHash !== null) return fromHash
  if (!pathname.startsWith(CONNECT_PATH_PREFIX)) return null
  const encoded = pathname.slice(CONNECT_PATH_PREFIX.length)
  if (encoded.length === 0 || encoded.includes('/')) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(encoded)
  } catch {
    return null
  }
  const parsed = DevicePairingCodeSchema.safeParse(decoded)
  return parsed.success ? parsed.data : null
}

export function Pair() {
  const navigate = useNavigate()
  const { signInWithPairingCode } = useAuth()
  const [code] = useState(() => readPairingCode(window.location.pathname, window.location.hash))
  const [initialErrorMessage] = useState(() => {
    if (code !== null) return null
    return new URLSearchParams(window.location.search).get('error') === 'invalid'
      ? PAIRING_CODE_INVALID_MESSAGE
      : null
  })
  const [state, setState] = useState<PairState>(
    initialErrorMessage !== null ? 'error' : 'redeeming',
  )
  const [errorMessage, setErrorMessage] = useState<string | null>(initialErrorMessage)
  const startedRef = useRef(false)

  useEffect(() => {
    if (!window.location.hash) return
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search,
    )
  }, [])

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true

    const run = async () => {
      if (!code) {
        if (initialErrorMessage !== null) {
          setErrorMessage(initialErrorMessage)
          setState('error')
        } else {
          setState('missing')
        }
        return
      }

      const session = await getSession()
      if (session?.data?.user) {
        showToast.info('Already signed in')
        navigate('/', { replace: true })
        return
      }

      const result = await signInWithPairingCode(code)
      if (result.error) {
        setErrorMessage(result.error)
        setState('error')
      }
    }

    void run().catch((cause: unknown) => {
      setErrorMessage(readFailureMessage(cause) || 'Sign-in failed')
      setState('error')
    })
  }, [code, initialErrorMessage, navigate, signInWithPairingCode])

  return (
    <AuthPageShell error={null}>
      {state === 'redeeming' && (
        <div className="flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <p className="text-sm text-muted-foreground">Signing you in…</p>
        </div>
      )}

      {state === 'missing' && (
        <>
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>No pairing code was found</AlertDescription>
          </Alert>
          <Button asChild variant="outline" className="w-full">
            <Link to="/login">Sign in</Link>
          </Button>
        </>
      )}

      {state === 'error' && (
        <>
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
          <Button asChild variant="outline" className="w-full">
            <Link to="/login">Sign in</Link>
          </Button>
        </>
      )}
    </AuthPageShell>
  )
}
