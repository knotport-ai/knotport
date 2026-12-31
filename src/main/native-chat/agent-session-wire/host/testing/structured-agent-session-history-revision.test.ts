// What a saved cursor stays good under: appends keep it, a clear or a rewind of any kind ends it.
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AgentJournalItemBody } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { HOST_TEST_SESSION as CHAT } from './structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import {
  clearRigChat,
  rewindRigChat,
  writeRigTurn
} from './structured-agent-session-rewind-rig.test-fixture'

let rig: QueuedMessageTestRig
beforeEach(async () => {
  rig = await createQueuedMessageTestRig({ rewind: async () => ({ ok: true }), restartable: true })
})
afterEach(() => rig.dispose())

const reply: AgentJournalItemBody = {
  kind: 'message',
  role: 'assistant',
  blocks: [{ type: 'text', text: 'Done.' }]
}
const revision = async () => (await rig.host.journalReads(CHAT)).historyRevision()

it('stays while a chat is only added to, and changes with every rewind', async () => {
  await writeRigTurn(rig, CHAT, 'one', [reply])
  const first = await revision()
  expect(first).toEqual({ epoch: rig.journal(CHAT).cursor().epoch, revision: 0 })
  const [two] = await writeRigTurn(rig, CHAT, 'two', [reply])
  expect(await revision()).toEqual(first)
  await rewindRigChat(rig, CHAT, two!)
  const rewound = await revision()
  expect(rewound.epoch).not.toBe(first.epoch)
  expect(rewound.revision).toBeGreaterThan(0)
})

it('tells a rewind within a cleared chat, whose public epoch stays', async () => {
  await writeRigTurn(rig, CHAT, 'one', [reply])
  const before = await revision()
  await clearRigChat(rig, CHAT)
  const cleared = await revision()
  await writeRigTurn(rig, CHAT, 'two', [reply])
  const [three] = await writeRigTurn(rig, CHAT, 'three', [reply])
  expect(await revision()).toEqual(cleared)
  await rewindRigChat(rig, CHAT, three!)
  const rewound = await revision()
  expect(rewound.epoch).toBe(cleared.epoch)
  expect(rewound.revision).toBeGreaterThan(cleared.revision)
  await writeRigTurn(rig, CHAT, 'four', [reply])
  expect(await revision()).toEqual(rewound)
  expect([before.epoch, before.revision]).toEqual([expect.any(String), 0])
})
