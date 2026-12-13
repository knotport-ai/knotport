import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { z } from 'zod'
import { refuse } from './github-broker-error'

export const GITHUB_BROKER_HEAD_SHA = /^[a-f0-9]{40}$/i
const mergePlan = lazyZodSchema(() =>
  z.object({
    method: z.enum(['merge', 'squash', 'rebase']).default('merge'),
    expectedHead: z.string().regex(GITHUB_BROKER_HEAD_SHA).optional(),
    title: z.string().max(1024).optional(),
    message: z.string().max(16_384).optional()
  })
)

export type GithubMergePlan = z.infer<typeof mergePlan>

export function planGithubMerge(input: Record<string, unknown>): GithubMergePlan {
  const result = mergePlan.safeParse(input)
  if (!result.success) {
    refuse('Invalid GitHub pull request merge options')
  }
  return result.data
}
