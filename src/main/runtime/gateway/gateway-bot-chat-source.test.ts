import { describe, expect, it } from 'vitest'
import { gatewayReplyAsks } from './gateway-bot-chat-source'

describe('gateway bot chat replies', () => {
  it('reads a reply that ends by asking as a question for the owner', () => {
    expect(gatewayReplyAsks('Which city or region do you want the weather for?')).toBe(true)
    expect(gatewayReplyAsks('你想查哪个城市或地区的天气？')).toBe(true)
    expect(gatewayReplyAsks('Sure. Which city?\n\n')).toBe(true)
  })

  it('reads a reply that only reports as news', () => {
    expect(gatewayReplyAsks('Riyadh is 24°C and clear today.')).toBe(false)
    expect(gatewayReplyAsks(`Did it rain? ${'No, it stayed dry all day. '.repeat(10)}`)).toBe(false)
  })
})
