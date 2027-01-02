// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useInviteList } from './use-invite-list'

type Item = { id: string }
type Answer = { ok: true; value: Item[] } | { ok: false; error: string }
const items = (...ids: string[]): Answer => ({ ok: true, value: ids.map((id) => ({ id })) })
afterEach(cleanup)

/** Answers arrive in whatever order the test gives them. */
function list() {
  const answers: ((answer: Answer) => void)[] = []
  const read = vi.fn(() => new Promise<Answer>((resolve) => answers.push(resolve)))
  const { result } = renderHook(() => useInviteList<Item, string>(read, (item) => item.id))
  return {
    result,
    answer: (turn: number, answer: Answer) => act(async () => answers[turn]!(answer)),
    ids: () => result.current.items?.map((item) => item.id) ?? null
  }
}

it('ignores a first answer that comes after a change', async () => {
  const { result, answer, ids } = list()
  act(() => result.current.change((current) => [{ id: 'new' }, ...current]))
  await answer(0, items('old'))
  expect(ids()).toBeNull()
  await answer(1, items('new', 'old'))
  expect(ids()).toEqual(['new', 'old'])
})

it('keeps the later of two answers that arrive the wrong way round', async () => {
  const { result, answer, ids } = list()
  await answer(0, items('a', 'b'))
  act(() => result.current.refresh())
  act(() => result.current.refresh())
  await answer(2, items('b'))
  await answer(1, items('a', 'b'))
  expect(ids()).toEqual(['b'])
})

it('shows a change at once, and each item once', async () => {
  const { result, answer, ids } = list()
  await answer(0, items('a', 'a', 'b'))
  expect(ids()).toEqual(['a', 'b'])
  act(() => result.current.change((current) => [{ id: 'b' }, ...current]))
  expect(ids()).toEqual(['b', 'a'])
})

it('keeps what it shows when a quiet read fails, and says so when it has nothing', async () => {
  const { result, answer, ids } = list()
  act(() => result.current.refresh())
  await answer(1, { ok: false, error: 'offline' })
  expect(result.current.error).toBe('offline')
  act(() => result.current.reload())
  await answer(2, items('a'))
  act(() => result.current.refresh())
  await answer(3, { ok: false, error: 'offline' })
  await waitFor(() => expect(ids()).toEqual(['a']))
  expect(result.current.error).toBeNull()
})
