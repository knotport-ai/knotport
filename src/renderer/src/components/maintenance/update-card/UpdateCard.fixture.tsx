import { defineFixture } from '../../../component-fixtures/component-fixture'
import { NotificationCardStack } from '../../notifications/NotificationCardStack'
import { UpdateCard } from './UpdateCard'

export const available = defineFixture({
  width: 1280,
  store: {
    updateStatus: { state: 'available', version: '1.4.246', changelog: null },
    updateChangelog: null,
    updateCardCollapsed: false,
    dismissedUpdateVersion: null,
    updateReassuranceSeen: true
  },
  render: () => (
    <div className="h-[868px]">
      <NotificationCardStack>
        <UpdateCard />
      </NotificationCardStack>
    </div>
  )
})

export const downloading = defineFixture({
  width: 1280,
  store: {
    updateStatus: {
      state: 'downloading',
      version: '0.1.11',
      percent: 13,
      transferred: 36_700_160,
      total: 279_310_874,
      bytesPerSecond: 419_840
    },
    updateChangelog: {
      release: {
        title: 'Knotport v0.1.11',
        description: 'Updates now download only the parts of the app that changed.',
        releaseNotesUrl: 'https://github.com/knotport-ai/knotport/releases/tag/v0.1.11'
      },
      releasesBehind: 1
    },
    updateCardCollapsed: false,
    dismissedUpdateVersion: null,
    updateReassuranceSeen: true
  },
  render: () => (
    <div className="h-[868px]">
      <NotificationCardStack>
        <UpdateCard />
      </NotificationCardStack>
    </div>
  )
})
