// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { submenuArrowLeftOwnedByTarget } from './agent-launch-submenu-keys'

it('lets ← close the submenu except where a field or the effort control uses it', () => {
  const search = document.createElement('input')
  search.setAttribute('cmdk-input', '')
  expect(submenuArrowLeftOwnedByTarget(search)).toBe(false)
  search.value = 'opus'
  expect(submenuArrowLeftOwnedByTarget(search)).toBe(true)
  const group = document.createElement('div')
  group.setAttribute('role', 'radiogroup')
  const pill = document.createElement('button')
  group.appendChild(pill)
  expect(submenuArrowLeftOwnedByTarget(pill)).toBe(true)
  const row = document.createElement('div')
  row.setAttribute('role', 'menuitem')
  expect(submenuArrowLeftOwnedByTarget(row)).toBe(false)
})
