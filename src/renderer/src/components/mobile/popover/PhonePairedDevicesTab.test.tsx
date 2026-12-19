// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { PhonePairedDevicesTab } from './PhonePairedDevicesTab'

afterEach(() => {
  cleanup()
})

it("turns Task access on in the app icon's accent", () => {
  render(
    <PhonePairedDevicesTab
      devices={[
        {
          deviceId: 'phone-1',
          name: 'Test iPhone',
          pairedAt: Date.now() - 60_000,
          lastSeenAt: Date.now() - 1_000,
          taskAccess: true
        }
      ]}
      loaded
      revokingDeviceIds={[]}
      onRevoke={() => {}}
      onTaskAccessChange={() => {}}
      footer={null}
    />
  )
  const taskAccess = screen.getByRole('switch', { name: 'Task access' })
  expect(taskAccess.getAttribute('data-state')).toBe('checked')
  // tone="accent": the on track is the theme accent fill, which follows the chosen icon.
  expect(taskAccess.className).toContain('data-[state=checked]:bg-theme-accent-fill')
})
