import { expect, it } from 'vitest'
import { holdWorkIntake, isWorkIntakeHeld } from './work-intake-hold'

it('holds new work until every hold is released, each once', () => {
  expect(isWorkIntakeHeld()).toBe(false)
  const first = holdWorkIntake()
  const second = holdWorkIntake()
  first()
  first()
  expect(isWorkIntakeHeld()).toBe(true)
  second()
  expect(isWorkIntakeHeld()).toBe(false)
})
