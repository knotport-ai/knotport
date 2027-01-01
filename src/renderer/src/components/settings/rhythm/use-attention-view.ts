import { useEffect, useState } from 'react'
import { createAsyncCache, useCachedAsync } from '@/hooks/use-cached-async'
import type { AttentionSettings } from '../../../../../shared/attention/attention-settings'
import type { AttentionView } from '../../../../../shared/attention/attention-view'

const views = createAsyncCache<AttentionView>()

/** What was learned and what waits, read again whenever either or the owner's choices change. */
export function useAttentionView(settings: AttentionSettings) {
  const [changes, setChanges] = useState(0)
  useEffect(() => window.api.attention.onChanged(() => setChanges((count) => count + 1)), [])
  return useCachedAsync(views, { host: 'local' }, () => window.api.attention.view(), {
    revision: JSON.stringify([changes, settings])
  })
}
