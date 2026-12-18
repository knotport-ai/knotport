// People requests waiting on you (incoming friend requests and nearby code comparisons), for the rail's dot. A
// friend request is also an Activity row and so counted on the bell; a nearby comparison lives in People only, so
// the dot is how the bell shows it.
import { peopleWaitingCount } from '@/components/people/nearby/nearby-view-model'
import { useNearby } from '@/components/people/nearby/use-nearby'
import { usePeople } from '@/components/people/use-people'

/** Reads only what the renderer already holds; the People section owns account resync. */
export function useActivityPeopleRequests(): number {
  const people = usePeople()
  // Subscribe to the shared nearby snapshot only; null starts no scan.
  const nearby = useNearby(null)
  return peopleWaitingCount(people.snapshot, nearby?.view ?? null)
}
