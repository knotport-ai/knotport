import { expect, it } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem, BotItemLinkView } from '../../../../../shared/bots/bot-items'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { knotportItemBoardItem, knotportWorkerBoardItem } from '../board/task-board-items'
import { resolveNodeIdentity } from './node-identity'

const repo = (id: string, displayName: string, remote: string): Repo =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Identity reads only the id, name and remote.
  ({
    id,
    displayName,
    path: `/work/${displayName}`,
    badgeColor: 'neutral',
    addedAt: 0,
    gitRemoteIdentity: {
      canonicalKey: `github.com/${remote}`,
      remoteName: 'origin',
      remoteUrl: `https://github.com/${remote}.git`
    }
  }) as Repo
const repos = [
  repo('repo-k', 'knotport', 'knotport-ai/knotport'),
  repo('repo-o', 'kordi', 'Kordi-AI/Kordi')
]
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The resolver reads the bot as an opaque owner.
const bot = { id: 'bot-1', name: 'kordi dev', hostId: 'local', avatar: null } as unknown as Bot
const dispatch = (agent: string, state: 'working' | 'completed'): BotItemLinkView => ({
  kind: 'dispatch',
  ref: `ctx_${agent}`,
  latest: null,
  title: null,
  state,
  agent,
  host: null,
  startedAt: null,
  settledAt: null,
  report: null,
  pr: null
})
const item = (links: BotItemLinkView[]) =>
  knotportItemBoardItem(
    bot,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Identity reads only links.
    {
      uid: 'uid',
      number: 60,
      title: 'Ship the release',
      status: 'working',
      links,
      lastActivityAt: 1
    } as unknown as BotItem
  )

it('reads a bot task project from its worker, its PR and its linked repository, in that order', () => {
  const linked = item([
    { kind: 'pr', ref: 'Kordi-AI/Kordi#2702', pr: null },
    dispatch('claude', 'completed'),
    dispatch('codex', 'working')
  ])
  expect(resolveNodeIdentity(linked, undefined, repos)).toEqual({
    repo: repos[1],
    bot,
    agent: 'codex'
  })
  expect(
    resolveNodeIdentity(
      linked,
      { workspace: 'repo-k::/work/knotport-wt', account: 'claude' },
      repos
    )
  ).toEqual({ repo: repos[0], bot, agent: 'claude' })
  const issue = item([{ kind: 'url', ref: 'https://github.com/knotport-ai/knotport/issues/60' }])
  expect(resolveNodeIdentity(issue, undefined, repos).repo).toBe(repos[0])
  // Nothing names a project: no mark is invented.
  expect(resolveNodeIdentity(item([]), undefined, repos)).toEqual({ repo: null, bot, agent: null })
})

it('reads a standalone worker from its worktree and agent', () => {
  const worker = knotportWorkerBoardItem({
    paneKey: 'pane',
    dispatchId: 'ctx_123456',
    title: 'Fix chat scroll',
    agentLabel: 'codex',
    dispatchStatus: 'dispatched',
    agentState: 'working',
    worktreeId: 'repo-o::/work/kordi',
    updatedAt: 0
  })
  expect(resolveNodeIdentity(worker, undefined, repos)).toEqual({
    repo: repos[1],
    bot: null,
    agent: 'codex'
  })
})
