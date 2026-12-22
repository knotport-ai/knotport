// Two agents in one Project collide, the owner decides once, and both go on.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCollabHookPorts } from '../agent-hooks/collab-hook-ports'
import {
  AGENT_TOOL_DECISION_HEADER,
  answerAgentToolPluginHooks,
  CLAUDE_PRE_TOOL_USE_DECISION
} from '../agent-hooks/tool-events/agent-tool-plugin-hooks'
import type {
  ConflictQuestion,
  ConflictVerdict
} from '../people/private-copilot/private-copilot-conflict-evaluator'
import { buildDispatchPreamble } from '../runtime/orchestration/workers/launch/worker-dispatch-preamble'
import { retryDeferredCollabGates, setDeferredCollabGateRetry } from './collab-decision-gates'
import {
  BOT,
  collabTestHost,
  PROJECT,
  REPO_PATH,
  startWorker,
  stopWorker,
  WORKTREE,
  type CollabTestHost
} from './testing/collab-host.test-fixture'

const DISPUTED = 'src/relay/host-id.ts'
const LONG = 'relayHostId is 22 characters'
const SHORT = 'relayHostId is 16 characters'

let host: CollabTestHost

beforeEach(() => {
  host = collabTestHost()
  setCollabHookPorts(host.service)
  setDeferredCollabGateRetry((db) => host.service.retryDeferredGates(db))
})
afterEach(() => {
  setCollabHookPorts(null)
  setDeferredCollabGateRetry(null)
  host.dispose()
})

/** Claude Code asking whether it may edit a file, answered by the real hook endpoint. */
function edit(paneKey: string, file: string): Promise<string | null> {
  return answerAgentToolPluginHooks(
    'claude',
    {
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Edit',
        tool_use_id: `${paneKey}:${file}`,
        tool_input: { file_path: join(REPO_PATH, file), old_string: 'a', new_string: 'b' }
      }
    },
    { [AGENT_TOOL_DECISION_HEADER]: CLAUDE_PRE_TOOL_USE_DECISION },
    { paneKey, worktreeId: WORKTREE, hookEventName: 'PreToolUse' }
  )
}

function collide({ participants }: ConflictQuestion): ConflictVerdict {
  const a = participants.find((entry) => entry.text.includes(LONG))
  const b = participants.find((entry) => entry.text.includes(SHORT))
  if (!a || !b) {
    return { verdict: 'none' }
  }
  return {
    verdict: 'conflict',
    question: 'How long is a relay host id?',
    partyA: a.id,
    partyB: b.id,
    quoteA: LONG,
    quoteB: SHORT,
    why: 'Only one length can pass validation.',
    boundary: 'relay host id validation',
    scopeA: [a.files.indexOf(DISPUTED)],
    scopeB: []
  }
}

