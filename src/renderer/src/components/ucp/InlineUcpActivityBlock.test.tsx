// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { I18nProvider } from '@/i18n/I18nProvider'
import {
  InlineUcpActivityBlock,
  type UcpActivityStatus,
  type UcpActivityView
} from './InlineUcpActivityBlock'

afterEach(() => {
  cleanup()
})

const FIXED_NOW = Date.parse('2026-12-08T12:00:00.000Z')

function makeActivity(overrides: Partial<UcpActivityView> = {}): UcpActivityView {
  return {
    id: 'act_01',
    resourceId: 'res_store_01',
    resourceTitle: 'Ceramic Studio Store',
    resourceAddress: 'knotport://group/ceramic-studio/store',
    checkoutId: 'chk_01',
    negotiationId: 'neg_01',
    orderId: null,
    buyerName: "Maya's Shopper",
    buyerPlatformLabel: 'Knotport',
    botName: 'Store helper',
    status: 'pending_approval',
    settlementPolicy: 'owner_approval',
    currency: 'USD',
    totalMinor: 4800,
    lineItems: [
      {
        variant_id: 'var_cobalt_mug',
        title: 'Cobalt Mug',
        quantity: 2,
        unit_price_minor: 2400,
        line_total_minor: 4800,
        currency: 'USD'
      }
    ],
    expiresAt: new Date(FIXED_NOW + 3 * 3_600_000 + 20 * 60_000).toISOString(),
    createdAt: new Date(FIXED_NOW - 60_000).toISOString(),
    statusNote: 'Waiting for owner approval before capturing payment.',
    ...overrides
  }
}

describe('InlineUcpActivityBlock', () => {
  const states: readonly { status: UcpActivityStatus; expectedLabel: string }[] = [
    { status: 'negotiating', expectedLabel: 'Negotiating' },
    { status: 'pending_approval', expectedLabel: 'Pending approval' },
    { status: 'approved', expectedLabel: 'Approved / Ordered' },
    { status: 'declined', expectedLabel: 'Declined' },
    { status: 'expired', expectedLabel: 'Expired' }
  ]

  for (const { status, expectedLabel } of states) {
    it(`renders "${expectedLabel}" state pill and resource address for status "${status}"`, () => {
      render(
        <I18nProvider>
          <TooltipProvider>
            <InlineUcpActivityBlock activity={makeActivity({ status })} nowMs={FIXED_NOW} />
          </TooltipProvider>
        </I18nProvider>
      )

      expect(screen.getByText(expectedLabel)).toBeTruthy()
      expect(screen.getByText('knotport://group/ceramic-studio/store')).toBeTruthy()
      expect(screen.getByText("Maya's Shopper")).toBeTruthy()
    })
  }

  it('shows reservation TTL countdown and invokes Approve and Decline callbacks', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined)
    const onDecline = vi.fn().mockResolvedValue(undefined)

    render(
      <I18nProvider>
        <TooltipProvider>
          <InlineUcpActivityBlock
            activity={makeActivity({ status: 'pending_approval' })}
            canApprove
            nowMs={FIXED_NOW}
            onApprove={onApprove}
            onDecline={onDecline}
          />
        </TooltipProvider>
      </I18nProvider>
    )

    expect(screen.getByText('Hold 3h 20m left')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => {
      expect(onApprove).toHaveBeenCalledWith({
        resourceId: 'res_store_01',
        checkoutId: 'chk_01'
      })
    })

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }))
    await waitFor(() => {
      expect(onDecline).toHaveBeenCalledWith({
        resourceId: 'res_store_01',
        checkoutId: 'chk_01'
      })
    })
  })

  it('hides Approve and Decline buttons when status is not pending_approval', () => {
    render(
      <I18nProvider>
        <TooltipProvider>
          <InlineUcpActivityBlock
            activity={makeActivity({ status: 'approved', orderId: 'ord_91a' })}
            canApprove
            nowMs={FIXED_NOW}
          />
        </TooltipProvider>
      </I18nProvider>
    )

    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull()
  })
})
