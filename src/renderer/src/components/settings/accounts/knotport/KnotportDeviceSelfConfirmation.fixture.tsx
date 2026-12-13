import { defineFixture } from '../../../../component-fixtures/component-fixture'
import {
  KnotportDeviceSelfConfirmation,
  type DeviceSelfConfirmationRequests
} from './KnotportDeviceSelfConfirmation'

const requests: DeviceSelfConfirmationRequests = {
  requestCode: () =>
    Promise.resolve({
      ok: true,
      value: { status: 'sent', verificationId: 'email_fixture', retryAfterSeconds: 60 }
    }),
  confirm: () => Promise.resolve({ ok: true, value: { status: 'invalid-code' } })
}

function Frame({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="w-[640px] p-4">{children}</div>
}

export const askForCode = defineFixture({
  render: () => (
    <Frame>
      <KnotportDeviceSelfConfirmation
        email="mara@northwind.dev"
        passwordSet={false}
        onConfirmed={() => {}}
        requests={requests}
      />
    </Frame>
  )
})

export const enterCodeAndPassword = defineFixture({
  render: () => (
    <Frame>
      <KnotportDeviceSelfConfirmation
        email="mara@northwind.dev"
        passwordSet
        onConfirmed={() => {}}
        requests={requests}
        initialVerificationId="email_fixture"
      />
    </Frame>
  )
})

export const noEmail = defineFixture({
  render: () => (
    <Frame>
      <KnotportDeviceSelfConfirmation
        email={null}
        passwordSet={false}
        onConfirmed={() => {}}
        requests={requests}
      />
    </Frame>
  )
})
