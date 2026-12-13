import { ipcMain } from 'electron'
import { sendToTrustedUIRenderer } from './ui'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  NEARBY_CHANGED_CHANNEL,
  type NearbySnapshot
} from '../../shared/conversations/nearby-people'
import type { NearbyPeopleService } from '../people/nearby/nearby-people-service'
import { Decision, SessionId } from '../people/nearby/nearby-protocol'

const Visibility = lazyZodSchema(() => z.strictObject({ visible: z.boolean() }))
const Request = lazyZodSchema(() => z.strictObject({ id: SessionId }))
const Answer = lazyZodSchema(() => z.strictObject({ id: SessionId, decision: Decision }))

export function broadcastNearbyChanged(snapshot: NearbySnapshot): void {
  sendToTrustedUIRenderer(NEARBY_CHANGED_CHANNEL, snapshot)
}

export function registerNearbyPeopleHandlers(
  nearby: NearbyPeopleService,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle('people:nearby:snapshot', () => nearby.snapshot())
  ipc.handle('people:nearby:setVisible', (_event, input: unknown) =>
    nearby.setVisible(Visibility.parse(input).visible)
  )
  ipc.handle('people:nearby:request', (_event, input: unknown) =>
    nearby.request(Request.parse(input).id)
  )
  ipc.handle('people:nearby:decide', (_event, input: unknown) => {
    const { id, decision } = Answer.parse(input)
    return nearby.decide(id, decision)
  })
}
