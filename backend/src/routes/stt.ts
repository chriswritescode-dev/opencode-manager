import { Hono } from 'hono'
import { Database } from 'bun:sqlite'
import { SettingsService } from '../services/settings'
import { logger } from '../utils/logger'
import { toContentfulStatus } from '../utils/error-utils'
import { z } from 'zod'
import {
  normalizeToBaseUrl,
  discoverModelsCached,
} from '../utils/discovery-cache'

const SttTranscriptionResultSchema = z.object({
  text: z.string().optional(),
})

const SttErrorDetailsSchema = z.object({
  error: z.object({ message: z.string() }).optional(),
  detail: z.object({ message: z.string() }).optional(),
  message: z.string().optional(),
})

function parseSttErrorDetails(errorText: string): string {
  try {
    const parsed = SttErrorDetailsSchema.safeParse(JSON.parse(errorText))
    if (!parsed.success) {
      return errorText
    }
    return parsed.data.error?.message || parsed.data.detail?.message || parsed.data.message || errorText
  } catch {
    return errorText
  }
}

export function createSTTRoutes(db: Database) {
  const app = new Hono()

  app.post('/transcribe', async (c) => {
    const abortController = new AbortController()

    c.req.raw.signal.addEventListener('abort', () => {
      logger.info('STT request aborted by client')
      abortController.abort()
    })

    try {
      const userId = c.req.query('userId') || 'default'

      const settingsService = new SettingsService(db)
      const settings = settingsService.getSettings(userId)
      const sttConfig = settings.preferences.stt

      if (!sttConfig?.enabled) {
        return c.json({ error: 'STT is not enabled' }, 400)
      }

      if (sttConfig.provider !== 'external') {
        return c.json({ error: 'External STT provider is not selected' }, 400)
      }

      if (!sttConfig.endpoint) {
        return c.json({ error: 'STT endpoint is not configured' }, 400)
      }

      const formData = await c.req.formData()
      const audioFile = formData.get('audio')

      if (!audioFile || !(audioFile instanceof File)) {
        return c.json({ error: 'No audio file provided' }, 400)
      }

      const endpoint = sttConfig.endpoint
      const apiKey = sttConfig.apiKey
      const model = sttConfig.model || 'whisper-1'
      const language = sttConfig.language

      if (abortController.signal.aborted) {
        return new Response(null, { status: 499 })
      }

      logger.info(`STT transcription request: model=${model}, language=${language}, size=${audioFile.size}, type=${audioFile.type}`)

      const baseUrl = normalizeToBaseUrl(endpoint)
      const transcriptionEndpoint = `${baseUrl}/v1/audio/transcriptions`

      const apiFormData = new FormData()
      apiFormData.append('file', audioFile, audioFile.name || 'audio.wav')
      apiFormData.append('model', model)

      if (language && language !== 'auto') {
        const langCode = language.split('-')[0]
        if (langCode) {
          apiFormData.append('language', langCode)
        }
      }

      const response = await fetch(transcriptionEndpoint, {
        method: 'POST',
        headers: {
          ...(apiKey && { 'Authorization': `Bearer ${apiKey}` }),
        },
        body: apiFormData,
        signal: abortController.signal,
      })

      if (!response.ok) {
        const errorText = await response.text()
        logger.error(`STT API error: ${response.status} - ${errorText}`)
        const status = response.status >= 400 && response.status < 600 ? toContentfulStatus(response.status) : 500

        const errorDetails = parseSttErrorDetails(errorText)

        return c.json({
          error: 'STT API request failed',
          details: errorDetails,
        }, status)
      }

      const rawResult = await response.json()
      const parsedResult = SttTranscriptionResultSchema.safeParse(rawResult)
      const transcribedText = parsedResult.success ? parsedResult.data.text : undefined

      if (transcribedText === undefined) {
        logger.error('STT API response missing text field:', { result: rawResult })
        return c.json({
          error: 'STT API returned invalid response',
          details: `Response missing text field. Full response: ${JSON.stringify(rawResult)}`
        }, 500)
      }

      logger.info(`STT transcription successful: ${transcribedText.substring(0, 50)}...`)
      return c.json({ text: transcribedText })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return new Response(null, { status: 499 })
      }
      logger.error('STT transcription failed:', error)
      return c.json({ error: 'STT transcription failed' }, 500)
    }
  })

  app.get('/models', async (c) => {
    try {
      const userId = c.req.query('userId') || 'default'
      const forceRefresh = c.req.query('refresh') === 'true'

      const settingsService = new SettingsService(db)
      const settings = settingsService.getSettings(userId)
      const sttConfig = settings.preferences.stt

      if (!sttConfig?.endpoint) {
        return c.json({ error: 'STT not configured' }, 400)
      }

      const { models, cached } = await discoverModelsCached({
        baseUrl: sttConfig.endpoint,
        apiKey: sttConfig.apiKey,
        type: 'models',
        filterPattern: /whisper|transcri/,
        defaultModels: ['whisper-1'],
        forceRefresh,
      })

      if (!cached) {
        await settingsService.updateSettings({
          stt: {
            ...sttConfig,
            availableModels: models,
            lastModelsFetch: Date.now(),
          },
        }, userId)
      }

      return c.json({ models, cached })
    } catch (error) {
      logger.error('Failed to fetch STT models:', error)
      return c.json({ error: 'Failed to fetch models' }, 500)
    }
  })

  app.get('/status', async (c) => {
    const userId = c.req.query('userId') || 'default'
    const settingsService = new SettingsService(db)
    const settings = settingsService.getSettings(userId)
    const sttConfig = settings.preferences.stt

    return c.json({
      enabled: sttConfig?.enabled || false,
      configured: !!sttConfig?.endpoint,
      provider: sttConfig?.provider || 'builtin',
      model: sttConfig?.model || 'whisper-1',
    })
  })

  return app
}
