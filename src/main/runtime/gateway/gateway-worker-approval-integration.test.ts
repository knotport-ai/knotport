import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { OrchestrationWorkerApprovalsFrame } from '../../../shared/orchestration/orchestration-crew'
import type { WorkerApprovalPayload } from '../../../shared/orchestration/approvals/worker-approval-payload'
import {
  createWorkerReleaseFixture,
  workerPaneKey
} from '../rpc/methods/orchestration/worker/release/worker-release.test-fixture'
import { readCrewApprovals } from '../orchestration/crew/crew-query'
import { subscribeWorkerApprovals } from '../orchestration/crew/worker-approval-stream'
import { approvalReportId } from '../orchestration/workers/approvals/worker-approval-report'
import { answerGatewayOrchestration } from './gateway-command-orchestration'
import { GatewayCommandAuthority } from './gateway-command-authority'
import { createGatewayCommandEffect } from './gateway-command-runtime'
import { routeDesktopWorkerApproval } from './gateway-desktop-worker-approval'
import { isGatewayDispatchAnnouncement, readGatewayOrchestration } from './gateway-shadow-sources'
import { GatewayShadowStore } from './gateway-shadow-store'

const local = vi.hoisted(() => ({
  reader: vi.fn(),
  commands: vi.fn()
}))
vi.mock('./gateway-shadow-runtime', () => ({
  getGatewayShadow: local.reader,
  getGatewayCommandAuthority: local.commands
}))

it.each(['phone', 'desktop'] as const)(
  'publishes the winning %s worker approval through the normal desktop feed',
  async (first) => {
    const root = mkdtempSync(join(tmpdir(), 'gateway-worker-'))
    const dbPath = join(root, 'orchestration.sqlite')
    const fallback = join(root, 'bot-work.sqlite')
    const store = new GatewayShadowStore(join(root, 'projection.sqlite'))
    const fixture = createWorkerReleaseFixture(dbPath)
    const { db, runtime } = fixture
    const stop: (() => void)[] = []
    try {
      const { taskId, dispatchId } = await fixture.startWorker()
      const dispatch = db.getDispatchContextById(dispatchId)!
      const mailbox = `run:${dispatch.run_id}`
      const approval: WorkerApprovalPayload = {
        v: 1,
        state: 'open',
        approvalId: 'prompt-fixture',
        worker: { taskId, dispatchId, handle: 'term_worker' },
        summary: { title: 'Test approval', detail: null, reason: null },
        allowedActions: ['allow', 'deny']
      }
      db.insertMessage({
        id: approvalReportId(dispatchId, approval.approvalId, 'open'),
        runId: dispatch.run_id,
        from: approval.worker.handle,
        to: mailbox,
        subject: 'Needs approval',
        type: 'escalation',
        payload: JSON.stringify({ approval })
      })
      expect(await isGatewayDispatchAnnouncement(dbPath, { kind: 'pane', id: workerPaneKey })).toBe(
        true
      )
      expect(
        await isGatewayDispatchAnnouncement(dbPath, { kind: 'pane', id: 'unrelated-pane' })
      ).toBe(false)

      const refresh = async () => {
        store.reconcile('orchestration', await readGatewayOrchestration(dbPath, fallback))
      }
      const snapshot = async () => store.snapshot()
      await refresh()
      const authority = new GatewayCommandAuthority({
        snapshot,
        refresh,
        claim: async (input) => store.claimCommand(input),
        finish: async (input) => store.finishCommand(input),
        resolution: async (id) => store.decisionResolution(id),
        apply: createGatewayCommandEffect(runtime, () => {})
      })
      local.reader.mockReturnValue({ snapshot })
      local.commands.mockReturnValue(authority)
      vi.spyOn(runtime.terminalWorkerApprovals, 'isHeld').mockReturnValue(true)
      const entered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const answer = vi
        .spyOn(runtime.terminalWorkerApprovals, 'answer')
        .mockImplementation(async () => {
          entered.resolve()
          await release.promise
          return { ok: true, approval, reasonDelivered: true }
        })
      const frames: OrchestrationWorkerApprovalsFrame[] = []
      const approvals = (aliases: string[]) => readCrewApprovals(db, aliases)
      stop.push(
        subscribeWorkerApprovals(
          {
            mailboxes: () => [mailbox],
            approvals,
            workers: () => [
              {
                partyKey: dispatch.id,
                label: 'Worker',
                role: 'worker',
                agentKind: 'codex',
                status: 'running',
                approvals: approvals([mailbox])
              }
            ],
            watch: runtime.getCrewReadModelHost().orchestrationDbChanges.subscribe
          },
          (frame) => frames.push(frame)
        )
      )

      const before = store.snapshot()
      const record = before.records.find((entry) => entry.kind === 'attention')!
      const phone = { accountId: 'example-owner', deviceId: 'example-phone' }
      const submit = () =>
        authority.submit(
          {
            schemaVersion: 1,
            clientOperationKey: randomUUID(),
            targetGatewayId: before.cursor.sourceGatewayId,
            authorityEpoch: before.authorityEpoch,
            expectedRevision: record.revision,
            expiresAt: Number.MAX_SAFE_INTEGER,
            type: 'answerDecision',
            attentionId: `worker-approval:${dispatchId}:${approval.approvalId}`,
            answer: { kind: 'choice', choiceId: 'allow' }
          },
          { id: phone.accountId, actor: phone, channel: 'pairedDevice', isCurrentOwner: () => true }
        )
      const desktop = () =>
        routeDesktopWorkerApproval(
          runtime,
          { dispatch: dispatchId, prompt: approval.approvalId, decision: 'deny' },
          () => true
        )
      const winningSubmission = first === 'phone' ? submit() : desktop()
      // Keep the provider answer in flight so a competing client sends against the same revision.
      await Promise.race([
        entered.promise,
        winningSubmission.then(() => {
          throw new Error('The winning submission did not reach the provider')
        })
      ])
      const losingSubmission = first === 'phone' ? desktop() : submit()
      release.resolve()
      const actor =
        first === 'phone'
          ? phone
          : {
              accountId: `local-owner:${before.cursor.sourceGatewayId}`,
              deviceId: `desktop:${before.cursor.sourceGatewayId}`
            }
      if (first === 'phone') {
        expect(await winningSubmission).toMatchObject({ status: 'applied', actor })
        expect(await losingSubmission).toMatchObject({
          ok: false,
          error: { code: 'approval_not_open', data: { resolution: { actor } } }
        })
      } else {
        expect(await winningSubmission).toMatchObject({ ok: true, result: { decision: 'deny' } })
        expect(await losingSubmission).toMatchObject({ status: 'conflict', resolution: { actor } })
      }
      expect(answer).toHaveBeenCalledTimes(1)
      await vi.waitFor(() =>
        expect(frames).toContainEqual(
          expect.objectContaining({
            type: 'approval',
            entry: expect.objectContaining({
              approval: expect.objectContaining({
                outcome: expect.objectContaining({
                  by: 'person',
                  decision: first === 'phone' ? 'allow' : 'deny',
                  actor
                })
              })
            })
          })
        )
      )
    } finally {
      for (const close of stop) {
        close()
      }
      db.close()
      store.close()
      rmSync(root, { recursive: true, force: true })
      vi.restoreAllMocks()
    }
  }
)