describe('two agents with colliding designs in one Project', () => {
  it('asks the owner once, holds only the disputed file, and lets both go on', async () => {
    const { service, db, itemStore, judgeConflict, judgeScope } = host
    const workerB = startWorker(db)
    const a = host.caller('a')
    const b = host.caller('b', { taskId: workerB.taskId })
    judgeConflict.mockImplementation(async (question) => collide(question))
    const conflicts = () =>
      service.consensus.read(PROJECT.id).entries.filter((entry) => entry.state === 'conflicting')
    const cards = () => {
      const uid = conflicts()[0]?.needsYou?.itemUid
      const item = uid ? itemStore.get(uid) : null
      return item?.status === 'needs_you' ? [item] : []
    }

    // Alone, a signal costs nothing.
    const first = service.setSignal(a, {
      intent: 'Loosen relayHostId validation',
      touching: [],
      assumes: [LONG],
      state: 'editing'
    })
    expect(first.check).toBe('idle')
    expect(judgeConflict).not.toHaveBeenCalled()

    expect(await edit(a.paneKey, DISPUTED)).toBeNull()

    const input = {
      intent: 'Add unit tests for relayHostId',
      touching: [],
      assumes: [SHORT],
      state: 'editing' as const
    }
    const second = service.setSignal(b, input)
    expect(second.check).toBe('queued')
    expect(second.peers.map((peer) => peer.label)).toEqual(['Worker a'])
    await vi.waitFor(() => expect(cards()).toHaveLength(1))
    expect(judgeConflict).toHaveBeenCalledTimes(1)
    expect(judgeConflict.mock.calls[0]?.[0].participants).toContainEqual(
      expect.objectContaining({ label: 'Worker a', files: [DISPUTED] })
    )

    expect(conflicts()).toHaveLength(1)
    const [conflict] = conflicts()
    const uid = conflict!.needsYou!.itemUid
    const card = itemStore.get(uid)!
    expect(card).toMatchObject({ ownerBotId: BOT, status: 'needs_you' })
    // Only an item that acts for nobody else reaches the phone's inbox.
    expect(card.actsForAccounts ?? null).toBeNull()
    const cardWords = JSON.stringify(itemStore.events(uid, 0, 50))
    for (const words of [LONG, SHORT, 'Continue separately (known divergence)', 'Not a conflict']) {
      expect(cardWords).toContain(words)
    }

    // Saying it again, or reporting it by hand, never makes a second question.
    service.setSignal(b, input)
    service.challenge(a, {
      target: { signal: second.signal.id },
      because: 'The published format has 22 characters.'
    })
    await vi.waitFor(() => expect(itemStore.get(uid)?.status).toBe('needs_you'))
    expect(conflicts().map((entry) => entry.id)).toEqual([conflict!.id])
    expect(conflicts()[0]?.needsYou?.itemUid).toBe(uid)

    expect(await edit(a.paneKey, DISPUTED)).toContain(`[knotport-consensus:#${conflict!.number}]`)
    expect(await edit(a.paneKey, DISPUTED)).toContain('"permissionDecision":"deny"')
    judgeScope.mockClear()
    expect(await edit(a.paneKey, 'docs/README.md')).toBeNull()
    expect(judgeScope).toHaveBeenCalledTimes(1)
    judgeScope.mockClear()
    expect(await edit('pane-c', DISPUTED)).toBeNull()
    expect(judgeScope).not.toHaveBeenCalled()

    // B still works, so its task keeps running and the gate waits.
    expect(conflicts()[0]?.gates).toEqual([
      { taskId: workerB.taskId, gateId: null, state: 'deferred' }
    ])
    expect(db.getTask(workerB.taskId)?.status).toBe('dispatched')
    stopWorker(db, workerB.dispatchId)
    retryDeferredCollabGates(db)
    expect(conflicts()[0]?.gates).toEqual([
      { taskId: workerB.taskId, gateId: expect.any(String), state: 'open' }
    ])
    expect(db.getTask(workerB.taskId)?.status).toBe('blocked')

    host.mail.length = 0
    host.reply(uid, `Go with Worker a: ${LONG}`)
    await vi.waitFor(() => expect(itemStore.get(uid)?.status).toBe('done'))
    expect(service.consensus.read(PROJECT.id).byId.get(conflict!.id)).toMatchObject({
      state: 'active',
      claim: LONG
    })
    expect(db.listGates({ taskId: workerB.taskId, status: 'resolved' })).toHaveLength(1)
    expect(db.getTask(workerB.taskId)?.status).toBe('ready')

    expect(await edit(a.paneKey, DISPUTED)).toBeNull()
    expect(host.mail.map((entry) => entry.to).sort()).toEqual(['term_a', 'term_b'])
    expect(host.mail[0]?.notice.body).toContain(LONG)

    const brief = buildDispatchPreamble({
      taskId: 'task_next',
      dispatchId: 'ctx_next',
      taskSpec: 'Extend the relay',
      coordinatorHandle: 'term_lead',
      workerHandle: 'term_next',
      activeConsensus: service.indexForWorktree(WORKTREE)
    })
    expect(brief).toContain('--- ACTIVE CONSENSUS ---')
    expect(brief).toContain(`#${conflict!.number} ${LONG}`)
    expect(readFileSync(join(host.folder, 'CONSENSUS.md'), 'utf8')).toContain(LONG)
  })
})
