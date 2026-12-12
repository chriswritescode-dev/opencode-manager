import { z } from 'zod'
import { BLOCKED_SERVER_ENV_KEYS } from './settings'

export const SecretKindSchema = z.enum(['secret', 'variable'])

export type SecretKind = z.infer<typeof SecretKindSchema>

export const SECRET_VALUE_MAX_BYTES = 48 * 1024

export const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

const RESERVED_ENV_PREFIXES = ['OCM_', 'OPENCODE_', 'GIT_CONFIG_', 'MSB_', 'LD_'] as const

export const SANDBOX_CONTROL_ENV_PREFIXES = ['OCM_', 'MSB_'] as const satisfies readonly (typeof RESERVED_ENV_PREFIXES)[number][]

const RESERVED_ENV_NAMES = ['PATH', 'HOME', 'NODE_OPTIONS'] as const

const RESERVED_ENV_NAME_SET: ReadonlySet<string> = new Set(RESERVED_ENV_NAMES)

const BLOCKED_ENV_NAMES = new Set<string>(BLOCKED_SERVER_ENV_KEYS)

export function isReservedEnvName(name: string): boolean {
  const normalized = name.toUpperCase()
  if (BLOCKED_ENV_NAMES.has(normalized)) return true
  if (RESERVED_ENV_NAME_SET.has(normalized)) return true
  return RESERVED_ENV_PREFIXES.some((prefix) => normalized.startsWith(prefix))
}

export const SecretNameSchema = z
  .string()
  .max(255, 'Name must be at most 255 characters')
  .regex(
    ENV_NAME_PATTERN,
    'Name must start with a letter or underscore and contain only letters, numbers, and underscores',
  )
  .refine((name) => !name.toUpperCase().startsWith('GITHUB_'), 'Name must not start with GITHUB_')
  .refine((name) => !isReservedEnvName(name), 'Name is reserved for Manager or the runtime')
  .transform((name) => name.toUpperCase())

export type SecretName = z.infer<typeof SecretNameSchema>

export const EnvironmentNameSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9_.-]{1,64}$/,
    'Environment name must be 1-64 characters of letters, numbers, dots, underscores, or hyphens',
  )
  .transform((name) => name.toLowerCase())

export type EnvironmentName = z.infer<typeof EnvironmentNameSchema>

const textEncoder = new TextEncoder()

export const SecretValueSchema = z
  .string()
  .min(1, 'Value must not be empty')
  .refine(
    (value) => textEncoder.encode(value).length <= SECRET_VALUE_MAX_BYTES,
    `Value must be at most ${SECRET_VALUE_MAX_BYTES} bytes`,
  )

export const SECRET_ALLOWED_HOSTS_MAX = 20

const SECRET_ALLOWED_HOST_MAX_LENGTH = 253

const ALLOWED_HOST_LABEL_PATTERN = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'

const ALLOWED_HOST_PATTERN = new RegExp(
  `^(?:\\*\\.)?(?:${ALLOWED_HOST_LABEL_PATTERN}\\.)*${ALLOWED_HOST_LABEL_PATTERN}$`,
  'i',
)

export const SecretAllowedHostSchema = z
  .string()
  .trim()
  .superRefine((host, ctx) => {
    if (host.length > SECRET_ALLOWED_HOST_MAX_LENGTH) {
      ctx.addIssue({ code: 'custom', message: `Host must be at most ${SECRET_ALLOWED_HOST_MAX_LENGTH} characters` })
      return
    }
    if (!ALLOWED_HOST_PATTERN.test(host) || /^\d+$/.test(host.split('.').pop() ?? '')) {
      ctx.addIssue({
        code: 'custom',
        message: 'Host must be a hostname or a *.wildcard hostname without a scheme, port, path, or IP address',
      })
      return
    }
    if (host.startsWith('*.') && !host.slice(2).includes('.')) {
      ctx.addIssue({
        code: 'custom',
        message: 'Wildcard hosts must cover a domain with at least two labels, such as *.example.com',
      })
    }
  })
  .transform((host) => host.toLowerCase())

export const SetSecretRequestSchema = z
  .object({
    value: SecretValueSchema,
    environment: EnvironmentNameSchema.optional(),
    agentHidden: z.boolean().optional(),
    allowedHosts: z.array(SecretAllowedHostSchema).max(SECRET_ALLOWED_HOSTS_MAX).optional(),
  })
  .superRefine((data, ctx) => {
    const hosts = data.allowedHosts ?? []
    if (data.agentHidden === true) {
      if (hosts.length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Hidden secrets require at least one allowed host',
          path: ['allowedHosts'],
        })
      }
      return
    }
    if (hosts.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'Allowed hosts require agentHidden to be true',
        path: ['allowedHosts'],
      })
    }
  })
  .transform((data) =>
    data.allowedHosts ? { ...data, allowedHosts: [...new Set(data.allowedHosts)] } : data,
  )

export type SetSecretRequest = z.infer<typeof SetSecretRequestSchema>

export const SecretEntrySchema = z.object({
  name: z.string(),
  environment: z.string().nullable(),
  updatedAt: z.number(),
  value: z.string().optional(),
  agentHidden: z.boolean().optional(),
  allowedHosts: z.array(z.string()).optional(),
})

export type SecretEntry = z.infer<typeof SecretEntrySchema>

export const SecretListResponseSchema = z.object({
  items: z.array(SecretEntrySchema),
})

export type SecretListResponse = z.infer<typeof SecretListResponseSchema>
