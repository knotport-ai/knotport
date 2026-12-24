// The record of everything that happened in one discussion, as the server lists it.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const DiscussionEventWire = lazyZodSchema(() =>
  z.object({
    event_id: z.string(),
    event_kind: z.string(),
    actor_kind: z.string(),
    actor_account_id: z.string().nullable().optional(),
    actor_bot_id: z.string().nullable().optional(),
    turn_index: z.number().int().nullable().optional(),
    payload: z.record(z.string(), z.unknown()).default({}),
    created_at: z.string()
  })
)

export const ListDiscussionEventsResponseWire = lazyZodSchema(() =>
  z.object({ events: z.array(DiscussionEventWire) })
)

export type DiscussionEventView = {
  id: string
  kind: string
  actorKind: string
  actorAccountId: string | null
  actorBotId: string | null
  turnIndex: number | null
  payload: Record<string, unknown>
  createdAt: string
}

export function toDiscussionEventView(
  event: z.infer<typeof DiscussionEventWire>
): DiscussionEventView {
  return {
    id: event.event_id,
    kind: event.event_kind,
    actorKind: event.actor_kind,
    actorAccountId: event.actor_account_id ?? null,
    actorBotId: event.actor_bot_id ?? null,
    turnIndex: event.turn_index ?? null,
    payload: event.payload,
    createdAt: event.created_at
  }
}

export function parseListDiscussionEventsResponse(value: unknown): DiscussionEventView[] {
  return ListDiscussionEventsResponseWire.parse(value).events.map(toDiscussionEventView)
}
