// Discover with a fake network that answers when the browser test says so.
// tests/component-fixtures/late-answers.spec.ts requires that a search on its way moves nothing.
import { defineFixture } from '../../component-fixtures/component-fixture'
import { nextAnswer } from '../../component-fixtures/fixture-answers'
import type { DiscoveryItem } from '../../../../shared/ucp/ucp-wire'
import { ArtifactsDiscoverTab } from './ArtifactsDiscoverTab'
import { DISCOVER_PAGE_SIZE } from './discover-search-params'

const noop = (): void => {}

function listings(name: string, count: number): DiscoveryItem[] {
  return Array.from({ length: count }, (_, index) => {
    const id = `${name.toLowerCase()}-${index + 1}`
    return {
      resource_id: id,
      canonical_uri: `knotport://harbor/${id}`,
      https_url: `https://knotport.com/harbor/${id}`,
      ucp_profile_url: `https://knotport.com/harbor/${id}/.well-known/ucp`,
      owner_display_name: 'Harbor',
      resource_kind: 'service',
      title: `${name} ${index + 1}`,
      summary: 'Opening hours, prices and bookings.',
      category: 'service',
      tags: ['kp:cat:service', 'kp:type:store'],
      capabilities: [],
      transports: [],
      currency: 'USD',
      host_online: true
    }
  })
}

const discover = nextAnswer<DiscoveryItem[]>({
  first: listings('Bakery', DISCOVER_PAGE_SIZE),
  more: listings('Bookshop', 4),
  second: listings('Florist', DISCOVER_PAGE_SIZE)
})

export const discoverSearch = defineFixture({
  width: 860,
  render: () => (
    <div className="flex h-[640px] flex-col">
      <ArtifactsDiscoverTab
        accountIdentity="ada"
        refreshSignal={0}
        onOpenShareLink={noop}
        onOpenPublish={noop}
        onAskBot={noop}
        discoverResources={discover}
      />
    </div>
  )
})
