// Apart from what reads the store, so whoever asks can keep to them without loading that.

/** The most asks looked up at once, and the rows of items' events fetched for all of them and for one,
 *  whatever they are fetched for: 80 pages and 20 pages of an item's events. */
export const BOT_ITEM_ASK_PROOF_LIMITS = { asks: 40, events: 4_000, eventsPerAsk: 1_000 } as const
