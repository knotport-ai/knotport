import { describe, expect, it } from 'vitest'
import type { RpcContext } from '../core'
import type { RpcCallerIdentity } from '../callers/rpc-caller-identity'
import type { RpcCallerScope } from '../callers/rpc-caller-scope'
import { BOT_REQUEST_OUTCOME_METHOD } from './bots-request-outcome'

// A handoff the receiving bot has answered, as the host's orchestration record holds it.
const answerMail = (id: string, body: string) => ({
  id,
  body,
  payload: JSON.stringify({ botAnswer: true, requestId: 'msg_1' })
})
const dbFor = (fromBotId: string | null, replies = [answerMail('msg_2', 'Done.')]) => ({
  getBotRequest: () => ({ from_bot_id: fromBotId }),
  getMessageById: () => ({
    id: 'msg_1',
    thread_id: null,
    from_handle: 'knotport://session/sender',
    to_handle: 'knotport://session/receiver'
  }),
  getThreadMessagesFor: () => replies,
  getBotRequestOutcome: () => 'answered'
})

function readAs(
  caller: RpcCallerIdentity,
  callerScope?: RpcCallerScope,
  fromBotId: string | null = 'bot-asks',
  replies?: ReturnType<typeof answerMail>[]
) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these context fields.
  const context = {
    runtime: { getOrchestrationDb: () => dbFor(fromBotId, replies) },
    caller,
    callerScope,
    pairedDeviceId: caller.kind === 'paired-device' ? caller.deviceId : undefined
  } as unknown as RpcContext
  return BOT_REQUEST_OUTCOME_METHOD.handler({ messageId: 'msg_1' }, context)
}

describe('bots.request.outcome', () => {
  it("reads the answered request in a person's Knotport, a paired desktop's or phone's, and the host CLI", () => {
    const desktop = readAs(
      { kind: 'paired-device', deviceId: 'desktop_b' },
      {
        kind: 'runtime-paired',
        grants: []
      }
    )
    expect(desktop).toMatchObject({ outcome: 'answered', answer: 'Done.', mailIds: ['msg_2'] })
    expect(readAs({ kind: 'paired-device', deviceId: 'phone' }, { kind: 'mobile' })).toEqual(
      desktop
    )
    expect(readAs({ kind: 'desktop' })).toEqual(desktop)
    expect(readAs({ kind: 'local-cli' })).toEqual(desktop)
  })

  it("leaves a project chat's reply mail as its own rows", () => {
    expect(readAs({ kind: 'desktop' }, undefined, null)).toMatchObject({
      answer: 'Done.',
      mailIds: []
    })
  })

  it('names the mail its answer came by: the acceptance, then the result', () => {
    const accepted = answerMail('msg_2', 'On it.')
    const read = (replies: ReturnType<typeof answerMail>[]) =>
      readAs({ kind: 'desktop' }, undefined, 'bot-asks', replies)
    expect(read([])).not.toHaveProperty('answerId')
    expect(read([accepted])).toMatchObject({ answer: 'On it.', answerId: 'msg_2' })
    expect(read([accepted, answerMail('msg_3', 'Done.')])).toMatchObject({
      answer: 'Done.',
      answerId: 'msg_3'
    })
  })

  it('refuses an agent over a paired device', () => {
    expect(() => readAs({ kind: 'paired-device', deviceId: 'desktop_b', agent: true })).toThrow()
  })
})
