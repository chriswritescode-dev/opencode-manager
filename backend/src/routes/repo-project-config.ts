import { Hono } from 'hono'
import type { Context } from 'hono'
import type { Database } from 'bun:sqlite'
import type { z, ZodType } from 'zod'
import type { Repo } from '@opencode-manager/shared/types'
import { UpdateProjectActionsRequestSchema, UpdateWorktreeSetupRequestSchema, TrustRepoConfigRequestSchema, MoveProjectItemRequestSchema, RunProjectActionRequestSchema } from '@opencode-manager/shared/schemas'
import type { GitAuthService } from '../services/git-auth'
import type { OpenCodeClient } from '../services/opencode/client'
import type { TerminalService } from '../services/terminal'
import { ProjectConfigError, type ProjectConfigService } from '../services/project-config'
import { handleServiceError } from '../utils/route-helpers'
import { resolveRepoRequestDirectory } from './repo-directory'

export interface RepoProjectConfigDeps {
  database: Database
  gitAuthService: GitAuthService
  openCodeClient: OpenCodeClient
  projectConfigService: ProjectConfigService
  terminalService: TerminalService
}

type MutationBodyResult<T> = { ok: true; data: T } | { ok: false; response: Response }

async function parseMutationBody<S extends ZodType>(c: Context, schema: S): Promise<MutationBodyResult<z.infer<S>>> {
  const body = await c.req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return { ok: false, response: c.json({ error: 'Invalid request', details: parsed.error.flatten() }, 400) }
  }
  return { ok: true, data: parsed.data }
}

export function createRepoProjectConfigRoutes(
  database: Database,
  gitAuthService: GitAuthService,
  openCodeClient: OpenCodeClient,
  projectConfigService: ProjectConfigService,
  terminalService: TerminalService,
) {
  const deps: RepoProjectConfigDeps = {
    database,
    gitAuthService,
    openCodeClient,
    projectConfigService,
    terminalService,
  }
  const app = new Hono()

  async function withResolvedRepo(
    c: Context,
    repoId: string,
    directory: string | undefined,
    handler: (resolved: { repo: Repo; directory: string }) => Response | Promise<Response>,
  ): Promise<Response> {
    const resolved = await resolveRepoRequestDirectory(c, deps, repoId, directory, {
      allowAssistant: false,
    })
    if (resolved instanceof Response) return resolved

    try {
      return await handler(resolved)
    } catch (error: unknown) {
      return handleServiceError(c, error, 'Project config request failed', ProjectConfigError)
    }
  }

  app.get('/:id/project-config', (c) =>
    withResolvedRepo(c, c.req.param('id'), c.req.query('directory'), async (resolved) =>
      c.json(await deps.projectConfigService.getConfig(resolved.repo, resolved.directory)),
    ),
  )

  app.put('/:id/project-config/actions', async (c) => {
    const parsed = await parseMutationBody(c, UpdateProjectActionsRequestSchema)
    if (!parsed.ok) return parsed.response

    return withResolvedRepo(c, c.req.param('id'), c.req.query('directory'), async (resolved) => {
      const projectRepo = await deps.projectConfigService.resolveProjectRepo(resolved.repo)
      deps.projectConfigService.setPersonalActions(projectRepo, parsed.data.actions)
      return c.json(await deps.projectConfigService.getConfig(resolved.repo, resolved.directory))
    })
  })

  app.put('/:id/project-config/worktree-setup', async (c) => {
    const parsed = await parseMutationBody(c, UpdateWorktreeSetupRequestSchema)
    if (!parsed.ok) return parsed.response

    return withResolvedRepo(c, c.req.param('id'), c.req.query('directory'), async (resolved) => {
      const projectRepo = await deps.projectConfigService.resolveProjectRepo(resolved.repo)
      deps.projectConfigService.setPersonalSetup(projectRepo, parsed.data.commands)
      return c.json(await deps.projectConfigService.getConfig(resolved.repo, resolved.directory))
    })
  })

  app.post('/:id/project-config/trust', async (c) => {
    const parsed = await parseMutationBody(c, TrustRepoConfigRequestSchema)
    if (!parsed.ok) return parsed.response

    return withResolvedRepo(c, c.req.param('id'), parsed.data.directory, async (resolved) => {
      await deps.projectConfigService.trustRepoFile(resolved.repo, resolved.directory, parsed.data.hash)
      return c.json(await deps.projectConfigService.getConfig(resolved.repo, resolved.directory))
    })
  })

  app.post('/:id/project-config/move', async (c) => {
    const parsed = await parseMutationBody(c, MoveProjectItemRequestSchema)
    if (!parsed.ok) return parsed.response

    return withResolvedRepo(c, c.req.param('id'), parsed.data.directory, async (resolved) => {
      await deps.projectConfigService.moveItem(resolved.repo, resolved.directory, parsed.data)
      return c.json(await deps.projectConfigService.getConfig(resolved.repo, resolved.directory))
    })
  })

  app.post('/:id/project-config/actions/:actionId/run', async (c) => {
    const parsed = await parseMutationBody(c, RunProjectActionRequestSchema)
    if (!parsed.ok) return parsed.response

    return withResolvedRepo(c, c.req.param('id'), parsed.data.directory, async (resolved) => {
      const response = await deps.projectConfigService.runAction(
        resolved.repo,
        resolved.directory,
        c.req.param('actionId'),
        deps.terminalService,
      )
      return c.json(response)
    })
  })

  return app
}
