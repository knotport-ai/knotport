import { BOT_ITEM_OPEN_STATUSES, type BotItem } from '../../../../../shared/bots/bot-items'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import { scanInput, type ScanInput } from './contract'

// Read the full owner view on the host. Board summaries can omit descriptions and acceptance criteria.
export function itemInput(item: BotItem) {
  const links = item.links.map((link) => {
    if (link.kind === 'dispatch') {
      return [
        link.ref,
        link.latest,
        link.title,
        link.state,
        link.pr?.shown ? link.pr.ref : null
      ].join(' ')
    }
    if (link.kind === 'pr') {
      return link.pr?.shown ? [link.ref, link.pr.state, link.pr.checks].join(' ') : link.ref
    }
    return link.ref
  })
  const input = scanInput(`knotport:item:local:${item.owner.botId}:${item.uid}`, {
    ref: `#${item.number}`,
    title: item.title,
    status: item.status,
    description: item.description ?? undefined,
    objective: item.doneMeans ?? undefined,
    state: [item.wait?.text, item.question?.gist].filter(Boolean).join(' ').slice(0, 512),
    links: links.sort()
  })
  input.linkedItem = {
    botUid: item.uid,
    dispatchIds: item.links.flatMap((link) => (link.kind === 'dispatch' ? [link.ref] : []))
  }
  return input
}

export function watchScheduleItems(
  runtime: KnotportRuntimeService,
  publish: (items: ScanInput[]) => void
) {
  let closed = false
  let busy = false
  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined
  async function load() {
    if (!runtime.bots.enabled()) {
      return
    }
    const store = await runtime.botItems.existingStore(false)
    if (!store || closed) {
      return
    }
    const inputs: ScanInput[] = []
    for (const bot of runtime.bots.list()) {
      let cursor: { at: number; number: number } | undefined
      while (!closed && !dirty) {
        const page = await store.list({
          botId: bot.id,
          statuses: BOT_ITEM_OPEN_STATUSES,
          limit: 64,
          cursor
        })
        if (!page.items.length || closed) {
          break
        }
        const views = await runtime.botItems.views(page.items, false, false, undefined, store)
        for (const item of views) {
          inputs.push(itemInput(item))
        }
        const last = page.items.at(-1)!
        if (page.items.length < 64) {
          break
        }
        cursor = { at: last.lastActivityAt, number: last.number }
      }
    }
    if (!closed && !dirty) {
      publish(inputs)
    }
  }
  function schedule() {
    if (closed || timer) {
      return
    }
    if (busy) {
      dirty = true
      return
    }
    timer = setTimeout(() => {
      timer = undefined
      busy = true
      dirty = false
      void load()
        .catch(() => undefined)
        .finally(() => {
          busy = false
          if (dirty) {
            schedule()
          }
        })
    }, 2500)
    timer.unref()
  }
  const off = runtime.onClientEvent(
    (event) => {
      if (
        event.type === 'botsChanged' &&
        (!event.kinds || event.kinds.includes('items') || event.kinds.includes('bot'))
      ) {
        schedule()
      }
    },
    { consumesTerminalSideEffects: false }
  )
  schedule()
  return () => {
    closed = true
    clearTimeout(timer)
    off()
  }
}
