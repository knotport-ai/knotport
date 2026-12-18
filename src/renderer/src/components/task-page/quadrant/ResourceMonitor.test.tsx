// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RecoveryOverlay, ResourceMonitor } from './ResourceMonitor'
import { initialRecovery, resourcePool, samplePool, type PowerState } from './remediation'

afterEach(cleanup)

const pool = samplePool(initialRecovery, 0, [])

describe('Quadrant resource controls', () => {
  it('shows the live limit, policy and hold reason without changing preview data', () => {
    const onOpenChange = vi.fn()
    const live = {
      ...resourcePool(),
      governor: {
        effectiveLimit: 3,
        configuredMax: 6,
        queueDepth: 2,
        policyMode: 'adaptive' as const,
        pressureState: 'pressure' as const,
        holdRemainingMs: 3200,
        lastDecisionReason: 'cpu' as const
      }
    }
    const { rerender } = render(
      <ResourceMonitor
        open={false}
        pool={live}
        state={initialRecovery}
        onOpenChange={onOpenChange}
      />
    )
    fireEvent.click(screen.getByTitle('High CPU load'))
    expect(onOpenChange).toHaveBeenCalledWith(true)
    expect(screen.getByText('3/6 slots · adaptive')).toBeTruthy()
    rerender(<RecoveryOverlay pool={live} state={initialRecovery} onClose={vi.fn()} />)
    expect(screen.getByText(/High CPU load · 4s remaining/)).toBeTruthy()
    rerender(
      <ResourceMonitor
        open={false}
        pool={{
          ...live,
          governor: { ...live.governor, effectiveLimit: 6, policyMode: 'static' }
        }}
        state={initialRecovery}
        onOpenChange={onOpenChange}
      />
    )
    expect(screen.getByText('6/6 slots · static')).toBeTruthy()
  })
  it('renders the sampled power state, including both battery policies and returning to external power', () => {
    const bar = (power: PowerState) => (
      <ResourceMonitor
        open={false}
        pool={{ ...pool, power }}
        state={initialRecovery}
        onSimulate={vi.fn()}
        onOpenChange={vi.fn()}
      />
    )
    const { rerender } = render(bar(pool.power))
    expect(screen.getByText('Plugged in')).toBeTruthy()
    rerender(bar({ source: 'battery', percent: 78, mode: 'eco' }))
    expect(screen.getByText('Battery').textContent).toBe('Battery78%· Eco')
    rerender(bar({ source: 'battery', percent: 18, mode: 'paused' }))
    expect(screen.getByText('Battery').textContent).toBe('Battery18%· Paused')
    rerender(bar({ source: 'ac' }))
    expect(screen.getByText('Plugged in')).toBeTruthy()
    expect(screen.queryByText(/Paused/)).toBeNull()
  })

  it('preserves stale provenance and handles nullable sensor readings without showing zeros', () => {
    const sample = {
      v: 1,
      seq: 2,
      sampledAtMs: 100,
      source: 'native',
      stale: true,
      host: {
        cpuBusyPct: 25.7,
        ramUsedMiB: 800,
        ramTotalMiB: 1000,
        swapUsedMiB: null,
        diskFreeGiB: 30,
        diskTotalGiB: 100,
        memoryPressure: 'normal',
        foregroundHeadroomPct: 14.1
      },
      power: {
        source: 'battery',
        chargePct: 19.2,
        remainingMinutes: null,
        thermal: 'fair',
        lowPowerMode: false,
        policyMode: 'battery-low'
      }
    } as const
    const bar = (current: ReturnType<typeof resourcePool>) => (
      <ResourceMonitor open={false} pool={current} state={initialRecovery} onOpenChange={vi.fn()} />
    )
    const { rerender } = render(bar(resourcePool(sample)))
    const leases = {
      active: 2,
      departed: 3,
      ambiguous: 1,
      orphaned: 1,
      missing: 0,
      mismatched: 0,
      cursor: 42,
      connection: 'reconnecting',
      resynced: true
    } as const
    rerender(bar(resourcePool({ ...sample, leases })))
    const indicator = screen.getByTitle(
      /2 active.*3 departed.*1 protected.*Reconnecting.*Cursor 42.*replay gap/
    )
    expect(indicator.classList.contains('w-28')).toBe(true)
    rerender(
      bar(resourcePool({ ...sample, leases: { ...leases, active: 100, connection: 'live' } }))
    )
    expect(screen.getByTitle(/100 active.*Live/).className).toBe(indicator.className)
    expect(screen.getByText(/Native · Stale/)).toBeTruthy()
    for (const value of ['26%', '80%', '70%', '14%', 'Thermal · fair', '19%', '· Low']) {
      expect(screen.getByText(value)).toBeTruthy()
    }
    rerender(
      bar(
        resourcePool({
          ...sample,
          seq: 3,
          source: 'fallback',
          stale: false,
          host: {
            ...sample.host,
            cpuBusyPct: null,
            foregroundHeadroomPct: null,
            diskFreeGiB: null
          },
          power: {
            source: 'unknown',
            chargePct: null,
            remainingMinutes: null,
            thermal: 'unknown',
            lowPowerMode: null,
            policyMode: 'unknown'
          }
        })
      )
    )
    for (const label of ['· Fallback', 'CPU', 'Disk', 'Power —', '80%']) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    expect(screen.queryByText(/Stale|Simulate pressure/)).toBeNull()
    expect(screen.getAllByText('—')).toHaveLength(4)
    const first = resourcePool({ ...sample, stale: false })
    const next = resourcePool(
      {
        ...sample,
        stale: false,
        seq: 3,
        host: { ...sample.host, cpuBusyPct: 35.7, memoryPressure: 'critical', diskFreeGiB: 14 }
      },
      first
    )
    expect(next.cpu).toBeCloseTo(28.7)
    expect(next.telemetry?.host.cpuBusyPct).toBe(35.7)
    expect(resourcePool(sample, next).cpu).toBe(25.7)
    rerender(bar(next))
    expect(document.querySelectorAll('[data-level="critical"]')).toHaveLength(2)
    rerender(
      bar(
        resourcePool({
          ...sample,
          host: { ...sample.host, memoryPressure: 'warning', diskFreeGiB: 15 }
        })
      )
    )
    expect(document.querySelectorAll('[data-level="warning"]')).toHaveLength(2)
    rerender(
      bar(
        resourcePool({
          ...sample,
          host: { ...sample.host, ramUsedMiB: 970, diskFreeGiB: 25, diskTotalGiB: 1000 }
        })
      )
    )
    expect(document.querySelectorAll('[data-level="normal"]')).toHaveLength(3)
  })

  it('reserves tabular widths and shows only active counts, with provider detail in Ops', () => {
    const providers = [
      { name: 'Atlas', active: 1 },
      { name: 'Mira', active: 0 }
    ]
    const live = { ...pool, providers, active: 1, source: 'Native' as const }
    const bar = (value: number) => (
      <ResourceMonitor
        open={false}
        pool={{
          ...live,
          power: { source: 'ac', percent: value },
          cpu: value,
          ram: value,
          disk: value,
          headroom: value
        }}
        state={initialRecovery}
        onOpenChange={vi.fn()}
      />
    )
    const { rerender, container } = render(bar(7))
    for (const value of [7, 18, 100]) {
      rerender(bar(value))
      const numbers = container.querySelectorAll('[data-resource-value]')
      expect(numbers).toHaveLength(6)
      for (const n of numbers) {
        expect(n.classList.contains('tabular-nums')).toBe(true)
        expect(n.className).toMatch(/w-\[\dch\]/)
        if (n.getAttribute('data-resource-value') !== 'Workers') {
          expect(n.textContent).toBe(`${value}%`)
        }
      }
      expect(container.textContent).toContain('1 running')
      expect(container.textContent).not.toMatch(/atlas|mira|\/\d/i)
    }
    render(<RecoveryOverlay pool={live} state={initialRecovery} onClose={vi.fn()} />)
    expect(screen.getByText('Atlas 1 · Mira 0')).toBeTruthy()
    expect(screen.getByRole('dialog').textContent).not.toMatch(/\/\s*\d/)
  })

  it('opens the monitor separately from simulation and keeps its toggle in control', async () => {
    const onClose = vi.fn()
    const onSimulate = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <>
        <RecoveryOverlay pool={pool} state={initialRecovery} onClose={onClose} />
        <ResourceMonitor
          open
          pool={pool}
          state={initialRecovery}
          onSimulate={onSimulate}
          onOpenChange={onOpenChange}
        />
      </>
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    const toggle = screen.getByRole('button', { name: /Healthy/ })
    fireEvent.pointerDown(toggle, { pointerType: 'mouse' })
    fireEvent.click(toggle)
    expect(onClose).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onSimulate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Simulate pressure' }))
    expect(onOpenChange).toHaveBeenLastCalledWith(true)
    expect(onSimulate).toHaveBeenCalledOnce()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })
})
