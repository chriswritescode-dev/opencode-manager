import { z } from 'zod'
import { JsonObjectSchema, JsonValueSchema } from '@opencode-manager/shared/utils'
import { getOpenCodeModelStatePath } from '@opencode-manager/shared/config/env'
import {
  decodeModelPreference,
  toModelPreference,
  type ModelPreference,
  type ModelPreferenceDocument,
} from '@opencode-manager/shared/opencode'
import { readJsonSafe, withFileLock } from '../utils/atomic-json'
import { existingFileMode, writeFileAtomic } from '../utils/fs-safe'

export const ModelSelectionSchema = z.object({
  providerID: z.string().min(1),
  modelID: z.string().min(1),
})

export async function readOpenCodeModelState(): Promise<ModelPreference> {
  const raw = await readJsonSafe(getOpenCodeModelStatePath(), JsonValueSchema, null)
  return toModelPreference(decodeModelPreference(raw))
}

export async function updateOpenCodeModelState(
  mutate: (state: ModelPreferenceDocument) => ModelPreferenceDocument,
): Promise<ModelPreference> {
  const modelStatePath = getOpenCodeModelStatePath()

  return withFileLock(modelStatePath, async () => {
    const raw = await readJsonSafe(modelStatePath, JsonObjectSchema, {})
    const decoded = decodeModelPreference(raw)
    const next = mutate(decoded)

    const mode = await existingFileMode(modelStatePath)
    await writeFileAtomic(
      modelStatePath,
      JSON.stringify({
        ...decoded,
        recent: next.recent,
        favorite: next.favorite,
        variant: next.variant,
      }, null, 2),
      { mode: mode ?? 0o666 },
    )

    return toModelPreference(next)
  })
}
