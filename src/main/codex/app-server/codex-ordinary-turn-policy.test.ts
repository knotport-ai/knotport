import { expect, it } from 'vitest'
import { codexTurnPermission } from '../structured/turns/codex-structured-turn-permission'
import { matchesOrdinaryCodexTurnPolicy } from './codex-ordinary-turn-policy'

it('admits native Ask and Full requests only under their independently bound modes', () => {
  const session = { connection: { request: async () => ({}) } } as Parameters<
    typeof codexTurnPermission
  >[0]
  const ask = codexTurnPermission(session, 'ask')
  const full = codexTurnPermission(session, 'full-access')
  expect(ask).toMatchObject({
    sandboxPolicy: { type: 'readOnly' },
    approvalPolicy: 'on-request',
    approvalsReviewer: 'user'
  })
  expect(full).toEqual({ sandboxPolicy: { type: 'dangerFullAccess' }, approvalPolicy: 'never' })
  expect(matchesOrdinaryCodexTurnPolicy('ask', ask)).toBe(true)
  expect(matchesOrdinaryCodexTurnPolicy('full-access', full)).toBe(true)
  expect(matchesOrdinaryCodexTurnPolicy('ask', full)).toBe(false)
  expect(matchesOrdinaryCodexTurnPolicy('ask', { ...ask, approvalPolicy: 'never' })).toBe(false)
  expect(matchesOrdinaryCodexTurnPolicy(undefined, full)).toBe(false)
})
