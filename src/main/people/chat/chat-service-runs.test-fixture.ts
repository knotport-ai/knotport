import { randomUUID } from 'node:crypto'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { BotId } from '../../../shared/conversations/chat-view'
import type { MessageSnapshot } from '../../../shared/conversations/chat-wire'
import type { AccountId } from '../../../shared/conversations/people'
import { AVA, BEN, CONV_ID } from './chat-store-test-fixtures'

export class FakeChatAgentRuns {
  private readonly runs = new Map<string, ClaimedAgentRunSnapshot>()
  readonly completedRuns: Record<string, unknown>[] = []
  refuseCompletion = false

  constructor(
    private readonly appendEvent: (
      account: AccountId,
      type: string,
      payload: Record<string, unknown>
    ) => void
  ) {}

  get(runId: string) {
    return this.runs.get(runId)
  }

  queueRun(owner: AccountId, botId: BotId, trigger: MessageSnapshot) {
    const run: ClaimedAgentRunSnapshot = {
      run_id: randomUUID(),
      conversation_id: CONV_ID,
      trigger_message_id: trigger.id,
      delegation_id: null,
      bot_id: botId,
      owner_account_id: owner,
      requester_account_id: owner,
      trigger_kind: 'mention',
      state: 'queued',
      created_at: trigger.created_at,
      claimed_device_id: `dev_${owner}`,
      lease_attempts: 1,
      current_step_label: null,
      lease_token: randomUUID(),
      lease_expires_at: '2027-01-01T00:00:00Z',
      started_at: trigger.created_at,
      frozen_identity: {
        conversation_id: CONV_ID,
        trigger_message_id: trigger.id,
        trigger_message_sequence: trigger.conversation_sequence,
        bot_id: botId,
        owner_account_id: owner,
        requester_account_id: owner,
        requester_display_name: owner === AVA ? 'Ava' : 'Ben',
        is_owner_request: true,
        is_requester_owner_contact: true,
        trigger_kind: 'mention',
        joined_in: false
      }
    }
    this.runs.set(run.run_id, run)
    this.appendEvent(owner, 'agent_run.queued', { ...run })
  }

  finishRun(
    run: ClaimedAgentRunSnapshot,
    outcome: 'completed' | 'quiet' | 'failed',
    replyId: MessageSnapshot['id'] | null,
    failureCode: string | null
  ) {
    for (const member of [AVA, BEN]) {
      this.appendEvent(member, 'agent_run.completed', {
        run_id: run.run_id,
        conversation_id: CONV_ID,
        bot_id: run.bot_id,
        owner_account_id: run.owner_account_id,
        trigger_message_id: run.trigger_message_id,
        outcome,
        reply_message_id: replyId,
        failure_code: failureCode
      })
    }
  }

  respond(
    path: string,
    caller: AccountId,
    body: Record<string, unknown>,
    json: (status: number, data: unknown) => Response
  ): Response {
    if (path === '/v1/cloud/agent-runs/pending') {
      return json(200, {
        runs: [...this.runs.values()].filter(
          (run) => run.owner_account_id === caller && run.state === 'queued'
        )
      })
    }
    if (path.endsWith('/desktop/claim')) {
      const run = typeof body.run_id === 'string' ? this.runs.get(body.run_id) : undefined
      if (!run || run.owner_account_id !== caller || run.state !== 'queued') {
        return json(409, { error: { code: 'RUN_ALREADY_CLAIMED' } })
      }
      run.state = 'claimed'
      return json(200, { run })
    }
    const runId = path.match(/^\/v1\/cloud\/agent-runs\/([^/]+)\/(complete|heartbeat)$/)?.[1]
    const run = runId ? this.runs.get(runId) : undefined
    if (run && run.owner_account_id === caller && body.lease_token === run.lease_token) {
      if (path.endsWith('/complete')) {
        this.completedRuns.push(body)
        if (this.refuseCompletion) {
          return json(503, { error: { code: 'UNAVAILABLE' } })
        }
        const outcome = body.outcome === 'quiet' ? 'quiet' : 'failed'
        const failureCode = typeof body.failure_code === 'string' ? body.failure_code : null
        run.state = outcome
        this.finishRun(run, outcome, null, failureCode)
        return json(200, { run: { ...run, failure_code: failureCode } })
      }
      return json(200, { run })
    }
    return json(404, { error: { code: 'RUN_NOT_FOUND' } })
  }
}
