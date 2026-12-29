import { Collapse, Skeleton, Space, Typography } from 'antd'
import { lazy, Suspense } from 'react'
import { useIsAllAccounts } from '../../account/AccountContext'
import { useAccountQuery } from '../../account/useAccountQuery'
import { getExpirationWeeks, statisticsQueryKeys } from '../../api/statistics'
import { QueryError } from '../QueryError'
import { ChartErrorBoundary } from '../statistics/ChartErrorBoundary'
import {
  EXPIRATION_WEEKS_EMPTY_TEXT,
  EXPIRATION_WEEKS_NEEDS_ACCOUNT_TEXT,
  EXPIRATION_WEEKS_NOTE,
  EXPIRATION_WEEKS_TITLE,
} from './expirationWeeks'

// The chart library is loaded only when the section is opened.
const ExpirationWeeksChart = lazy(() =>
  import('./ExpirationWeeksChart').then((module) => ({ default: module.ExpirationWeeksChart })),
)

const PREFIX = 'stats-expiration-weeks'

function Loading() {
  return (
    <div data-testid={`${PREFIX}-loading`}>
      <Skeleton active paragraph={{ rows: 4 }} />
    </div>
  )
}

function ExpirationWeeks() {
  const { data, error, isFetching, refetch } = useAccountQuery({
    queryKey: statisticsQueryKeys.expirationWeeks,
    queryFn: ({ signal }) => getExpirationWeeks(signal),
  })
  if (error && !isFetching) {
    return (
      <QueryError
        title="无法加载当前持仓到期分布"
        error={error}
        retrying={isFetching}
        onRetry={() => void refetch()}
        testIdPrefix={PREFIX}
      />
    )
  }
  if (data === undefined) return <Loading />
  if (data.positionCount === 0) {
    return (
      <Typography.Text type="secondary" data-testid={`${PREFIX}-empty`}>
        {EXPIRATION_WEEKS_EMPTY_TEXT}
      </Typography.Text>
    )
  }
  return (
    // Also catches a chart library that fails to load.
    <ChartErrorBoundary testId={PREFIX}>
      <Suspense fallback={<Loading />}>
        <ExpirationWeeksChart data={data} />
      </Suspense>
    </ChartErrorBoundary>
  )
}

/**
 * FEAT-069: 当前持仓按到期周 below the option positions, collapsed at first and requested only when
 * opened. Every position of the account, whatever the 到期 filter. Single account only (Q366).
 */
export function ExpirationWeeksSection() {
  const isAllAccounts = useIsAllAccounts()
  return (
    <Collapse
      data-testid={PREFIX}
      items={[
        {
          key: 'weeks',
          label: <span data-testid={`${PREFIX}-toggle`}>{EXPIRATION_WEEKS_TITLE}</span>,
          children: isAllAccounts ? (
            <Typography.Text type="secondary" data-testid={`${PREFIX}-needs-account`}>
              {EXPIRATION_WEEKS_NEEDS_ACCOUNT_TEXT}
            </Typography.Text>
          ) : (
            <Space orientation="vertical" size={12} style={{ width: '100%' }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid={`${PREFIX}-note`}>
                {EXPIRATION_WEEKS_NOTE}
              </Typography.Text>
              <ExpirationWeeks />
            </Space>
          ),
        },
      ]}
    />
  )
}
