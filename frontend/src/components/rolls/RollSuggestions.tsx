import { App, Button, Card, Space, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState, type HTMLAttributes } from 'react'
import { useAccountQuery } from '../../account/useAccountQuery'
import {
  dismissRoll,
  getRollSuggestions,
  linkRoll,
  optionRollQueryKeys,
} from '../../api/optionRolls'
import type { RollPairsRequest, RollSuggestion } from '../../api/types'
import { QueryError } from '../QueryError'
import { RollActionErrorAlert } from './RollActionErrorAlert'
import { tradeSummaryText } from './rollLabels'
import { RollOpenChecks } from './RollOpenChecks'
import { useRollMutation } from './useRollMutation'

interface SuggestionAction extends RollPairsRequest {
  kind: 'link' | 'dismiss'
}

/**
 * FEAT-024 rule 4, 可能的展期（N）: closes without any link and the opens of the next 14 days.
 * Hidden when there are none. Nothing is preselected: only the user decides what is a roll.
 * Mounted for a single account only (the endpoint rejects 全部账户).
 */
export function RollSuggestions() {
  const { message } = App.useApp()
  const query = useAccountQuery({
    queryKey: optionRollQueryKeys.suggestions,
    queryFn: ({ signal }) => getRollSuggestions(signal),
  })
  const [picked, setPicked] = useState<Record<number, number[]>>({})
  const action = useRollMutation(
    ({ kind, closeTradeId, openTradeIds }: SuggestionAction) =>
      kind === 'link'
        ? linkRoll({ closeTradeId, openTradeIds })
        : dismissRoll({ closeTradeId, openTradeIds }),
    ({ kind, closeTradeId }) => {
      setPicked((previous) => ({ ...previous, [closeTradeId]: [] }))
      void message.success(kind === 'link' ? '已关联' : '已标为不是展期')
    },
  )

  /** Only candidates still offered: a picked one may have gone since. */
  const pickedOf = (item: RollSuggestion) =>
    (picked[item.close.tradeId] ?? []).filter((id) =>
      item.candidates.some((candidate) => candidate.tradeId === id),
    )
  const running = (item: RollSuggestion, kind: SuggestionAction['kind']) =>
    action.pending &&
    action.variables?.closeTradeId === item.close.tradeId &&
    action.variables.kind === kind

  const columns: ColumnsType<RollSuggestion> = [
    {
      title: '平仓',
      key: 'close',
      render: (_value: unknown, item) => (
        <span data-testid="rolls-suggestion-close">{tradeSummaryText(item.close)}</span>
      ),
    },
    {
      title: '候选开仓',
      key: 'candidates',
      render: (_value: unknown, item) => (
        <RollOpenChecks
          opens={item.candidates}
          selected={pickedOf(item)}
          disabled={action.pending}
          onChange={(selected) => {
            setPicked((previous) => ({ ...previous, [item.close.tradeId]: selected }))
          }}
          testIdPrefix="rolls-suggestion"
        />
      ),
    },
    {
      title: '操作',
      key: 'actions',
      render: (_value: unknown, item) => (
        <Space size={8} wrap>
          <Button
            size="small"
            type="primary"
            disabled={pickedOf(item).length === 0 || (action.pending && !running(item, 'link'))}
            loading={running(item, 'link')}
            onClick={() => {
              action.run({
                kind: 'link',
                closeTradeId: item.close.tradeId,
                openTradeIds: pickedOf(item),
              })
            }}
            data-testid="rolls-suggestion-link"
          >
            关联所选
          </Button>
          <Button
            size="small"
            disabled={action.pending && !running(item, 'dismiss')}
            loading={running(item, 'dismiss')}
            onClick={() => {
              // Contract: every candidate shown on this row, so later ones are not dismissed.
              action.run({
                kind: 'dismiss',
                closeTradeId: item.close.tradeId,
                openTradeIds: item.candidates.map((candidate) => candidate.tradeId),
              })
            }}
            data-testid="rolls-suggestion-dismiss"
          >
            不是展期
          </Button>
        </Space>
      ),
    },
  ]

  return (
    <>
      {query.error !== null && (
        <QueryError
          title="无法加载可能的展期"
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
          testIdPrefix="rolls-suggestions"
        />
      )}
      {/* Outside the card: after a stale-page error the row, or the whole card, may be gone. */}
      <RollActionErrorAlert error={action.error} testId="rolls-action-error" />
      {query.data !== undefined && query.data.count > 0 && (
        <Card
          size="small"
          title={
            <span data-testid="rolls-suggestions-title">{`可能的展期（${String(query.data.count)}）`}</span>
          }
          data-testid="rolls-suggestions"
        >
          <Table<RollSuggestion>
            rowKey={(item) => item.close.tradeId}
            size="small"
            columns={columns}
            dataSource={query.data.items}
            pagination={false}
            onRow={(item) =>
              ({
                'data-testid': 'rolls-suggestion-row',
                'data-close-trade-id': item.close.tradeId,
              }) as HTMLAttributes<HTMLElement>
            }
            scroll={{ x: 'max-content' }}
          />
        </Card>
      )}
    </>
  )
}
