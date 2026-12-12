import { Space, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { HTMLAttributes, ReactNode } from 'react'
import type {
  StockSplitDetail as SplitDetail,
  StockSplitLot,
  StockSplitOption,
} from '../../api/types'
import { EMPTY_VALUE, formatInteger, formatMoney } from '../../utils/format'
import { splitOptionCarryText, splitOptionKey, splitOptionOldText } from './splitOptions'
import { splitDetailSummary, stockTimeText, stockTypeLabel } from './stockLabels'

const NUMERIC = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const

function lotColumns(testIdPrefix: string): ColumnsType<StockSplitLot> {
  return [
    {
      title: '来源',
      key: 'source',
      render: (_value: unknown, lot) => (
        <Space size={4} style={{ whiteSpace: 'nowrap' }}>
          <span data-testid={`${testIdPrefix}-lot-source`}>
            {stockTypeLabel(lot.type)} #{lot.tradeId}
          </span>
          {lot.fractionSource && (
            <Tag data-testid={`${testIdPrefix}-lot-fraction-source`}>零股来源</Tag>
          )}
        </Space>
      ),
    },
    {
      title: '时间（美东）',
      key: 'time',
      render: (_value: unknown, lot) => (
        <span data-testid={`${testIdPrefix}-lot-time`} style={{ whiteSpace: 'nowrap' }}>
          {stockTimeText(lot)}
        </span>
      ),
    },
    {
      title: '调整前 → 后股数',
      key: 'shares',
      align: 'right',
      render: (_value: unknown, lot) => (
        <span data-testid={`${testIdPrefix}-lot-shares`} style={NUMERIC}>
          {formatInteger(lot.sharesBefore)} → {formatInteger(lot.sharesAfter)}
        </span>
      ),
    },
    {
      title: '调整后成本',
      key: 'costAfter',
      align: 'right',
      render: (_value: unknown, lot) => (
        <span data-testid={`${testIdPrefix}-lot-cost`} style={NUMERIC}>
          {formatMoney(lot.costAfter)}
        </span>
      ),
    },
    {
      title: '每股成本',
      key: 'costPerShareAfter',
      align: 'right',
      render: (_value: unknown, lot) => (
        <span data-testid={`${testIdPrefix}-lot-cost-per-share`} style={NUMERIC}>
          {formatMoney(lot.costPerShareAfter)}
        </span>
      ),
    },
  ]
}

interface StockSplitDetailProps {
  detail: SplitDetail
  /** `split-preview` (试算区) or `stock-split-detail` (股票交易列表展开). */
  testIdPrefix: string
  /**
   * FEAT-062: the 新代码 cell of an affected option in the 试算区 (input). Without it the saved
   * `newContractLabel` is shown.
   */
  renderNewSymbol?: (option: StockSplitOption) => ReactNode
}

interface SplitOptionsProps {
  options: StockSplitOption[]
  testIdPrefix: string
  renderNewSymbol: ((option: StockSplitOption) => ReactNode) | undefined
}

/**
 * FEAT-062 期权区: each affected option position — 旧合约 → 新代码 (input in the 试算区, the
 * adjusted contract once saved) → 结转开仓净额, 每张交割, 覆盖 / 冻结 (all from the backend).
 */
function SplitOptions({ options, testIdPrefix, renderNewSymbol }: SplitOptionsProps) {
  return (
    <Space
      orientation="vertical"
      size={8}
      style={{ width: '100%' }}
      data-testid={`${testIdPrefix}-options`}
    >
      <Typography.Text strong>期权</Typography.Text>
      {options.map((option) => (
        <Space
          key={splitOptionKey(option)}
          orientation="vertical"
          size={2}
          style={{ width: '100%' }}
          data-testid={`${testIdPrefix}-option-row`}
          data-contract={option.contractLabel}
        >
          <Typography.Text data-testid={`${testIdPrefix}-option-old`}>
            {splitOptionOldText(option)}
          </Typography.Text>
          {renderNewSymbol === undefined ? (
            <Typography.Text data-testid={`${testIdPrefix}-option-new`}>
              → {option.newContractLabel ?? option.newSymbol ?? EMPTY_VALUE}
            </Typography.Text>
          ) : (
            renderNewSymbol(option)
          )}
          <Typography.Text type="secondary" data-testid={`${testIdPrefix}-option-carry`}>
            {splitOptionCarryText(option)}
          </Typography.Text>
        </Space>
      ))}
    </Space>
  )
}

/**
 * A split's result: summary line, total / average cost after, every lot before → after and
 * (FEAT-062) the affected options.
 */
export function StockSplitDetail({
  detail,
  testIdPrefix,
  renderNewSymbol,
}: StockSplitDetailProps) {
  return (
    <Space orientation="vertical" size={8} style={{ width: '100%' }} data-testid={testIdPrefix}>
      <Typography.Text strong data-testid={`${testIdPrefix}-summary`}>
        {splitDetailSummary(detail)}
      </Typography.Text>
      <Typography.Text type="secondary" data-testid={`${testIdPrefix}-cost`}>
        总成本 {formatMoney(detail.costBefore)} → {formatMoney(detail.costAfter)}，每股平均成本{' '}
        {formatMoney(detail.averageCostAfter)}
      </Typography.Text>
      <Table<StockSplitLot>
        rowKey="tradeId"
        size="small"
        columns={lotColumns(testIdPrefix)}
        dataSource={detail.lots}
        pagination={false}
        onRow={(lot) =>
          ({
            'data-testid': `${testIdPrefix}-lot-row`,
            'data-trade-id': lot.tradeId,
          }) as HTMLAttributes<HTMLElement>
        }
      />
      {detail.options !== undefined && detail.options.length > 0 && (
        <SplitOptions
          options={detail.options}
          testIdPrefix={testIdPrefix}
          renderNewSymbol={renderNewSymbol}
        />
      )}
    </Space>
  )
}
