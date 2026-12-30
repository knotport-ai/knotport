import { useEffect, useState, useSyncExternalStore } from 'react'
import { ImageOff } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiProp, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import {
  isKpUiImageAddress,
  normalizeKpUiImageQuery,
  readKpUiImageAspect,
  type KpUiImageResult
} from '../../../../../shared/kp-ui/kp-ui-image-search'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useKpUiBlockScope } from './kp-ui-block-context'
import {
  kpUiImageKey,
  readKpUiImage,
  requestKpUiImage,
  subscribeKpUiImages
} from './kp-ui-image-cache'

/** A photo of any shape is framed wide, so a reply keeps its height while the photo arrives. */
const RATIOS = { landscape: '16 / 9', portrait: '4 / 5', square: '1 / 1' } as const

/** Searches that found nothing say so; anything that failed on the way says the photo is away. */
function isNoMatch(result: KpUiImageResult | null | undefined): boolean {
  return (
    result?.found === false && (result.reason === 'no_match' || result.reason === 'invalid_query')
  )
}

/** Where a photo shows: its frame, or in its place a quiet panel that says what is missing. */
function Frame({
  ratio,
  label,
  missing,
  showing,
  children
}: {
  /** Null where no photo will come: the panel is then only as tall as what it says. */
  ratio: string | null
  label: string
  missing: string | null
  showing: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      role={showing ? undefined : 'img'}
      aria-label={showing ? undefined : label}
      aria-busy={!showing && missing === null ? true : undefined}
      className="relative w-full overflow-hidden rounded-xl bg-(--kp-panel)"
      style={ratio === null ? undefined : { aspectRatio: ratio }}
    >
      {children}
      {missing === null ? null : (
        <div
          className={cn(
            'flex flex-col items-center justify-center gap-1.5 px-4 text-center text-chat-foreground-faint',
            ratio === null ? 'py-4' : 'absolute inset-0'
          )}
        >
          <ImageOff aria-hidden className="size-4 opacity-70" />
          <span className="line-clamp-2 text-2xs">{label}</span>
          <span className="text-2xs opacity-70">{missing}</span>
        </div>
      )}
    </div>
  )
}

/**
 * A real photo of what `query` names, found by the account service. It fades in once loaded; while
 * it is on its way, or when none is found or the app is offline, a panel stands in, never a broken
 * image.
 */
export function KpUiSearchImage({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const t = useTranslate()
  const { scope, words, readOnly } = useKpUiBlockScope()
  const query = normalizeKpUiImageQuery(readKpUiText(node, 'query', scope))
  const aspect = readKpUiImageAspect(readKpUiProp(node, 'aspect', scope))
  const label = readKpUiText(node, 'alt', scope, words) ?? query ?? ''
  // Read-only, nothing is searched for, and a photo some earlier search found is not loaded either.
  const searches = query !== null && !readOnly
  const key = searches ? kpUiImageKey({ query, aspect }) : null
  const result = useSyncExternalStore(subscribeKpUiImages, () =>
    key === null ? undefined : readKpUiImage(key)
  )
  const [loaded, setLoaded] = useState<string | null>(null)
  const [broken, setBroken] = useState<string | null>(null)
  useEffect(() => {
    if (searches) {
      requestKpUiImage({ query, aspect })
    }
  }, [searches, query, aspect])

  const ratio = readOnly ? null : RATIOS[aspect ?? 'landscape']
  const found = result?.found === true && isKpUiImageAddress(result.url) ? result : null
  const pending = searches && (result === undefined || result === null)
  const showing = found !== null && broken !== found.url
  // While a photo is on its way the panel stays empty, so nothing flashes before it fades in.
  const missing =
    showing || pending
      ? null
      : query === null || isNoMatch(result)
        ? t('components.native-chat.visualBlock.photoMissing', 'No photo found')
        : t('components.native-chat.visualBlock.photoUnavailable', 'Photo unavailable')
  const credit = found?.credit ?? found?.source ?? null
  const page = found?.creditUrl ?? null
  return (
    <figure data-kp-ui="SearchImage" className="m-0 flex min-w-0 flex-col gap-1">
      <Frame ratio={ratio} label={label} missing={missing} showing={showing}>
        {found === null || !showing ? null : (
          <img
            src={found.url}
            alt={found.alt ?? label}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            onLoad={() => setLoaded(found.url)}
            onError={() => setBroken(found.url)}
            className={cn(
              'absolute inset-0 size-full object-cover transition-opacity duration-500 motion-reduce:transition-none',
              loaded === found.url ? 'opacity-100' : 'opacity-0'
            )}
          />
        )}
      </Frame>
      {/* The line is kept while the photo is on its way, so its credit moves nothing below. */}
      {pending || (showing && credit) ? (
        <figcaption
          className={cn(
            'min-h-[1lh] min-w-0 truncate text-2xs text-chat-foreground-faint',
            loaded !== found?.url && 'invisible'
          )}
        >
          {page === null ? (
            credit
          ) : (
            <button
              type="button"
              title={page}
              onClick={() => openAppHttpLink(page, { destination: 'system' })}
              className="max-w-full cursor-pointer truncate rounded-sm text-left hover:text-chat-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {credit}
            </button>
          )}
        </figcaption>
      ) : null}
    </figure>
  )
}
