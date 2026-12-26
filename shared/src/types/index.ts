import { z } from 'zod'
import {
  UserPreferencesSchema,
  SettingsResponseSchema,
  UpdateSettingsRequestSchema,
  CustomCommandSchema,
  OpenCodeConfigFileSchema,
  OpenCodeConfigSourceFileSchema,
  OpenCodeConfigValidationIssueSchema,
  UpdateOpenCodeConfigRequestSchema,
  UpdateOpenCodeConfigPatchRequestSchema,
  ServerEnvVarSchema,
} from '../schemas/settings'
import {
  RepoSchema,
  InternalRepoListResponseSchema,
  CreateRepoRequestSchema,
  DiscoverReposRequestSchema,
  DiscoverReposResponseSchema,
  UpdateRepoRequestSchema,
  CreateRepoWorkspaceRequestSchema,
  DeleteRepoRequestSchema,
  DeleteRepoResultSchema,
  RepoStatusSchema,
  AssistantModeStatusSchema,
  AssistantModeInitRequestSchema,
} from '../schemas/repo'
import {
  RenameBranchRequestSchema,
  DeleteBranchRequestSchema,
  DeleteBranchResultSchema,
  GitStashEntrySchema,
  StashPushRequestSchema,
  StashApplyRequestSchema,
  StashDropRequestSchema,
  GitOperationKindSchema,
  IntegrateBranchRequestSchema,
  IntegrateBranchResultSchema,
  RepoGitIdentitySchema,
} from '../schemas/git'
import {
  FileInfoSchema,
  CreateFileRequestSchema,
  RenameFileRequestSchema,
  FileUploadResponseSchema,
  ChunkedFileInfoSchema,
  FileRangeRequestSchema,
  PatchOperationSchema,
  FilePatchRequestSchema,
  OpenCodeDirectoryFileKindSchema,
  OpenCodeDirectoryFileInfoSchema,
  OpenCodeDirectoryFileContentSchema,
  OpenCodeDirectoryFileInfoResponseSchema,
  OpenCodeDirectoryFileRefResponseSchema,
  InstallOpenCodeDirectoryFilesResultSchema,
} from '../schemas/files'
import {
  DirectoryEntrySchema,
  BrowseDirectoryResponseSchema,
  BrowseDirectoryRequestSchema,
} from '../schemas/filesystem'
import {
  NotificationPreferencesSchema,
  PushSubscriptionRequestSchema,
  PushSubscriptionRecordSchema,
  PushNotificationPayloadSchema,
} from '../schemas/notifications'
import {
  AssistantNotificationPrioritySchema,
  AssistantNotificationRequestSchema,
  AssistantNotificationResponseSchema,
  AssistantSettingsPatchSchema,
} from '../schemas/internal-assistant'

export type UserPreferences = z.infer<typeof UserPreferencesSchema>
export type SettingsResponse = z.infer<typeof SettingsResponseSchema>
export type UpdateSettingsRequest = z.infer<typeof UpdateSettingsRequestSchema>
export type CustomCommand = z.infer<typeof CustomCommandSchema>
export type ServerEnvVar = z.infer<typeof ServerEnvVarSchema>
export type OpenCodeConfigFile = z.infer<typeof OpenCodeConfigFileSchema>
export type { OpenCodeConfigSourceName } from '../config/defaults'
export type OpenCodeConfigSourceFile = z.infer<typeof OpenCodeConfigSourceFileSchema>
export type OpenCodeConfigValidationIssue = z.infer<typeof OpenCodeConfigValidationIssueSchema>
export type UpdateOpenCodeConfigRequest = z.infer<typeof UpdateOpenCodeConfigRequestSchema>
export type UpdateOpenCodeConfigPatchRequest = z.infer<typeof UpdateOpenCodeConfigPatchRequestSchema>

export type Repo = z.infer<typeof RepoSchema>
export type InternalRepoListResponse = z.infer<typeof InternalRepoListResponseSchema>
export type CreateRepoRequest = z.infer<typeof CreateRepoRequestSchema>
export type DiscoverReposRequest = z.infer<typeof DiscoverReposRequestSchema>
export type DiscoverReposResponse = z.infer<typeof DiscoverReposResponseSchema>
export type RepoStatus = z.infer<typeof RepoStatusSchema>
export type UpdateRepoRequest = z.infer<typeof UpdateRepoRequestSchema>
export type CreateRepoWorkspaceRequest = z.infer<typeof CreateRepoWorkspaceRequestSchema>
export type DeleteRepoRequest = z.infer<typeof DeleteRepoRequestSchema>
export type DeleteRepoResult = z.infer<typeof DeleteRepoResultSchema>
export type AssistantModeStatus = z.infer<typeof AssistantModeStatusSchema>
export type AssistantModeInitRequest = z.infer<typeof AssistantModeInitRequestSchema>

export type RenameBranchRequest = z.infer<typeof RenameBranchRequestSchema>
export type DeleteBranchRequest = z.infer<typeof DeleteBranchRequestSchema>
export type DeleteBranchResult = z.infer<typeof DeleteBranchResultSchema>
export type GitStashEntry = z.infer<typeof GitStashEntrySchema>
export type StashPushRequest = z.infer<typeof StashPushRequestSchema>
export type StashApplyRequest = z.infer<typeof StashApplyRequestSchema>
export type StashDropRequest = z.infer<typeof StashDropRequestSchema>
export type GitOperationKind = z.infer<typeof GitOperationKindSchema>
export type { GitBranch, GitCommit, CommitFile, CommitDetails, FileDiffResponse, GitFileStatus, GitFileStatusType, GitOperationState, GitStatusResponse } from './git'
export type IntegrateBranchRequest = z.infer<typeof IntegrateBranchRequestSchema>
export type IntegrateBranchResult = z.infer<typeof IntegrateBranchResultSchema>
export type RepoGitIdentity = z.infer<typeof RepoGitIdentitySchema>

