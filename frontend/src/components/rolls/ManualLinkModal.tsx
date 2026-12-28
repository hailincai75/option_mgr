import { App, Button, Empty, Modal, Radio, Space, Spin, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState, type HTMLAttributes, type ReactNode } from 'react'
import { useAccountQuery } from '../../account/useAccountQuery'
import { getRollCloses, getRollOpens, linkRoll, optionRollQueryKeys } from '../../api/optionRolls'
import type { RollCloseChoice, RollPairsRequest } from '../../api/types'
import { QueryError } from '../QueryError'
import { RollActionErrorAlert } from './RollActionErrorAlert'
import { linkText, tradeSummaryText } from './rollLabels'
import { RollOpenChecks } from './RollOpenChecks'
import { useRollMutation } from './useRollMutation'

function Loading({ testId }: { testId: string }) {
  return (
    <div data-testid={testId} style={{ textAlign: 'center', padding: 16 }}>
      <Spin />
    </div>
  )
}

/** Step 2: every open the chosen close can be linked to, as the backend lists them. */
function OpenChoices({
  closeTradeId,
  selected,
  disabled,
  onChange,
}: {
  closeTradeId: number
  selected: number[]
  disabled: boolean
  onChange: (selected: number[]) => void
}) {
  const query = useAccountQuery({
    queryKey: optionRollQueryKeys.opens(closeTradeId),
    queryFn: ({ signal }) => getRollOpens(closeTradeId, signal),
  })
  if (query.error !== null) {
    return (
      <QueryError
        title="无法加载可选开仓"
        error={query.error}
        retrying={query.isFetching}
        onRetry={() => void query.refetch()}
        testIdPrefix="roll-manual-opens"
      />
    )
  }
  if (query.data === undefined) return <Loading testId="roll-manual-opens-loading" />
  if (query.data.opens.length === 0) {
    return (
      <Typography.Text type="secondary" data-testid="roll-manual-opens-empty">
        没有可关联的开仓
      </Typography.Text>
    )
  }
  return (
    <div data-testid="roll-manual-opens" style={{ maxHeight: 240, overflow: 'auto' }}>
      <RollOpenChecks
        opens={query.data.opens}
        selected={selected}
        disabled={disabled}
        onChange={onChange}
        testIdPrefix="roll-manual"
      />
    </div>
  )
}

/**
 * FEAT-024 rule 5 手动关联: choose a close, then the opens to link. Which pairs are possible, and
 * the final check, are the backend's.
 */
export function ManualLinkModal({ onDone }: { onDone: () => void }) {
  const { message } = App.useApp()
  const [closeTradeId, setCloseTradeId] = useState<number | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const closes = useAccountQuery({
    queryKey: optionRollQueryKeys.closes,
    queryFn: ({ signal }) => getRollCloses(signal),
  })
  const action = useRollMutation(
    (request: RollPairsRequest) => linkRoll(request),
    () => {
      void message.success('已关联')
      onDone()
    },
  )

  const chooseClose = (tradeId: number) => {
    if (action.pending || tradeId === closeTradeId) return
    setCloseTradeId(tradeId)
    setSelected([])
    action.clearError()
  }

  const columns: ColumnsType<RollCloseChoice> = [
    {
      title: '平仓',
      key: 'close',
      render: (_value: unknown, close) => (
        <Radio
          checked={close.tradeId === closeTradeId}
          disabled={action.pending}
          onChange={() => {
            chooseClose(close.tradeId)
          }}
        >
          {tradeSummaryText(close)}
        </Radio>
      ),
    },
    {
      title: '已有关联',
      key: 'links',
      render: (_value: unknown, close) => (
        <Typography.Text type="secondary" data-testid="roll-manual-close-links">
          {close.links.length === 0
            ? '—'
            : close.links.map((link) => <div key={link.tradeId}>{linkText(link)}</div>)}
        </Typography.Text>
      ),
    },
  ]

  let closeList: ReactNode
  if (closes.error !== null) {
    closeList = (
      <QueryError
        title="无法加载平仓"
        error={closes.error}
        retrying={closes.isFetching}
        onRetry={() => void closes.refetch()}
        testIdPrefix="roll-manual-closes"
      />
    )
  } else if (closes.data === undefined) {
    closeList = <Loading testId="roll-manual-closes-loading" />
  } else if (closes.data.closes.length === 0) {
    closeList = (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={<span data-testid="roll-manual-closes-empty">没有可以关联的平仓</span>}
      />
    )
  } else {
    closeList = (
      <Table<RollCloseChoice>
        rowKey="tradeId"
        size="small"
        columns={columns}
        dataSource={closes.data.closes}
        pagination={false}
        onRow={(close) =>
          ({
            'data-testid': 'roll-manual-close-row',
            'data-trade-id': close.tradeId,
            style: { cursor: 'pointer' },
            onClick: () => {
              chooseClose(close.tradeId)
            },
          }) as HTMLAttributes<HTMLElement>
        }
        scroll={{ x: 'max-content', y: 240 }}
      />
    )
  }

  return (
    <Modal
      open
      title="手动关联"
      width={860}
      onCancel={onDone}
      footer={null}
      data-testid="roll-manual-modal"
    >
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text strong>1. 选择平仓</Typography.Text>
        {closeList}
        <Typography.Text strong>2. 勾选开仓（可多选）</Typography.Text>
        {closeTradeId === null ? (
          <Typography.Text type="secondary">先选择一笔平仓</Typography.Text>
        ) : (
          <OpenChoices
            closeTradeId={closeTradeId}
            selected={selected}
            disabled={action.pending}
            onChange={setSelected}
          />
        )}
        <RollActionErrorAlert error={action.error} testId="roll-manual-error" />
        <Space>
          <Button
            type="primary"
            disabled={closeTradeId === null || selected.length === 0}
            loading={action.pending}
            onClick={() => {
              if (closeTradeId !== null) action.run({ closeTradeId, openTradeIds: selected })
            }}
            data-testid="roll-manual-submit"
          >
            关联所选
          </Button>
          <Button onClick={onDone} data-testid="roll-manual-cancel">
            取消
          </Button>
        </Space>
      </Space>
    </Modal>
  )
}
