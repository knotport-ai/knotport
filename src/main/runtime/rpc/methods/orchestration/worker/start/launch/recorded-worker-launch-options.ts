import { z } from 'zod'
import { lazyZodSchema } from '../../../../../../../../shared/schema/lazy-zod-schema'

const RecordedStartOptions = lazyZodSchema(() =>
  z.looseObject({
    agent: z.string().nullish(),
    resolvedWorktreeId: z.string().nullish(),
    worktree: z.string().nullish(),
    name: z.string().nullish(),
    repo: z.string().nullish(),
    baseBranch: z.string().nullish(),
    displayName: z.string().nullish(),
    comment: z.string().nullish(),
    setup: z.string().nullish(),
    setupSource: z.string().nullish(),
    launch: z
      .looseObject({
        requested: z
          .looseObject({
            agent: z.string().nullish(),
            model: z.string().nullish(),
            effort: z.string().nullish()
          })
          .nullish()
      })
      .nullish()
  })
)

type RecordedNewWorkspace = {
  worktree: 'new-child' | 'new-top-level'
  name?: string
  repo?: string
  baseBranch?: string
  displayName?: string
  comment?: string
  setup?: 'run' | 'skip' | 'inherit'
}

export type RecordedWorkerLaunchOptions = {
  agent?: string
  requestedAgent?: string
  model?: string
  effort?: string
  resolvedWorktreeId?: string
  newWorkspace?: RecordedNewWorkspace
}

const nonEmptyOption = (value: string | null | undefined): string | undefined =>
  value?.trim() || undefined

export function parseRecordedWorkerLaunchOptions(raw: string): RecordedWorkerLaunchOptions {
  let decoded: unknown
  try {
    decoded = JSON.parse(raw)
  } catch {
    return {}
  }
  const parsed = RecordedStartOptions.safeParse(decoded)
  if (!parsed.success) {
    return {}
  }
  const requested = parsed.data.launch?.requested
  const requestedAgent = nonEmptyOption(requested?.agent)
  const { worktree, name, repo, baseBranch, displayName, comment, setup, setupSource } = parsed.data
  const newWorkspace: RecordedNewWorkspace | undefined =
    worktree === 'new-child' || worktree === 'new-top-level'
      ? {
          worktree,
          name: name ?? undefined,
          repo: repo ?? undefined,
          baseBranch: baseBranch ?? undefined,
          displayName: displayName ?? undefined,
          comment: comment ?? undefined,
          ...(setupSource === 'explicit_request' &&
          (setup === 'run' || setup === 'skip' || setup === 'inherit')
            ? { setup }
            : {})
        }
      : undefined
  return {
    agent: nonEmptyOption(parsed.data.agent) ?? requestedAgent,
    requestedAgent,
    model: nonEmptyOption(requested?.model),
    effort: nonEmptyOption(requested?.effort),
    resolvedWorktreeId: nonEmptyOption(parsed.data.resolvedWorktreeId),
    ...(newWorkspace ? { newWorkspace } : {})
  }
}
