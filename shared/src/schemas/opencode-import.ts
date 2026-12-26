import { z } from "zod";
import { RepoSchema } from "./repo";

export const OpenCodeImportStatusSchema = z.object({
  configSourcePath: z.string().nullable(),
  configSourcePaths: z.array(z.string()),
  stateSourcePath: z.string().nullable(),
  workspaceConfigPath: z.string(),
  workspaceConfigPathsToRemove: z.array(z.string()),
  workspaceStatePath: z.string(),
  workspaceStateExists: z.boolean(),
});

export const RelinkedReposSchema = z.object({
  repos: z.array(RepoSchema),
  relinkedCount: z.number(),
  existingCount: z.number(),
  nonRepoPathCount: z.number(),
  duplicatePathCount: z.number(),
  errors: z.array(z.object({ path: z.string(), error: z.string() })),
});

export const SyncOpenCodeImportResponseSchema = OpenCodeImportStatusSchema.extend({
  success: z.boolean(),
  message: z.string(),
  serverRestarted: z.boolean(),
  configImported: z.boolean(),
  stateImported: z.boolean(),
  relinkedRepos: RelinkedReposSchema.optional(),
});

export type OpenCodeImportStatus = z.infer<typeof OpenCodeImportStatusSchema>;
export type RelinkedRepos = z.infer<typeof RelinkedReposSchema>;
export type SyncOpenCodeImportResponse = z.infer<typeof SyncOpenCodeImportResponseSchema>;
export type SyncOpenCodeImportResult = OpenCodeImportStatus & Pick<SyncOpenCodeImportResponse, 'configImported' | 'stateImported'>;