export type FileInfo = z.infer<typeof FileInfoSchema>
export type CreateFileRequest = z.infer<typeof CreateFileRequestSchema>
export type RenameFileRequest = z.infer<typeof RenameFileRequestSchema>
export type FileUploadResponse = z.infer<typeof FileUploadResponseSchema>
export type ChunkedFileInfo = z.infer<typeof ChunkedFileInfoSchema>
export type FileRangeRequest = z.infer<typeof FileRangeRequestSchema>
export type PatchOperation = z.infer<typeof PatchOperationSchema>
export type FilePatchRequest = z.infer<typeof FilePatchRequestSchema>
export type OpenCodeDirectoryFileKind = z.infer<typeof OpenCodeDirectoryFileKindSchema>
export type OpenCodeDirectoryFileInfo = z.infer<typeof OpenCodeDirectoryFileInfoSchema>
export type OpenCodeDirectoryFileContent = z.infer<typeof OpenCodeDirectoryFileContentSchema>
export type OpenCodeDirectoryFileInfoResponse = z.infer<typeof OpenCodeDirectoryFileInfoResponseSchema>
export type OpenCodeDirectoryFileRefResponse = z.infer<typeof OpenCodeDirectoryFileRefResponseSchema>
export type InstallOpenCodeDirectoryFilesResult = z.infer<typeof InstallOpenCodeDirectoryFilesResultSchema>

export type DirectoryEntry = z.infer<typeof DirectoryEntrySchema>
export type BrowseDirectoryResponse = z.infer<typeof BrowseDirectoryResponseSchema>
export type BrowseDirectoryRequest = z.infer<typeof BrowseDirectoryRequestSchema>

export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>
export type PushSubscriptionRequest = z.infer<typeof PushSubscriptionRequestSchema>
export type PushSubscriptionRecord = z.infer<typeof PushSubscriptionRecordSchema>
export type PushNotificationPayload = z.infer<typeof PushNotificationPayloadSchema>

export type AssistantNotificationPriority = z.infer<typeof AssistantNotificationPrioritySchema>
export type AssistantNotificationRequest = z.infer<typeof AssistantNotificationRequestSchema>
export type AssistantNotificationResponse = z.infer<typeof AssistantNotificationResponseSchema>
export type AssistantSettingsPatch = z.infer<typeof AssistantSettingsPatchSchema>

export { FetchError } from './errors'
export type { ApiErrorResponse, ApiErrorCode, GitErrorCode } from './errors'
export { BLOCKED_SERVER_ENV_KEYS } from '../schemas/settings'

export interface SuccessResponse {
  success: boolean
}

export type { SSHHostKeyRequest, SSHHostKeyResponse, TrustedSSHHost } from '../schemas/ssh'
export type { GitCredential, GitIdentityProfile } from '../schemas/settings'

export type {
  ScheduleMode,
  ScheduleWorkspaceMode,
  ScheduleRunWorktreesMode,
  ScheduleWorktree,
  RemoveScheduleWorktreesRequest,
  SchedulePermissionConfig,
  ScheduleSandboxConfig,
  ScheduleRunTriggerSource,
  ScheduleRunStatus,
  ScheduleSkillMetadata,
  ScheduleMcpServer,
  ScheduleMcpServerConfig,
  ScheduleJob,
  ScheduleRun,
  ScheduleRunSummary,
  ScheduleJobWithRepo,
  ScheduleRunWithContext,
  UnreadScheduleRun,
  UnreadScheduleRunsResponse,
  CreateScheduleJobRequest,
  UpdateScheduleJobRequest,
  PromptTemplate,
  CreatePromptTemplateRequest,
  UpdatePromptTemplateRequest,
} from '../schemas/schedule'

export type {
  SkillScope,
  SkillFrontmatter,
  CreateSkillRequest,
  UpdateSkillRequest,
  SkillFileInfo,
  SkillFileInfoResponse,
  InstallSkillFromGithubRequest,
  InstallSkillUploadRequest,
  InstallSkillUploadManifestEntry,
  InstallSkillResponse,
} from '../schemas/skills'
export {
  SKILL_NAME_REGEX,
  SkillNameSchema,
  SkillScopeSchema,
  SkillFrontmatterSchema,
  CreateSkillRequestSchema,
  UpdateSkillRequestSchema,
  SkillFileInfoSchema,
  SkillFileInfoResponseSchema,
  InstallSkillFromGithubRequestSchema,
  InstallSkillUploadRequestSchema,
  InstallSkillUploadManifestEntrySchema,
  InstallSkillResponseSchema,
} from '../schemas/skills'

export type {
  TerminalKind,
  TerminalInfo,
  CreateTerminalRequest,
  ResizeTerminalRequest,
} from '../schemas/terminal'

export type {
  PreviewPort,
  PreviewPortsResponse,
  CreatePreviewSessionRequest,
  CreatePreviewSessionResponse,
} from '../schemas/preview'

export type {
  ProjectActionIcon,
  ProjectAction,
  WorktreeSetupCommands,
  ProjectItemSource,
  RepoProjectFile,
  ProjectConfigResponse,
  UpdateProjectActionsRequest,
  UpdateWorktreeSetupRequest,
  TrustRepoConfigRequest,
  MoveProjectItemRequest,
  RunProjectActionRequest,
  RunProjectActionResponse,
  WorktreeSetupResult,
} from '../schemas/project-config'
