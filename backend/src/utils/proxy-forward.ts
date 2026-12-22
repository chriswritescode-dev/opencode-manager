import { NULL_BODY_STATUSES } from './proxy-headers'

export class ProxyHeadersTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Upstream did not send response headers within ${timeoutMs}ms`)
    this.name = 'ProxyHeadersTimeoutError'
  }
}

export interface ForwardProxyRequestInput {
  url: string | URL
  method: string
  headers: Record<string, string>
  body: RequestInit['body']
  signal?: AbortSignal
  headersTimeoutMs?: number
  fetchFn?: typeof fetch
  buildResponseHeaders: (upstream: Headers) => Headers
}

export async function forwardProxyRequest({
  url,
  method,
  headers,
  body,
  signal,
  headersTimeoutMs,
  fetchFn = fetch,
  buildResponseHeaders,
}: ForwardProxyRequestInput): Promise<Response> {
  const timeoutMs = body === null || body === undefined ? headersTimeoutMs : undefined
  const timeoutController = timeoutMs === undefined ? null : new AbortController()
  let headersTimedOut = false
  const timeoutTimer = timeoutController === null
    ? null
    : setTimeout(() => {
        headersTimedOut = true
        timeoutController.abort()
      }, timeoutMs)

  const upstreamController = new AbortController()
  const abortUpstream = (): void => {
    upstreamController.abort(signal?.reason)
  }
  if (signal?.aborted) abortUpstream()
  else signal?.addEventListener('abort', abortUpstream, { once: true })

  const requestSignal = timeoutController === null
    ? upstreamController.signal
    : AbortSignal.any([upstreamController.signal, timeoutController.signal])

  let upstream: Response
  try {
    upstream = await fetchFn(url, {
      method,
      headers,
      body: body ?? undefined,
      redirect: 'manual',
      duplex: 'half',
      signal: requestSignal,
    })
  } catch (error) {
    signal?.removeEventListener('abort', abortUpstream)
    if (headersTimedOut && timeoutMs !== undefined) {
      throw new ProxyHeadersTimeoutError(timeoutMs)
    }
    throw error
  } finally {
    if (timeoutTimer !== null) clearTimeout(timeoutTimer)
  }

  signal?.removeEventListener('abort', abortUpstream)
  const relayed = NULL_BODY_STATUSES.has(upstream.status) || upstream.body === null
    ? null
    : relayUpstreamBody(upstream.body, upstreamController, signal)

  return new Response(relayed, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: buildResponseHeaders(upstream.headers),
  })
}

function relayUpstreamBody(
  body: ReadableStream<Uint8Array>,
  upstreamController: AbortController,
  clientSignal: AbortSignal | undefined,
): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let settled = false

  const detach = (): void => {
    clientSignal?.removeEventListener('abort', release)
  }

  const finish = (): void => {
    settled = true
    detach()
  }

  function release(): void {
    if (settled) return
    finish()
    void reader.cancel()
      .catch(() => {})
      .finally(() => upstreamController.abort())
  }

  if (clientSignal?.aborted) {
    release()
  } else {
    clientSignal?.addEventListener('abort', release, { once: true })
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read()
        if (next.done) {
          finish()
          controller.close()
          return
        }
        controller.enqueue(next.value)
      } catch (error) {
        release()
        controller.error(error)
      }
    },
    cancel: release,
  })
}
