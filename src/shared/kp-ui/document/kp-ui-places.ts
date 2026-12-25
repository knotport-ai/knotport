// The stops of a Map: what its MapMarker tags and its `markers` say, in the order they are written.
import {
  isKpUiList,
  isKpUiLiteral,
  isKpUiRecord,
  type KpUiLiteral,
  type KpUiValue
} from '../expression/kp-ui-expression'
import { isKpUiNumber } from '../expression/kp-ui-function-values'
import type { KpUiScope } from '../expression/kp-ui-scope'
import { printKpUiValue } from '../expression/kp-ui-text-parts'
import { isKpUiElement, kpUiChildren, type KpUiElementNode } from './kp-ui-document'
import { readKpUiRepeats } from './kp-ui-each'
import { isKpUiHidden, readKpUiProp } from './kp-ui-props'

export type KpUiPlace = {
  /** Unique among the map's stops, for drawing; `value` is what picking it puts in the cell. */
  readonly id: string
  readonly value: KpUiLiteral
  readonly lat: number
  readonly lng: number
  readonly label: string
  readonly category: string | null
}

/** Beyond these latitudes the map's projection runs off to infinity. */
const LATITUDE = 85.05
const MOST_PLACES = 100

type Fields = (name: string) => KpUiValue

function placeOf(read: Fields, index: number): KpUiPlace | null {
  const lat = read('lat')
  const lng = read('lng') ?? read('lon')
  if (!isKpUiNumber(lat) || !isKpUiNumber(lng) || Math.abs(lat) > LATITUDE) {
    return null
  }
  if (Math.abs(lng) > 180) {
    return null
  }
  const text = (name: string): string | null => {
    const value = read(name)
    return value === null || typeof value === 'object' ? null : printKpUiValue(value)
  }
  const label = text('label') ?? text('name') ?? ''
  const written = read('id')
  const id = text('id') ?? (label || `#${index}`)
  return {
    id,
    value: written !== null && isKpUiLiteral(written) ? written : id,
    lat,
    lng,
    label,
    category: text('category')?.toLowerCase() ?? null
  }
}

function collect(node: KpUiElementNode, scope: KpUiScope, into: KpUiPlace[]): void {
  for (const child of kpUiChildren(node)) {
    if (!isKpUiElement(child) || isKpUiHidden(child, scope) || into.length >= MOST_PLACES) {
      continue
    }
    if (child.t === 'MapMarker') {
      const place = placeOf((name) => readKpUiProp(child, name, scope), into.length)
      if (place) {
        into.push(place)
      }
    } else if (child.t === 'Each') {
      for (const repeat of readKpUiRepeats(child, scope)) {
        collect(child, repeat.scope, into)
      }
    } else if (child.t !== 'If' || readKpUiProp(child, 'test', scope)) {
      collect(child, scope, into)
    }
  }
}

export function readKpUiPlaces(node: KpUiElementNode, scope: KpUiScope): KpUiPlace[] {
  const places: KpUiPlace[] = []
  collect(node, scope, places)
  const markers = readKpUiProp(node, 'markers', scope)
  for (const marker of isKpUiList(markers) ? markers : []) {
    const place = isKpUiRecord(marker)
      ? placeOf(
          (name) => (Object.hasOwn(marker, name) ? (marker[name] ?? null) : null),
          places.length
        )
      : null
    if (place && places.length < MOST_PLACES) {
      places.push(place)
    }
  }
  // Two stops with one id would be picked together, so a repeat gets its position as well.
  const seen = new Set<string>()
  return places.map((place, index) => {
    const id = seen.has(place.id) ? `${place.id}#${index}` : place.id
    seen.add(id)
    return id === place.id ? place : { ...place, id }
  })
}
