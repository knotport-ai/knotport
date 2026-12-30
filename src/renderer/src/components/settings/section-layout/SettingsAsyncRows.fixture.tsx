import { useState } from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { createAsyncCache, useCachedAsync } from '../../../hooks/use-cached-async'
import { Switch } from '../../ui/switch'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsAsyncRows } from './SettingsAsyncRows'
import { SettingsConditional } from './SettingsConditional'
import { SettingsGroup } from './SettingsGroup'

const ROWS = ['Devbox', 'Build machine', 'Laptop']
const deviceCache = createAsyncCache<string[]>()

// The call only gives the test something to hold back; the browser bridge has no repositories to answer.
async function readDevices(): Promise<string[]> {
  await window.api.repos.list().catch(() => [])
  return [...ROWS]
}

function DeviceList(): React.JSX.Element {
  const devices = useCachedAsync(deviceCache, { host: 'local' }, readDevices)
  return (
    <SettingsGroup title="Devices">
      <SettingsAsyncRows
        list="fixture-devices"
        loaded={devices.loaded}
        rowCount={devices.data?.length ?? 0}
        loadingLabel="Loading devices"
      >
        {devices.data?.map((device) => (
          <SettingsRow
            key={device}
            label={device}
            description="Last seen today"
            control={<Switch checked aria-label={device} />}
          />
        ))}
      </SettingsAsyncRows>
    </SettingsGroup>
  )
}

function AsyncRows(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="settings-view-shell flex flex-col gap-4 p-4">
      <button
        type="button"
        data-open-devices={open}
        className="w-fit text-xs"
        onClick={() => setOpen((current) => !current)}
      >
        {open ? 'Close' : 'Open'}
      </button>
      <div data-device-list="">{open ? <DeviceList /> : null}</div>
      <p data-below-devices="" className="text-xs">
        The line below
      </p>
    </div>
  )
}

export const asyncRows = defineFixture({ width: 640, render: () => <AsyncRows /> })

function ConditionalRows(): React.JSX.Element {
  const [enabled, setEnabled] = useState(false)
  return (
    <div className="settings-view-shell p-4">
      <SettingsGroup title="Voice">
        <SettingsSwitchRow
          label="Enable voice"
          description="Dictate into any chat."
          checked={enabled}
          onChange={() => setEnabled((current) => !current)}
        />
        <SettingsConditional open={enabled}>
          <SettingsRow label="Language" description="What you speak." control="English" />
          <SettingsRow label="Microphone" control="Built in" />
        </SettingsConditional>
        <SettingsRow id="after-conditional" label="Read replies aloud" control="Off" />
      </SettingsGroup>
    </div>
  )
}

export const conditionalRows = defineFixture({ width: 640, render: () => <ConditionalRows /> })

/** What a search leaves of two cards: one keeps a row, the other only its conditional slots. */
export const filteredRows = defineFixture({
  width: 640,
  render: () => (
    <div className="settings-view-shell space-y-4 p-4">
      <SettingsGroup id="card-with-a-row" title="Voice">
        <SettingsConditional open={false}>{null}</SettingsConditional>
        <SettingsRow label="Read replies aloud" control="Off" />
      </SettingsGroup>
      <SettingsGroup id="card-without-rows" title="Microphone">
        <SettingsConditional open>{null}</SettingsConditional>
        <SettingsConditional open={false}>{null}</SettingsConditional>
      </SettingsGroup>
      <SettingsGroup id="card-without-slots" title="Language">
        {null}
      </SettingsGroup>
    </div>
  )
})
