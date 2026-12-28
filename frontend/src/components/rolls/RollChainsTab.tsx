import { Button, Empty, Segmented, Space, Spin, Typography } from 'antd'
import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useIsAllAccounts } from '../../account/AccountContext'
import { useAccountQuery } from '../../account/useAccountQuery'
import { getRollChains, optionRollQueryKeys } from '../../api/optionRolls'
import { QueryError } from '../QueryError'
import { ManualLinkModal } from './ManualLinkModal'
import { RollChainTable } from './RollChainTable'
import { ROLL_STATUS_FILTER_LABELS, ROLLS_EMPTY, ROLLS_HINT } from './rollLabels'
import {
  parseRollStatus,
  ROLL_BAD_STATUS,
  ROLL_STATUS_FILTERS,
  withRollStatus,
} from './rollSearch'
import { RollSuggestions } from './RollSuggestions'
import { UnlinkModal, type UnlinkTarget } from './UnlinkModal'

/**
 * FEAT-024 策略 → 展期链. The backend derives the chains from the current records; this tab only
 * shows them and saves links. 全部账户: chains with 账户, no suggestions and no actions (Q217).
 */
export function RollChainsTab() {
  const allAccounts = useIsAllAccounts()
  const [search, setSearch] = useSearchParams()
  const status = parseRollStatus(search)
  const [manualOpen, setManualOpen] = useState(false)
  const [unlinking, setUnlinking] = useState<UnlinkTarget | null>(null)
  const query = useAccountQuery({
    queryKey: optionRollQueryKeys.chains(status ?? 'ALL'),
    queryFn: ({ signal }) => getRollChains(status ?? 'ALL', signal),
    enabled: status !== null,
    keepPrevious: true,
  })

  let content: ReactNode
  if (status === null) {
    content = null
  } else if (query.error !== null) {
    content = (
      <QueryError
        title="无法加载展期链"
        error={query.error}
        retrying={query.isFetching}
        onRetry={() => void query.refetch()}
        testIdPrefix="rolls"
      />
    )
  } else if (query.data === undefined) {
    content = (
      <div data-testid="rolls-loading" style={{ textAlign: 'center', padding: 24 }}>
        <Spin />
      </div>
    )
  } else {
    content = (
      <RollChainTable
        chains={query.data.chains}
        loading={query.isPlaceholderData}
        empty={
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={<span data-testid="rolls-empty">{ROLLS_EMPTY[status]}</span>}
          />
        }
        onUnlink={setUnlinking}
      />
    )
  }

  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }} data-testid="rolls-page">
      <Typography.Text type="secondary" data-testid="rolls-hint">
        {ROLLS_HINT}
      </Typography.Text>
      {!allAccounts && <RollSuggestions />}
      <Space size={16} wrap>
        <Segmented
          value={status ?? ''}
          options={ROLL_STATUS_FILTERS.map((value) => ({
            value,
            label: (
              <span data-testid={`rolls-status-${value}`}>{ROLL_STATUS_FILTER_LABELS[value]}</span>
            ),
          }))}
          onChange={(value) => {
            const next = ROLL_STATUS_FILTERS.find((candidate) => candidate === value)
            if (next !== undefined) setSearch(withRollStatus(search, next))
          }}
          data-testid="rolls-status"
        />
        {!allAccounts && (
          <Button
            onClick={() => {
              setManualOpen(true)
            }}
            data-testid="rolls-manual-open"
          >
            手动关联
          </Button>
        )}
      </Space>
      {status === null && (
        <Typography.Text type="danger" data-testid="rolls-status-error">
          {ROLL_BAD_STATUS}
        </Typography.Text>
      )}
      {content}
      {manualOpen && (
        <ManualLinkModal
          onDone={() => {
            setManualOpen(false)
          }}
        />
      )}
      {unlinking !== null && (
        <UnlinkModal
          target={unlinking}
          onDone={() => {
            setUnlinking(null)
          }}
        />
      )}
    </Space>
  )
}
