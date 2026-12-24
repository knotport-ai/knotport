// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { syncFirstTabCardJoins, trackFirstTabCardJoin } from './first-tab-card-join'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  document.body.replaceChildren()
})

function card(strips: string): HTMLElement {
  const host = document.createElement('div')
  host.setAttribute('data-workspace-shell-content', '')
  host.innerHTML = strips
  document.body.replaceChildren(host)
  return host
}

function strip(first: 'active' | 'plain', flush = true): string {
  return `<div data-tab-strip-row ${flush ? 'data-tab-strip-flush' : ''}><div class="terminal-tab-strip">
    <div data-tab-strip-slot ${first === 'active' ? 'data-active-tab-slot' : ''}></div>
    <div data-tab-strip-slot ${first === 'plain' ? 'data-active-tab-slot' : ''}></div>
  </div></div>`
}

function track(host: HTMLElement): HTMLElement[] {
  const rows = [...host.querySelectorAll<HTMLElement>('[data-tab-strip-row]')]
  for (const row of rows) {
    cleanups.push(trackFirstTabCardJoin(row)!)
  }
  return rows
}

it('marks the card while its first tab is selected on a flush strip', () => {
  const host = card(strip('active'))
  const [row] = track(host)
  expect(host.hasAttribute('data-first-tab-joined')).toBe(true)

  const [first, second] = row!.querySelectorAll('[data-tab-strip-slot]')
  first!.removeAttribute('data-active-tab-slot')
  second!.setAttribute('data-active-tab-slot', '')
  syncFirstTabCardJoins()
  expect(host.hasAttribute('data-first-tab-joined')).toBe(false)

  first!.setAttribute('data-active-tab-slot', '')
  row!.removeAttribute('data-tab-strip-flush')
  syncFirstTabCardJoins()
  expect(host.hasAttribute('data-first-tab-joined')).toBe(false)
})

it('follows a change on its own, before the next paint', async () => {
  const host = card(strip('plain'))
  const [row] = track(host)
  expect(host.hasAttribute('data-first-tab-joined')).toBe(false)
  row!.querySelector('[data-tab-strip-slot]')!.setAttribute('data-active-tab-slot', '')
  await new Promise((resolve) => setTimeout(resolve))
  expect(host.hasAttribute('data-first-tab-joined')).toBe(true)
})

it('keeps the mark while any strip of a split still joins, and drops it with the last', () => {
  const host = card(strip('active') + strip('plain'))
  track(host)
  expect(host.hasAttribute('data-first-tab-joined')).toBe(true)
  cleanups[1]!()
  expect(host.hasAttribute('data-first-tab-joined')).toBe(true)
  cleanups[0]!()
  expect(host.hasAttribute('data-first-tab-joined')).toBe(false)
})

it('leaves a pinned home tab beside the strip to stand for the first one', () => {
  const host = card(
    `<div data-tab-strip-row data-tab-strip-flush><div data-pinned-home-slot><div data-tab-strip-slot></div></div>
     <div class="terminal-tab-strip" data-pinned-home-adjacent><div data-active-tab-slot></div></div></div>`
  )
  const [row] = track(host)
  expect(host.hasAttribute('data-first-tab-joined')).toBe(false)
  row!.querySelector('[data-tab-strip-slot]')!.setAttribute('data-active-tab-slot', '')
  syncFirstTabCardJoins()
  expect(host.hasAttribute('data-first-tab-joined')).toBe(true)
})
