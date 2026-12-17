// @vitest-environment happy-dom
import { act, fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { StructuredSessionBackgroundTasksView } from '../../../../../shared/agent-session/view/structured-session-background-tasks-view'
import { openNativeChatSubagent } from './native-chat-open-subagent'
import { useStructuredNativeChatSubagents } from './use-structured-native-chat-subagents'

vi.mock('../worker-approvals/native-chat-worker-approval-feed', () => ({
  useNativeChatPinnedWorkerApprovals: () => []
}))

const RUNNING: StructuredSessionBackgroundTasksView = {
  show: true,
  isMonitoring: true,
  tasks: [{ id: 'task-1', kind: 'agent', description: 'Explore', state: 'working' }],
  settledTasks: [],
  supportsStop: true,
  offersStopAll: true,
  incomplete: false
}

// The session holds its target across updates; tests are not compiled, so keep it stable here.
const LOCAL = { kind: 'local' } as const
const stopBackgroundTask = vi.fn(async () => null)
const NO_CLEARS = { clears: 0 }

/** A structured chat as its session mounts it: each update builds a new controller. */
function Chat(_props: { update: number }) {
  const subagents = useStructuredNativeChatSubagents({
    sessionId: 'session-1',
    target: LOCAL,
    paneKey: 'tab_chat:pane',
    isVisible: true,
    controller: {
      backgroundTasks: RUNNING,
      stopBackgroundTask,
      prompts: [],
      epoch: null,
      contextClear: NO_CLEARS
    }
  })
  return (
    <>
      {subagents.dock}
      {subagents.layer.stop}
    </>
  )
}

it('keeps the dock empty while a worker runs across session updates', () => {
  const view = render(<Chat update={0} />)
  expect(view.container.childElementCount).toBe(0)
  for (let update = 1; update <= 50; update++) {
    view.rerender(<Chat update={update} />)
  }
  expect(view.container.childElementCount).toBe(0)
  view.unmount()
})

it('keeps Stop available inside the open subagent sheet', async () => {
  const view = render(<Chat update={0} />)
  try {
    act(() => openNativeChatSubagent('tab_chat:pane', 'task-1'))
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: 'Stop' }))
    })
    expect(stopBackgroundTask).toHaveBeenCalledWith('task-1')
  } finally {
    view.unmount()
    openNativeChatSubagent('tab_chat:pane', null)
  }
})
