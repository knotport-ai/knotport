import { useEffect, useRef, useState } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'
import {
  ScopedSharesPanel,
  type ScopedShareDirection,
  type ScopedSharesPanelApi
} from './ScopedSharesPanel'
import { PublishedOutputActivity } from './PublishedOutputActivity'

export function useCollaborationShares(accountId: string | null): boolean {
  const [known, setKnown] = useState<{ accountId: string; available: boolean } | null>(null)
  useEffect(() => {
    const api = window.api?.collaboration
    if (!accountId || !api) {
      return
    }
    let current = true
    void api
      .capabilities()
      .then((result) => {
        if (current) {
          setKnown({ accountId, available: result.ok && result.value.shares })
        }
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [accountId])
  return known?.accountId === accountId && known.available
}

export function SharedWithMeTab({
  accountId,
  refreshSignal
}: {
  accountId: string
  refreshSignal: number
}): React.JSX.Element {
  const t = useTranslate()
  const [section, setSection] = useState<ScopedShareDirection | 'activity'>('incoming')
  const [eventSignal, setEventSignal] = useState(0)
  const lastEvent = useRef(0)
  const collaboration = window.api?.collaboration
  const [api] = useState<ScopedSharesPanelApi | null>(() =>
    collaboration
      ? {
          list: (input) => requireCollaboration(collaboration.shares.list(input)),
          decide: (action, input) => requireCollaboration(collaboration.shares[action](input)),
          receipts: (input) => requireCollaboration(collaboration.shares.receipts(input)),
          openResult: async ({ spaceId, fileId, revisionId, name }) => {
            await requireCollaboration(
              collaboration.files.download({ spaceId, fileId, revisionId, name })
            )
          }
        }
      : null
  )

  useEffect(
    () =>
      collaboration?.onChanged((event) => {
        if (
          event.accountId === accountId &&
          event.generation > lastEvent.current &&
          (event.collections.includes('shares') || event.collections.includes('activity'))
        ) {
          lastEvent.current = event.generation
          setEventSignal((value) => value + 1)
        }
      }),
    [accountId, collaboration]
  )

  return (
    <div className="space-y-4 compact-type-scale">
      <Tabs
        value={section}
        onValueChange={(value) => {
          if (value === 'incoming' || value === 'outgoing' || value === 'activity') {
            setSection(value)
          }
        }}
      >
        <TabsList size="segmented">
          <TabsTrigger value="incoming">
            {t('collaboration.shares.incoming', 'Incoming')}
          </TabsTrigger>
          <TabsTrigger value="outgoing">
            {t('collaboration.shares.outgoing', 'Shared by me')}
          </TabsTrigger>
          <TabsTrigger value="activity">
            {t('collaboration.shares.activity', 'Activity')}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {section === 'activity' ? (
        <PublishedOutputActivity refreshSignal={refreshSignal + eventSignal} />
      ) : api ? (
        <ScopedSharesPanel
          key={section}
          api={api}
          direction={section}
          refreshSignal={refreshSignal + eventSignal}
        />
      ) : null}
    </div>
  )
}
