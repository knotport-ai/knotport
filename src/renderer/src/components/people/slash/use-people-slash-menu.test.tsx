// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PeopleSlashContext } from '../../../../../shared/conversations/people-slash-commands'
import {
  peopleSlashArgumentRows,
  peopleSlashListRows,
  usePeopleSlashMenu,
  type PeopleSlashDiscussPair,
  type PeopleSlashKeyEvent
} from './use-people-slash-menu'

const GROUP: PeopleSlashContext = {
  kind: 'group',
  mentionableBots: 2,
  ownBotsHere: 1,
  peerBotsHere: 2,
  localBots: 1,
  privateMode: false,
  documents: true,
  closed: false,
  canInvite: true
}
const PAIRS: PeopleSlashDiscussPair[] = [
  {
    key: 'a',
    from: { botId: 'own', name: 'Superagent', hostId: 'local' },
    to: { botId: 'research', name: 'Research', ownerName: 'Ben' }
  },
  {
    key: 'b',
    from: { botId: 'own', name: 'Superagent', hostId: 'local' },
    to: { botId: 'metrics', name: 'Metrics', ownerName: 'Ben' }
  }
]

function key(name: string): PeopleSlashKeyEvent {
  return {
    key: name,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    nativeEvent: { isComposing: false },
    preventDefault: vi.fn()
  }
}

function setup(text: string, context: PeopleSlashContext = GROUP) {
  const write = vi.fn()
  const run = vi.fn()
  const hook = renderHook(
    ({ draft }) =>
      usePeopleSlashMenu({
        kind: 'group',
        context,
        pairs: PAIRS,
        text: draft,
        caret: draft.length,
        write,
        run
      }),
    { initialProps: { draft: text } }
  )
  const press = (name: string) => {
    let handled = false
    act(() => {
      handled = hook.result.current.handleKeyDown(key(name))
    })
    return handled
  }
  return { hook, write, run, press }
}

describe('peopleSlashListRows', () => {
  it('groups the full list under Bots and This Group', () => {
    const rows = peopleSlashListRows('group', GROUP, '')
    expect(rows.map((row) => row.key)).toEqual([
      'heading:bots',
      'command:ask',
      'command:delegate',
      'command:discuss',
      'command:summarize',
      'heading:chat',
      'command:doc',
      'command:invite'
    ])
  })

  it('folds the Bot commands into one line when no Bot can act here', () => {
    const rows = peopleSlashListRows('direct', { ...GROUP, mentionableBots: 0, localBots: 0 }, '')
    expect(rows.map((row) => row.key)).toEqual([
      'heading:bots',
      'note:add-bot',
      'heading:chat',
      'command:doc',
      'command:private'
    ])
  })

  it('drops headings once typing starts and says when nothing matches', () => {
    expect(peopleSlashListRows('group', GROUP, 'su').map((row) => row.key)).toEqual([
      'command:summarize'
    ])
    expect(peopleSlashListRows('group', GROUP, 'zzz')).toEqual([
      { kind: 'note', key: 'note:no-match', note: 'no-match', query: 'zzz' }
    ])
  })
})

describe('peopleSlashArgumentRows', () => {
  it('offers each pair of Bots for /discuss and asks for a topic', () => {
    const rows = peopleSlashArgumentRows('group', GROUP, { id: 'discuss', argument: '' }, PAIRS)
    expect(rows.map((row) => row.key)).toEqual([
      'heading:pairs',
      'pair:a',
      'pair:b',
      'note:needs-topic'
    ])
  })

  it('keeps a greyed /discuss as one row with its reason', () => {
    const rows = peopleSlashArgumentRows(
      'group',
      { ...GROUP, peerBotsHere: 0 },
      { id: 'discuss', argument: 'pricing' },
      []
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: 'command',
      availability: { ready: false, reason: 'needs-second-bot' }
    })
  })
})

describe('usePeopleSlashMenu keys', () => {
  it('leaves Enter to the composer when nothing matches', () => {
    const { press, run } = setup('/zzz')
    expect(press('Enter')).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it('stays closed for a path', () => {
    const { hook, press } = setup('/usr/local/bin')
    expect(hook.result.current.open).toBe(false)
    expect(press('Enter')).toBe(false)
  })

  it('runs a ready command and completes one that needs an argument', () => {
    const summarize = setup('/sum')
    expect(summarize.press('Enter')).toBe(true)
    expect(summarize.run).toHaveBeenCalledWith('summarize', '', null)
    const discuss = setup('/dis')
    expect(discuss.press('Enter')).toBe(true)
    expect(discuss.write).toHaveBeenCalledWith('/discuss ', 9)
    expect(discuss.run).not.toHaveBeenCalled()
    const tab = setup('/inv')
    expect(tab.press('Tab')).toBe(true)
    expect(tab.write).toHaveBeenCalledWith('/invite ', 8)
  })

  it('consumes Enter on a greyed row without running it', () => {
    const { press, run } = setup('/discuss', { ...GROUP, peerBotsHere: 0 })
    expect(press('Enter')).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })

  it('runs /discuss with the highlighted pair once there is a topic', () => {
    const empty = setup('/discuss ')
    expect(empty.press('Enter')).toBe(true)
    expect(empty.run).not.toHaveBeenCalled()
    const { press, run, hook } = setup('/discuss pricing')
    expect(hook.result.current.activeKey).toBe('pair:a')
    press('ArrowDown')
    expect(hook.result.current.activeKey).toBe('pair:b')
    press('Enter')
    expect(run).toHaveBeenCalledWith('discuss', 'pricing', PAIRS[1])
  })

  it('stays closed after Esc until the draft stops starting with /', () => {
    const { hook, press } = setup('/sum')
    expect(press('Escape')).toBe(true)
    expect(hook.result.current.open).toBe(false)
    hook.rerender({ draft: '/summ' })
    expect(hook.result.current.open).toBe(false)
    hook.rerender({ draft: '' })
    hook.rerender({ draft: '/' })
    expect(hook.result.current.open).toBe(true)
  })

  it('moves the highlight over greyed rows too, so their reasons can be read', () => {
    const { hook, press } = setup('/', { ...GROUP, peerBotsHere: 0 })
    expect(hook.result.current.activeKey).toBe('command:ask')
    press('ArrowDown')
    press('ArrowDown')
    expect(hook.result.current.activeKey).toBe('command:discuss')
    press('ArrowUp')
    press('ArrowUp')
    press('ArrowUp')
    expect(hook.result.current.activeKey).toBe('command:invite')
  })
})
