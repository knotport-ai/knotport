import { describe, expect, it } from 'vitest'
import type { BotItemLinkView } from './bot-items'
import { botItemUcpLinkRows } from './bot-item-ucp-links'

describe('botItemUcpLinkRows', () => {
  it('lists orders before negotiations, each once, and ignores other links', () => {
    const links: BotItemLinkView[] = [
      { kind: 'ucp_negotiation', ref: 'neg_1' },
      { kind: 'file', ref: 'notes/x.md' },
      { kind: 'ucp_order', ref: 'chk_1' },
      { kind: 'ucp_order', ref: 'chk_1' },
      { kind: 'delegation', ref: 'del_1' }
    ]
    expect(botItemUcpLinkRows(links)).toEqual([
      { kind: 'ucp_order', key: 'ucp_order:chk_1', ref: 'chk_1' },
      { kind: 'ucp_negotiation', key: 'ucp_negotiation:neg_1', ref: 'neg_1' }
    ])
  })
})
