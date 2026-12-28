import { useEffect, useEffectEvent, useState, type RefObject } from 'react'
import {
  rememberedRowCount,
  rememberedRowShapes,
  rememberRowCount,
  rememberRowShapes
} from './settings-row-count-memory'

/**
 * How many rows `list` had last time, for the placeholders of its first load; null when it never
 * loaded here. Remembers `rowCount` once `loaded`. Name one list, not one per host.
 */
export function useRememberedRowCount(
  list: string,
  loaded: boolean,
  rowCount: number
): number | null {
  const [remembered] = useState(() => rememberedRowCount(list))
  useEffect(() => {
    if (loaded) {
      rememberRowCount(list, rowCount)
    }
  }, [list, loaded, rowCount])
  return remembered
}

/**
 * What `measure` said about each of `list`'s rows last time, for the placeholders of rows that differ
 * in height; null when it never loaded here. Reads the children of `rows` once `loaded` and whenever
 * `rowCount` changes, not when the user opens or closes a row.
 */
export function useRememberedRowShapes(
  list: string,
  loaded: boolean,
  rowCount: number,
  rows: RefObject<HTMLElement | null>,
  measure: (row: Element) => number
): number[] | null {
  const [remembered] = useState(() => rememberedRowShapes(list))
  const remember = useEffectEvent(() => {
    rememberRowShapes(
      list,
      Array.from(rows.current?.children ?? [])
        .slice(0, rowCount)
        .map(measure)
    )
  })
  useEffect(() => {
    if (loaded) {
      remember()
    }
  }, [list, loaded, rowCount])
  return remembered
}
