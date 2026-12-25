// Tags about real places: a photo found by what it shows, and a map of named stops. A block never
// writes an address of its own; the app finds a photo, and draws the map from coordinates alone.
import {
  KP_UI_CELL as CELL,
  KP_UI_FLAG as FLAG,
  KP_UI_VALUE as VALUE,
  kpUiChoiceSpec,
  kpUiNumberSpec,
  type KpUiTagSpec
} from './kp-ui-prop-specs'

/** A photo's shape. Unwritten, the photo is the best match of any shape, framed wide. */
export const KP_UI_IMAGE_ASPECTS = ['landscape', 'portrait', 'square'] as const
export type KpUiImageAspect = (typeof KP_UI_IMAGE_ASPECTS)[number]
/** A map's height in pixels at the full width of the chat column. */
export const KP_UI_MAP_HEIGHT = kpUiNumberSpec(160, 640, 300)

export const KP_UI_PLACE_TAGS = {
  /** `query` is a few words that name what the photo shows, never an address. */
  SearchImage: {
    empty: true,
    props: { query: VALUE, aspect: kpUiChoiceSpec(KP_UI_IMAGE_ASPECTS), alt: VALUE }
  },
  /** Its stops are the MapMarker tags inside it, through any If or Each, then `markers={[…]}`. */
  Map: {
    props: { bind: CELL, markers: VALUE, route: FLAG, height: KP_UI_MAP_HEIGHT, label: VALUE }
  },
  MapMarker: {
    empty: true,
    props: { id: VALUE, lat: VALUE, lng: VALUE, label: VALUE, category: VALUE }
  }
} as const satisfies Readonly<Record<string, KpUiTagSpec>>
