// A Slack channel or thread, read as the bot through the connector's own read verb.
import * as z from 'zod'
import { GoalProbeTargetSchemas } from '../../../../shared/bots/bot-goal-probes'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { readWatermark } from './probe-json'
import type { GoalProbeAdapter, GoalProbeContext } from './probe-adapter'

/** The bot's own read of one place, newest page. */
export type SlackPlaceReader = (botId: string, ref: string, signal: AbortSignal) => Promise<unknown>

const Watermark = lazyZodSchema(() => z.object({ since: z.number(), refs: z.array(z.string()) }))

const Page = lazyZodSchema(() =>
  z.object({
    messages: z
      .array(
        z.object({
          ref: z.string(),
          author: z.string().optional().catch(undefined),
          text: z.string().catch(''),
          at: z.number(),
          url: z.string().optional().catch(undefined)
        })
      )
      .default([])
  })
)

// Slack states seconds; anything this large is already in milliseconds.
const millis = (at: number): number => (at < 100_000_000_000 ? Math.round(at * 1000) : at)

export function slackCursorProbe(read: SlackPlaceReader): GoalProbeAdapter {
  const messagesOf = async (target: Record<string, unknown>, context: GoalProbeContext) => {
    const { channel, thread } = GoalProbeTargetSchemas.slack_cursor.parse(target)
    const { messages } = Page.parse(await read(context.botId, thread ?? channel, context.signal))
    return {
      channel,
      thread,
      messages: messages.map((message) => ({ ...message, at: millis(message.at) }))
    }
  }
  // Two messages can share a moment, so the ones at the newest moment are named.
  const watermarkOf = (messages: readonly { at: number; ref: string }[], since: number): string => {
    const newest = Math.max(since, ...messages.map(({ at }) => at))
    return JSON.stringify({
      since: newest,
      refs: messages.filter(({ at }) => at === newest).map(({ ref }) => ref)
    })
  }
  return {
    minIntervalMs: 10 * 60 * 1000,
    head: async (target, context) => {
      const { messages } = await messagesOf(target, context)
      return watermarkOf(messages, messages.length > 0 ? 0 : context.now)
    },
    poll: async (target, watermark, context) => {
      const seen = readWatermark(Watermark, watermark)
      const { channel, thread, messages } = await messagesOf(target, context)
      const fresh = messages.filter(
        ({ at, ref }) => at > seen.since || (at === seen.since && !seen.refs.includes(ref))
      )
      return {
        facts: fresh.map((message) => ({
          source: 'slack' as const,
          key: message.ref,
          event: 'message',
          summary: `${message.author ?? 'Someone'}: ${message.text.replace(/\s+/g, ' ')}`,
          ...(message.url ? { url: message.url } : {}),
          occurredAt: message.at,
          ...(thread ? { anchor: `slack:${thread}` } : {}),
          fields: { place: channel, in_thread: thread !== undefined }
        })),
        watermark: fresh.length > 0 ? watermarkOf(messages, seen.since) : watermark
      }
    }
  }
}
