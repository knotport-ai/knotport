// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getConversationMessageState,
  pinConversationMessage,
  resetConversationMessageStateForTest,
  useConversationMessageState,
  usePendingConversationMessageDeletes
} from './conversation-message-state-store'
import {
  useConversationMessageDelete,
  type DeleteForEveryone
} from './use-conversation-message-delete'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const SCOPE = 'direct:1'
const messageById = new Map([
  ['mine', { id: 'mine', deleteScope: 'everyone' as const }],
  ['also-mine', { id: 'also-mine', deleteScope: 'everyone' as const }],
  ['theirs', { id: 'theirs', deleteScope: 'me' as const }]
])

/** A server that answers when the test says so. */
function server() {
  const answers = new Map<string, (error: string | null) => void>()
  const onDeleteForEveryone = vi.fn<DeleteForEveryone>(
    (id) => new Promise((resolve) => answers.set(id, resolve))
  )
  return {
    onDeleteForEveryone,
    answer: (id: string, error: string | null) => act(async () => answers.get(id)!(error))
  }
}

function setUp(onDeleteForEveryone: DeleteForEveryone) {
  const onRemoved = vi.fn()
  const { result } = renderHook(() => {
    const { deletedIds, pinnedIds } = useConversationMessageState(SCOPE)
    const pending = usePendingConversationMessageDeletes(SCOPE)
    const actions = useConversationMessageDelete({
      scopeKey: SCOPE,
      messageById,
      onDeleteForEveryone,
      onRemoved
    })
    return { ...actions, hidden: [...new Set([...deletedIds, ...pending])], pinnedIds }
  })
  return { result, onRemoved }
}

beforeEach(resetConversationMessageStateForTest)
afterEach(() => {
  vi.clearAllMocks()
})

describe('deleting a message for everyone', () => {
  it('hides the message before the server answers and keeps it hidden after', async () => {
    const { onDeleteForEveryone, answer } = server()
    const { result, onRemoved } = setUp(onDeleteForEveryone)
    act(() => void result.current.deleteMessageList(['mine']))

    expect(result.current.hidden).toEqual(['mine'])
    expect(onRemoved).toHaveBeenCalledWith(['mine'])
    // Nothing is stored yet, so a lost request cannot hide the message for good.
    expect(getConversationMessageState(SCOPE).deletedIds).toEqual([])
    expect(toast.success).not.toHaveBeenCalled()

    await answer('mine', null)
    expect(result.current.hidden).toEqual(['mine'])
    expect(getConversationMessageState(SCOPE).deletedIds).toEqual(['mine'])
    expect(toast.success).toHaveBeenCalledWith('Message deleted')
  })

  it('brings the message back with its pin and says why when the server keeps it', async () => {
    pinConversationMessage(SCOPE, 'mine')
    const { onDeleteForEveryone, answer } = server()
    const { result } = setUp(onDeleteForEveryone)
    act(() => void result.current.deleteMessageList(['mine']))
    expect(result.current.hidden).toEqual(['mine'])

    await answer('mine', 'You are offline.')
    expect(result.current.hidden).toEqual([])
    expect(result.current.pinnedIds).toEqual(['mine'])
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      'Couldn’t delete the message: You are offline.'
    )
  })

  it('settles each message on its own', async () => {
    const { onDeleteForEveryone, answer } = server()
    const { result } = setUp(onDeleteForEveryone)
    act(() => void result.current.deleteMessageList(['mine', 'also-mine', 'theirs']))
    expect(onDeleteForEveryone).toHaveBeenCalledTimes(2)
    expect(result.current.hidden.toSorted()).toEqual(['also-mine', 'mine', 'theirs'])

    await answer('also-mine', 'Not allowed.')
    expect(result.current.hidden.toSorted()).toEqual(['mine', 'theirs'])
    await answer('mine', null)
    expect(result.current.hidden.toSorted()).toEqual(['mine', 'theirs'])
    expect(toast.success).toHaveBeenCalledWith('2 messages deleted')
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
