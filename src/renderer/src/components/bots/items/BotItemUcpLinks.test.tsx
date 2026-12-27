// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import type { BotItemLinkView } from '../../../../../shared/bots/bot-items'
import { BotItemUcpLinks, type BotItemUcpPorts } from './BotItemUcpLinks'

const CHECKOUT = {
  checkout_id: 'chk_1',
  resource_id: 'res_1',
  negotiation_id: 'neg_1',
  status: 'requires_escalation',
  settlement_policy: 'owner_approval',
  owner_approval_state: 'pending',
  currency: 'USD',
  line_items: [
    {
      variant_id: 'mug',
      title: 'Cobalt Mug',
      quantity: 2,
      unit_price_minor: 2100,
      line_total_minor: 4200,
      currency: 'USD'
    }
  ],
  total_minor: 4200,
  buyer: { display_name: 'Rin' },
  order_id: null,
  expires_at: '2027-01-01T00:00:00Z'
}

function ports(state: 'pending' | 'approved' = 'pending'): BotItemUcpPorts {
  let current = state
  const io = {
    getCheckout: vi.fn(async () => ({
      resourceId: 'res_1',
      checkout: { ...CHECKOUT, owner_approval_state: current },
      order: null
    })),
    getResource: vi.fn(async () => ({
      title: 'Ceramic Store',
      canonical_uri: 'knotport://u/123456789/store'
    })),
    approveCheckout: vi.fn(async () => {
      current = 'approved'
      return { checkout: CHECKOUT, order: null }
    }),
    declineCheckout: vi.fn()
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the ports return partial checkout and resource rows with only the fields the card draws.
  return io as unknown as BotItemUcpPorts
}

type CheckoutAnswer = Awaited<ReturnType<BotItemUcpPorts['getCheckout']>>

/** A read of the order that answers when the test says so. */
function held(): {
  promise: Promise<CheckoutAnswer>
  resolve: (answer: CheckoutAnswer) => void
  reject: (error: Error) => void
} {
  let resolve: (answer: CheckoutAnswer) => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<CheckoutAnswer>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

afterEach(() => {
  cleanup()
})

describe('BotItemUcpLinks', () => {
  it('draws the approval card for a pending order and approves it', async () => {
    const io = ports()
    const links: BotItemLinkView[] = [
      { kind: 'ucp_order', ref: 'chk_1' },
      { kind: 'ucp_negotiation', ref: 'neg_1' }
    ]
    render(
      <I18nProvider>
        <BotItemUcpLinks links={links} ports={io} />
      </I18nProvider>
    )
    await waitFor(() => expect(screen.getByText('Rin')).toBeTruthy())
    expect(document.querySelector('[data-ucp-status="pending_approval"]')).toBeTruthy()
    expect(document.querySelector('[data-bot-item-ucp-negotiation="neg_1"]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /approve/i }))
    await waitFor(() =>
      expect(io.approveCheckout).toHaveBeenCalledWith({ resourceId: 'res_1', checkoutId: 'chk_1' })
    )
    await waitFor(() => expect(document.querySelector('[data-ucp-status="approved"]')).toBeTruthy())
  })

  it('keeps a newer answer when an older read of the order fails after it', async () => {
    const older = held()
    const first = { ...ports(), getCheckout: vi.fn(() => older.promise) }
    const view = render(
      <I18nProvider>
        <BotItemUcpLinks links={[{ kind: 'ucp_order', ref: 'chk_1' }]} ports={first} />
      </I18nProvider>
    )
    view.rerender(
      <I18nProvider>
        <BotItemUcpLinks links={[{ kind: 'ucp_order', ref: 'chk_1' }]} ports={ports()} />
      </I18nProvider>
    )
    await waitFor(() => expect(screen.getByText('Rin')).toBeTruthy())
    await act(async () => {
      older.reject(new Error('the seller went away'))
      await older.promise.catch(() => undefined)
    })
    expect(screen.getByText('Rin')).toBeTruthy()
    expect(screen.queryByText('Couldn’t load the order')).toBeNull()
  })

  it('says a failure when the newest read of the order fails, even after an older one answered', async () => {
    const older = held()
    const first = { ...ports(), getCheckout: vi.fn(() => older.promise) }
    const view = render(
      <I18nProvider>
        <BotItemUcpLinks links={[{ kind: 'ucp_order', ref: 'chk_1' }]} ports={first} />
      </I18nProvider>
    )
    const refused = {
      ...ports(),
      getCheckout: vi.fn(() => Promise.reject(new Error('the seller went away')))
    }
    view.rerender(
      <I18nProvider>
        <BotItemUcpLinks links={[{ kind: 'ucp_order', ref: 'chk_1' }]} ports={refused} />
      </I18nProvider>
    )
    await waitFor(() => expect(screen.getByText('Couldn’t load the order')).toBeTruthy())
    const answer = await ports().getCheckout({ checkoutId: 'chk_1' })
    await act(async () => {
      older.resolve(answer)
      await older.promise
    })
    expect(screen.getByText('Couldn’t load the order')).toBeTruthy()
    expect(screen.queryByText('Rin')).toBeNull()
  })

  it('draws nothing without Network links', () => {
    const { container } = render(
      <I18nProvider>
        <BotItemUcpLinks links={[{ kind: 'file', ref: 'notes.md' }]} ports={ports()} />
      </I18nProvider>
    )
    expect(container.querySelector('[data-bot-item-ucp-links]')).toBeNull()
  })
})
