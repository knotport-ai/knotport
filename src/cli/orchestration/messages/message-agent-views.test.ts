import { expect, it } from 'vitest'
import { checkView, type CheckAgentResult } from './message-agent-views'

const meter =
  '[Knotport meter] elapsed 00:05 · turn 2 · context ? · quota claude ok · host ac-full cpu 12% mem ok · slots 1/3 (run 1/8)'

const mail: CheckAgentResult = {
  messages: [
    {
      id: 'msg_meter_fixture',
      delivery_contract: 'current_delivery',
      type: 'status',
      from_handle: 'dispatch:ctx_1',
      to_handle: 'term_1',
      subject: 'Progress',
      body: 'Halfway.'
    }
  ],
  count: 1,
  next: 'Run knotport orchestration check --wait.'
}

it('ends check text with the meter, after the next step', () => {
  const view = checkView('term_1')
  for (const result of [
    { ...mail, meter },
    { messages: [], count: 0, meter }
  ]) {
    const text = view.text!(view.fields(result), result)
    expect(text.split('\n').at(-1)).toBe(meter)
  }
  const withMail = view.text!(view.fields({ ...mail, meter }), { ...mail, meter })
  expect(withMail).toContain('Halfway.')
  expect(withMail.indexOf('check --wait')).toBeLessThan(withMail.indexOf('[Knotport meter]'))
})

it('gives --json an optional meter field', () => {
  const view = checkView('term_1')
  expect(view.fields({ ...mail, meter }).meter).toBe(meter)
  expect(view.fields(mail)).not.toHaveProperty('meter', expect.anything())
  // An older host's text still ends with a meter, every field unknown.
  const text = view.text!(view.fields(mail), mail)
  expect(text.split('\n').at(-1)).toMatch(/^\[Knotport meter\] elapsed \? · turn \? /)
})
