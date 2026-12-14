import { useState } from 'react'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { KnotportDeviceSelfConfirmation } from './KnotportDeviceSelfConfirmation'
import {
  createDeviceConfirmationFlow,
  type DeviceSelfConfirmationRequests
} from './device-confirmation-flow'

const requests: DeviceSelfConfirmationRequests = {
  requestCode: () =>
    Promise.resolve({
      ok: true,
      value: {
        status: 'accepted',
        verificationId: 'email_fixture',
        expiresAt: Date.now() + 10 * 60_000,
        retryAfterSeconds: 60
      }
    }),
  confirm: () => Promise.resolve({ ok: true, value: { status: 'invalid-code' } })
}

function Fixture({
  email = 'mara@example.test',
  passwordSet = false
}: {
  email?: string | null
  passwordSet?: boolean
}): React.JSX.Element {
  const [flow] = useState(() =>
    createDeviceConfirmationFlow(
      requests,
      passwordSet ? { verificationId: 'email_fixture', expiresAt: Date.now() + 10 * 60_000 } : null
    )
  )
  return (
    <div className="w-[640px] p-4">
      <KnotportDeviceSelfConfirmation
        email={email}
        passwordSet={passwordSet}
        onSecurityChanged={() => {}}
        flow={flow}
      />
    </div>
  )
}

export const askForCode = defineFixture({ render: () => <Fixture /> })
export const enterCodeAndPassword = defineFixture({ render: () => <Fixture passwordSet /> })
export const noEmail = defineFixture({ render: () => <Fixture email={null} /> })
