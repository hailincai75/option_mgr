import { Tabs } from 'antd'
import { useSearchParams } from 'react-router-dom'
import { RollChainsTab } from '../components/rolls/RollChainsTab'
import { parseStrategiesTab, withStrategiesTab } from '../components/rolls/rollSearch'
import { UnderlyingGroupsPage } from './UnderlyingGroupsPage'

/**
 * 策略 page (Q353): 按标的 (default, FEAT-021 unchanged) and 展期链 (FEAT-024); the tab is in the
 * URL. Only the shown tab is mounted, so the other one sends no requests.
 */
export function StrategiesPage() {
  const [search, setSearch] = useSearchParams()
  return (
    <Tabs
      activeKey={parseStrategiesTab(search)}
      onChange={(key) => {
        setSearch(withStrategiesTab(search, key === 'rolls' ? 'rolls' : 'underlying'))
      }}
      destroyOnHidden
      data-testid="strategies-tabs"
      items={[
        {
          key: 'underlying',
          label: <span data-testid="strategies-tab-underlying">按标的</span>,
          children: <UnderlyingGroupsPage />,
        },
        {
          key: 'rolls',
          label: <span data-testid="strategies-tab-rolls">展期链</span>,
          children: <RollChainsTab />,
        },
      ]}
    />
  )
}
