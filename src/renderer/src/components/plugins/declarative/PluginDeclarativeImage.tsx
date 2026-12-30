import { knownNaturalSize } from '@/components/ui/natural-image-size'
import { AspectMedia } from '@/components/ui/aspect-media'
import { useContext, useEffect, useState } from 'react'
import { ImageOff } from 'lucide-react'
import type { PluginDeclarativeProps } from '../../../../../shared/plugins/declarative/plugin-declarative-catalog'
import { isPluginDeclarativeImagePath } from '../../../../../shared/plugins/declarative/plugin-declarative-content-props'
import { PluginDeclarativeHostServicesContext } from './plugin-declarative-assets'

// The placeholder's `aspect-video`, kept until the picture's own shape is known.
const PENDING_RATIO = 16 / 9

/** A plugin file, read by main inside the plugin root; never a URL, so nothing leaves the machine. */
export function PluginDeclarativeImage({
  src,
  alt,
  size = 'full',
  fit = 'contain',
  rounded = false
}: PluginDeclarativeProps<'Image'>): React.JSX.Element {
  const { loadImage } = useContext(PluginDeclarativeHostServicesContext)
  const [loaded, setLoaded] = useState<{ src: string; url: string | null } | null>(null)
  const [drawn, setDrawn] = useState<{ url: string; shape: number } | null>(null)
  useEffect(() => {
    if (!loadImage || !isPluginDeclarativeImagePath(src)) {
      return
    }
    let current = true
    void loadImage(src)
      .catch(() => null)
      .then((url) => {
        if (current) {
          setLoaded({ src, url })
        }
      })
    return () => {
      current = false
    }
  }, [loadImage, src])
  const url = loaded?.src === src ? loaded.url : undefined
  const known = knownNaturalSize(url ?? undefined)
  const shape = known ? known.width / known.height : drawn?.url === url ? drawn?.shape : undefined
  return (
    <span
      data-size={size}
      data-rounded={rounded}
      className="inline-flex max-w-full overflow-hidden data-[rounded=true]:rounded-md data-[size=full]:w-full data-[size=lg]:w-64 data-[size=md]:w-40 data-[size=sm]:w-24 data-[size=xs]:w-12"
    >
      {url ? (
        <AspectMedia
          src={url}
          alt={alt}
          data-fit={fit}
          draggable={false}
          fit={fit}
          ratio={fit === 'cover' ? 1 : (shape ?? PENDING_RATIO)}
          className="w-full"
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
            if (naturalWidth > 0 && naturalHeight > 0) {
              setDrawn({ url, shape: naturalWidth / naturalHeight })
            }
          }}
          onError={() => setLoaded({ src, url: null })}
        />
      ) : url === null ? (
        <span
          role="img"
          aria-label={alt || undefined}
          className="flex aspect-video w-full items-center justify-center rounded-md bg-surface-inner text-badge-neutral"
        >
          <ImageOff aria-hidden className="size-4" />
        </span>
      ) : (
        <span aria-hidden className="block aspect-video w-full rounded-md bg-muted" />
      )}
    </span>
  )
}