it('projects and answers canonical run mail with the same first-answer rule as decision gates', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gateway-run-mail-'))
  const dbPath = join(root, 'orchestration.sqlite')
  const fixture = createWorkerReleaseFixture(dbPath)
  const { db, runtime } = fixture
  try {
    const { dispatchId } = await fixture.startWorker()
    const dispatch = db.getDispatchContextById(dispatchId)!
    const question = db.createQuestion({
      runId: dispatch.run_id,
      dispatchId,
      askerHandle: 'term_worker',
      question: 'Use the fixture?'
    }).question
    const gateTask = db.createTask({ runId: dispatch.run_id, spec: 'Waiting for a gate' })
    const gate = db.createGate({ taskId: gateTask.id, question: 'Proceed with the fixture?' })
    const facts = await readGatewayOrchestration(dbPath, join(root, 'missing-work.sqlite'))
    expect(facts).toContainEqual(
      expect.objectContaining({
        attention: expect.objectContaining({
          id: `mail-question:${question.message_id}`,
          status: 'open',
          target: { kind: 'mail', messageId: question.message_id }
        })
      })
    )
    const target = { kind: 'mail', messageId: question.message_id } as const
    const active = () => undefined
    expect(answerGatewayOrchestration(runtime, target, 'Yes', 'mail', active)).toMatchObject({
      status: 'applied'
    })
    expect(answerGatewayOrchestration(runtime, target, 'No', 'mail', active)).toEqual({
      status: 'conflict',
      resolution: { answer: { kind: 'text', text: 'Yes' } }
    })
    const gateTarget = { kind: 'gate', gateId: gate.id } as const
    expect(answerGatewayOrchestration(runtime, gateTarget, 'Yes', 'gate', active)).toMatchObject({
      status: 'applied'
    })
    expect(answerGatewayOrchestration(runtime, gateTarget, 'No', 'gate', active)).toMatchObject({
      status: 'conflict',
      resolution: { answer: { text: 'Yes' } }
    })
    expect(db.getQuestion(question.message_id)?.answer_body).toBe('Yes')
    expect(db.getGate(gate.id)?.resolution).toBe('Yes')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
    vi.restoreAllMocks()
  }
})
