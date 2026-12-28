import { createAsyncCache, useCachedAsync, useCachedState } from '@/hooks/use-cached-async'

const versions = createAsyncCache<string | null>()

/** This app's version; null only until it is first read. */
export function useAppVersion(): string | null {
  const { data } = useCachedAsync(versions, { host: 'local' }, () =>
    window.api.updater.getVersion()
  )
  return data ?? null
}

/** The same version for a caller that reads it itself, so it can show why a read failed. */
export function useAppVersionState(): [string | null, (version: string | null) => void] {
  const [version, setVersion] = useCachedState(versions, { host: 'local' }, null)
  return [version, setVersion]
}
