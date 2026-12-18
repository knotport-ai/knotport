import { expect, it } from 'vitest'
import { SendBody } from '../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-message-params'
import { structuredAgentSessionSendBody } from '../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { CONTEXT_FOOTER } from '../../../../../shared/conversations/inherited-context'
import {
  HOST_TEST_SESSION,
  hostTestOperationId
} from './structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER
} from './structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

it('delivers the exact snapshot once to the provider while journal blocks keep only the request', async () => {
  const rig = await createQueuedMessageTestRig()
  try {
    const inheritedContext = [
      'Inherited context from Group "Release":',
      '',
      '```text',
      'Lee: Ready?',
      'You: Yes.',
      '```',
      '',
      CONTEXT_FOOTER
    ].join('\n')
    const prompt = 'Summarize the decision.'
    const body = SendBody.parse({ ...structuredAgentSessionSendBody(prompt, []), inheritedContext })
    const id = hostTestOperationId()
    const envelope = rig.envelope({ body }, 'agentSession.send', id)
    expect(
      await rig.host.send(QUEUED_RIG_CALLER, { envelope, body, userSend: true })
    ).toMatchObject({ ok: true })
    await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(1))
    const sent = rig.dispatch.mock.calls[0]![0].body
    expect(sent.blocks).toEqual([{ type: 'text', text: `${inheritedContext}\n\n${prompt}` }])
    expect(sent.inheritedContext).toBeUndefined()
    const history = await rig.host.history({ sessionId: HOST_TEST_SESSION, direction: 'tail' })
    expect(history.ok && history.page.items.map((item) => item.body)).toContainEqual(
      expect.objectContaining({ role: 'user', blocks: [{ type: 'text', text: prompt }] })
    )
    await rig.settleAccepted(id, 'opening')
    const followUp = rig.send('And the date?')
    expect(await followUp.result).toMatchObject({ ok: true })
    await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
    expect(rig.dispatch.mock.calls[1]![0].body.blocks).toEqual([
      { type: 'text', text: 'And the date?' }
    ])
    await rig.settleAccepted(followUp.id, 'follow-up')
    expect((await rig.submission(followUp.id))?.dispatchState).toBe('accepted')
    const latest = await rig.host.history({ sessionId: HOST_TEST_SESSION, direction: 'tail' })
    expect(latest.ok && latest.page.items.map((item) => item.body)).toContainEqual(
      expect.objectContaining({ role: 'user', blocks: [{ type: 'text', text: 'And the date?' }] })
    )
  } finally {
    await rig.dispose()
  }
})
