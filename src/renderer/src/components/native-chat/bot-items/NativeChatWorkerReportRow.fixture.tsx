import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { WorkerReportNote } from '../../../../../shared/bots/bot-worker-report-note'
import { NativeChatWorkerReportRow } from './NativeChatWorkerReportRow'

function note(overrides: Partial<WorkerReportNote>): WorkerReportNote {
  return {
    messageId: 'msg_1',
    worker: 'Check the paper before resubmission',
    agent: 'claude',
    outcome: 'finished',
    report:
      'Paper checked\n\nThe draft is **two pages over** the limit and three references have no venue.\n\n- Move the ablation table to the appendix\n- Add the missing venues',
    at: new Date(2026, 10, 9, 6, 19).getTime(),
    ...overrides
  }
}

const rows = (
  <div className="space-y-1">
    <NativeChatWorkerReportRow note={note({})} />
    <NativeChatWorkerReportRow
      note={note({
        messageId: 'msg_2',
        agent: 'codex',
        outcome: 'couldNotFinish',
        worker: 'Compare the three hosting plans, their limits and their yearly prices',
        report: 'Stopped: two of the pricing pages need a sign-in.'
      })}
    />
  </div>
)

export const states = defineFixture({ width: 560, render: () => rows })
export const narrow = defineFixture({ width: 300, render: () => rows })
