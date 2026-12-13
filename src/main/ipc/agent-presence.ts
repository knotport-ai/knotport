import { ipcMain, type IpcMainEvent } from 'electron'
import {
  unavailablePresence,
  type PresenceFrame,
  type PresenceFull
} from '../../shared/agent-presence'
import { agentPresence } from '../native-backend/agent-presence'
import { validPresenceSubjects } from '../native-backend/agent-presence-roster'
import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { abortWhenRendererGone } from './renderer-requests/renderer-lifetime-abort'

type Viewer = { acknowledge: (delivery: number) => void; close: () => void }

function canRead(subjects: readonly string[]): boolean {
  const host = getStructuredAgentSessionHost()
  return (
    host !== null &&
    subjects.every(
      (subject) =>
        host.deps.store.getConversation(subject)?.location.executionHostId === 'local' &&
        (host.deps.sessionMembershipCurrent?.(subject) ?? true)
    )
  )
}

function viewerKey(event: IpcMainEvent, id: unknown): string | null {
  return event.senderFrame?.parent === null &&
    typeof id === 'string' &&
    /^[a-z0-9-]{1,64}$/.test(id)
    ? `${event.sender.id}:${id}`
    : null
}

export function registerAgentPresenceHandlers(): void {
  const viewers = new Map<string, Viewer>()
  ipcMain.handle('presence:snapshot', async (event, subjects: unknown) => {
    if (event.senderFrame?.parent !== null || !validPresenceSubjects(subjects)) {
      return unavailablePresence([])
    }
    if (!canRead(subjects)) {
      return unavailablePresence(subjects)
    }
    const frame = await agentPresence.snapshot(subjects)
    return canRead(subjects) ? frame : unavailablePresence(subjects)
  })

  ipcMain.on('presence:subscribe', (event, id: unknown, subjects: unknown) => {
    const key = viewerKey(event, id)
    if (!key || !validPresenceSubjects(subjects)) {
      return
    }
    if (viewers.size >= 32) {
      event.sender.send('presence:frame', id, 0, unavailablePresence(subjects))
      return
    }
    viewers.get(key)?.close()
    const lifetime = abortWhenRendererGone(event.sender)
    let delivery = 0
    let pending = false
    let buffered = false
    let latest: PresenceFull = unavailablePresence(subjects)
    const send = (frame: PresenceFrame) => {
      if (lifetime.signal.aborted || event.sender.isDestroyed()) {
        return
      }
      pending = true
      event.sender.send('presence:frame', id, ++delivery, frame)
    }
    const publish = (frame: PresenceFrame) => {
      if (!canRead(subjects)) {
        frame = unavailablePresence(subjects)
      }
      if (frame.kind === 'full') {
        latest = frame
      } else if (latest.epoch === frame.epoch && latest.revision === frame.baseRevision) {
        const items = new Map(latest.subjects.map((subject) => [subject.subject, subject]))
        for (const subject of frame.remove) {
          items.delete(subject)
        }
        for (const subject of frame.upsert) {
          items.set(subject.subject, subject)
        }
        latest = { ...latest, revision: frame.revision, subjects: [...items.values()] }
      } else {
        return
      }
      if (pending) {
        buffered = true
      } else {
        send(frame)
      }
    }
    let disconnect: (() => void) | undefined
    const refresh = () => {
      if (canRead(subjects)) {
        disconnect ??= agentPresence.subscribe(subjects, publish)
      } else {
        disconnect?.()
        disconnect = undefined
        if (delivery === 0 || latest.epoch !== 'unavailable') {
          publish(unavailablePresence(subjects))
        }
      }
    }
    const stopWatchingHost = onStructuredAgentSessionHostChanged(refresh)
    const close = () => {
      viewers.delete(key)
      lifetime.dispose()
      stopWatchingHost()
      disconnect?.()
    }
    lifetime.signal.addEventListener('abort', close, { once: true })
    viewers.set(key, {
      acknowledge: (confirmed) => {
        if (confirmed !== delivery) {
          return
        }
        pending = false
        if (buffered) {
          buffered = false
          send(canRead(subjects) ? latest : unavailablePresence(subjects))
        }
      },
      close
    })
    refresh()
  })
  ipcMain.on('presence:ack', (event, id: unknown, delivery: unknown) => {
    const key = viewerKey(event, id)
    if (key && typeof delivery === 'number') {
      viewers.get(key)?.acknowledge(delivery)
    }
  })
  ipcMain.on('presence:unsubscribe', (event, id: unknown) => {
    const key = viewerKey(event, id)
    if (key) {
      viewers.get(key)?.close()
    }
  })
}
