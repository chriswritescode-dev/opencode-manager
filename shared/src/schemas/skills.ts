import { z } from 'zod'

export const SKILL_NAME_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/

export const SkillNameSchema = z.string()
  .min(1)
  .max(64)
  .regex(SKILL_NAME_REGEX, 'Skill name must be lowercase alphanumeric with hyphens only (e.g., my-skill)')

export const SkillScopeSchema = z.enum(['global', 'project'])
export type SkillScope = z.infer<typeof SkillScopeSchema>

export const SkillFrontmatterSchema = z.object({
  name: SkillNameSchema,
  description: z.string().min(1).max(1024),
})

export type SkillFrontmatter = z.infer<typeof SkillFrontmatterSchema>

export const CreateSkillRequestSchema = z.object({
  name: SkillNameSchema,
  description: z.string().min(1).max(1024),
  body: z.string(),
  scope: SkillScopeSchema,
  repoId: z.number().optional(),
})

export type CreateSkillRequest = z.infer<typeof CreateSkillRequestSchema>

export const UpdateSkillRequestSchema = z.object({
  description: z.string().min(1).max(1024).optional(),
  body: z.string().optional(),
})

export type UpdateSkillRequest = z.infer<typeof UpdateSkillRequestSchema>

export const SkillFileInfoSchema = z.object({
  name: z.string(),
  description: z.string(),
  body: z.string(),
  scope: SkillScopeSchema,
  location: z.string(),
  repoId: z.number().optional(),
  repoName: z.string().optional(),
})

export type SkillFileInfo = z.infer<typeof SkillFileInfoSchema>

export const SkillFileInfoResponseSchema = SkillFileInfoSchema.extend({
  restartRequired: z.boolean().optional(),
})

export type SkillFileInfoResponse = z.infer<typeof SkillFileInfoResponseSchema>

export const InstallSkillFromGithubRequestSchema = z.object({
  sourceType: z.literal('github'),
  url: z.string().url(),
  scope: SkillScopeSchema,
  repoId: z.number().optional(),
  overwrite: z.boolean().optional(),
})
export type InstallSkillFromGithubRequest = z.infer<typeof InstallSkillFromGithubRequestSchema>

export const InstallSkillUploadManifestEntrySchema = z.object({
  fieldName: z.string().min(1),
  relativePath: z.string().min(1),
})
export type InstallSkillUploadManifestEntry = z.infer<typeof InstallSkillUploadManifestEntrySchema>

export const InstallSkillUploadRequestSchema = z.object({
  sourceType: z.literal('upload'),
  scope: SkillScopeSchema,
  repoId: z.number().optional(),
  overwrite: z.boolean().optional(),
})
export type InstallSkillUploadRequest = z.infer<typeof InstallSkillUploadRequestSchema>

export const InstallSkillResponseSchema = z.object({
  skill: SkillFileInfoSchema,
  overwritten: z.boolean(),
  sourceType: z.enum(['github', 'upload']),
  filesInstalled: z.array(z.string()),
  restartRequired: z.boolean().optional(),
})

export type InstallSkillResponse = z.infer<typeof InstallSkillResponseSchema>
