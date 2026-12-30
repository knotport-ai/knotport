// Discover's search: the last answer stays on screen until the next one arrives, and paging always
// continues the search that produced the list, never the one being typed.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DiscoveryItem } from '../../../../shared/ucp/ucp-wire'
import type { UcpDiscoverRpcParams } from '../ucp/ucp-rpc'
import type { DiscoverFilterState } from './ArtifactsDiscoverFilters'
import { buildDiscoverParams, DISCOVER_PAGE_SIZE } from './discover-search-params'

export type DiscoverResources = (params?: UcpDiscoverRpcParams) => Promise<DiscoveryItem[]>

/** The search an answer belongs to. */
type DiscoverQuestion = { query: string; filters: DiscoverFilterState }

type DiscoverResults = DiscoverQuestion & {
  kind: 'results'
  items: DiscoveryItem[]
  /** Rows the server has sent for this search, repeats included. */
  nextOffset: number
  hasMore: boolean
}

export type DiscoverAnswer =
  | DiscoverResults
  | (DiscoverQuestion & { kind: 'failed'; error: unknown })

function appendPage(results: DiscoverResults, page: DiscoveryItem[]): DiscoverResults {
  const seen = new Set(results.items.map((item) => item.resource_id))
  return {
    ...results,
    items: [...results.items, ...page.filter((item) => !seen.has(item.resource_id))],
    nextOffset: results.nextOffset + page.length,
    hasMore: page.length >= DISCOVER_PAGE_SIZE
  }
}

/** Belongs to one account: mount it anew for another, so nothing carries over and late answers drop. */
export function useDiscoverSearch({
  query,
  filters,
  refreshSignal,
  discoverResources,
  onLoadingChange,
  onLoadMoreFailed
}: {
  query: string
  filters: DiscoverFilterState
  refreshSignal: number
  discoverResources: DiscoverResources
  onLoadingChange?: (loading: boolean) => void
  onLoadMoreFailed: (error: unknown) => void
}): {
  /** Null until the first search has answered. */
  answer: DiscoverAnswer | null
  /** The answer is to an earlier search than the one now asked for. */
  outdated: boolean
  /** A first page is on its way. */
  searching: boolean
  loadingMore: boolean
  search: () => Promise<void>
  loadMore: () => Promise<void>
} {
  const [answer, setAnswer] = useState<DiscoverAnswer | null>(null)
  const [firstPagePending, setFirstPagePending] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  // Counts searches, not pages: a page can only be outdated by a search, never the other way round.
  const searchSeq = useRef(0)
  const outdated = answer !== null && (answer.query !== query || answer.filters !== filters)
  // From the very render that asks for something else, before its request has left.
  const searching = firstPagePending || outdated

  const search = useCallback(async (): Promise<void> => {
    const seq = ++searchSeq.current
    setFirstPagePending(true)
    setLoadingMore(false)
    onLoadingChange?.(true)
    let next: DiscoverAnswer
    try {
      const page = await discoverResources(buildDiscoverParams(query, filters, 0))
      const items = Array.isArray(page) ? page : []
      next = {
        kind: 'results',
        query,
        filters,
        items,
        nextOffset: items.length,
        hasMore: items.length >= DISCOVER_PAGE_SIZE
      }
    } catch (error) {
      next = { kind: 'failed', query, filters, error }
    }
    if (seq !== searchSeq.current) {
      return
    }
    setAnswer(next)
    setFirstPagePending(false)
    onLoadingChange?.(false)
  }, [discoverResources, filters, onLoadingChange, query])

  useEffect(() => {
    void search()
    return () => {
      searchSeq.current += 1
      onLoadingChange?.(false)
    }
  }, [onLoadingChange, refreshSignal, search])

  const loadMore = async (): Promise<void> => {
    if (searching || loadingMore || answer?.kind !== 'results' || !answer.hasMore) {
      return
    }
    const seq = searchSeq.current
    setLoadingMore(true)
    try {
      const page = await discoverResources(
        buildDiscoverParams(answer.query, answer.filters, answer.nextOffset)
      )
      if (seq !== searchSeq.current) {
        return
      }
      const items = Array.isArray(page) ? page : []
      // Only onto the very list it continues.
      setAnswer((current) => (current === answer ? appendPage(answer, items) : current))
    } catch (error) {
      if (seq !== searchSeq.current) {
        return
      }
      onLoadMoreFailed(error)
    }
    setLoadingMore(false)
  }

  return { answer, outdated, searching, loadingMore, search, loadMore }
}
