import { afterEach, expect, it, vi } from 'vitest'
import type { AgentSessionModelCatalogResult } from '../../../../../shared/agent-session/agent-session-model-catalog-wire'

// Perf contract (task_3fff953236d0, the sidebar startup audit): overlapping preloads asked the host for
// every registered agent's list again, 56 reads for 28 agents at startup. One read per agent stays in
// flight; only a preload sent after the host's lists were dropped asks again.

const call = vi.hoisted(() => vi.fn())
vi.mock('../requests/structured-agent-session-call', () => ({ callStructuredAgentSession: call }))

const {
  forgetHostModelCatalogSnapshots,
  preloadHostModelCatalogSnapshots,
  resetHostModelCatalogSnapshotsForTests
} = await import('./host-model-catalog-snapshots')

const LOCAL = { kind: 'local' } as const
const AGENTS = ['codex', 'claude', 'pi']

afterEach(() => {
  resetHostModelCatalogSnapshotsForTests()
  call.mockReset()
})

it('sends one read per agent for overlapping preloads, and a new one after a forget', async () => {
  let answer!: () => void
  const answered = new Promise<void>((resolve) => {
    answer = resolve
  })
  call.mockImplementation(async (): Promise<AgentSessionModelCatalogResult> => {
    await answered
    return { models: [] } as unknown as AgentSessionModelCatalogResult
  })

  const first = preloadHostModelCatalogSnapshots(LOCAL, AGENTS, { savedOnly: true })
  const second = preloadHostModelCatalogSnapshots(LOCAL, AGENTS, { savedOnly: true })
  expect(call).toHaveBeenCalledTimes(3)

  forgetHostModelCatalogSnapshots(LOCAL)
  const afterForget = preloadHostModelCatalogSnapshots(LOCAL, ['codex'], { savedOnly: true })
  expect(call).toHaveBeenCalledTimes(4)

  answer()
  await Promise.all([first, second, afterForget])
})
