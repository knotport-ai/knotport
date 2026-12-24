// Where a run or a delegation stands in a chain of work, as the server says it (`origin_chain`). Older
// servers send none. A null can also mean the server may not tell this reader, so it never undoes what
// is already known here.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const linkWire = lazyZodSchema(() => z.string().nullable().optional().catch(null))

export const OriginChainWire = lazyZodSchema(() =>
  z
    .object({
      origin_conversation_id: linkWire,
      origin_message_id: linkWire,
      parent_conversation_id: linkWire,
      parent_run_id: linkWire,
      parent_item_ref: linkWire
    })
    .nullable()
    .optional()
    .catch(null)
)
export type OriginChain = z.infer<typeof OriginChainWire>

/** Grows with every change of a run, so older news of it can be told apart. Older servers send none. */
export const RunVersionWire = lazyZodSchema(() => z.number().int().optional().catch(undefined))

const BOT_ITEM_REF = 'bot-item:'
const BOT_ITEM_REF_UID = /^[A-Za-z0-9._-]{1,128}$/

/** Names a bot's item to the server, which only repeats it to the account that sent it. */
export function botItemRef(uid: string): string | undefined {
  return BOT_ITEM_REF_UID.test(uid) ? `${BOT_ITEM_REF}${uid}` : undefined
}

export function botItemUidOfRef(ref: string | null | undefined): string | undefined {
  const uid = ref?.startsWith(BOT_ITEM_REF) ? ref.slice(BOT_ITEM_REF.length) : ''
  return BOT_ITEM_REF_UID.test(uid) ? uid : undefined
}
