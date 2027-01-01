// "My rhythm" and the card for what waited, for this computer's own window.
import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { AttentionCardView, AttentionView } from '../../shared/attention/attention-view'
import { TASK_NOTICE_OPEN } from '../../shared/bots/shared-task-approval'
import { CONVERSATION_NOTICE_OPEN } from '../../shared/notifications/notification-settings-types'
import type { AttentionTarget } from '../attention/attention-alert'
import { openNotifiedPane } from '../notifications/notified-pane'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { isTrustedUIRendererMainFrame } from './ui'

/** Opens what a kept alert is about, as a click on its banner would have. */
function openTarget(window: WebContents, target: AttentionTarget): void {
  if (target.task) {
    window.send(TASK_NOTICE_OPEN, target.task)
  } else if (target.conversation) {
    window.send(CONVERSATION_NOTICE_OPEN, target.conversation)
  } else {
    openNotifiedPane(window, target)
  }
}

export function registerAttentionHandlers(
  runtime: Pick<KnotportRuntimeService, 'attention'>
): void {
  const handle = <T>(
    channel: string,
    answer: (argument: unknown, window: WebContents) => Promise<T> | T
  ): void => {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, argument: unknown) => {
      if (!isTrustedUIRendererMainFrame(event)) {
        throw new Error('Only the app window may read the rhythm.')
      }
      return answer(argument, event.sender)
    })
  }
  const { attention } = runtime
  handle<AttentionView>('attention:view', () => attention.view())
  handle<AttentionCardView | null>('attention:card', () => attention.card())
  handle('attention:deliverNow', () => attention.deliverNow())
  handle('attention:forget', () => attention.forget())
  handle('attention:open', (id, window) => {
    const alert = typeof id === 'string' ? attention.find(id) : undefined
    if (alert) {
      openTarget(window, alert.target)
    }
  })
  handle('attention:closeCard', (wakes) =>
    attention.close(Array.isArray(wakes) ? wakes.filter((id) => typeof id === 'number') : [])
  )
}
