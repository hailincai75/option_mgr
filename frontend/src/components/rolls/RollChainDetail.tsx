import { Button, Space, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { HTMLAttributes } from 'react'
import type { RollChain, RollChainRow } from '../../api/types'
import { EMPTY_VALUE, formatLocalDateTime } from '../../utils/format'
import { SignedMoney } from '../position/PositionCells'
import { firstRowsOfRolls, linkText, rowContractText, rowTypeText } from './rollLabels'
import type { UnlinkTarget } from './UnlinkModal'

const NOWRAP = { whiteSpace: 'nowrap' } as const

/** FEAT-024 rule 6: the chain's records. `onUnlink` is absent in 全部账户 mode (read-only). */
export function RollChainDetail({
  chain,
  onUnlink,
}: {
  chain: RollChain
  onUnlink?: (target: UnlinkTarget) => void
}) {
  const firstRows = firstRowsOfRolls(chain.rows)
  const columns: ColumnsType<RollChainRow> = [
    {
      title: '时间（美东）',
      key: 'tradedAt',
      render: (_value: unknown, row) => (
        <span data-testid="roll-row-time" style={NOWRAP}>
          {formatLocalDateTime(row.tradedAtLocal)}
        </span>
      ),
    },
    {
      title: '类型',
      key: 'type',
      render: (_value: unknown, row) => (
        <span data-testid="roll-row-type" style={NOWRAP}>
          {rowTypeText(row)}
        </span>
      ),
    },
    {
      title: '合约',
      key: 'contract',
      render: (_value: unknown, row) => (
        <span data-testid="roll-row-contract">{rowContractText(row)}</span>
      ),
    },
    {
      title: '张数',
      key: 'contracts',
      align: 'right',
      render: (_value: unknown, row) => (
        <span data-testid="roll-row-contracts">{row.contracts}</span>
      ),
    },
    {
      title: '现金变动',
      key: 'cashChange',
      align: 'right',
      render: (_value: unknown, row) => (
        <SignedMoney value={row.cashChange} testId="roll-row-cash" />
      ),
    },
    {
      title: '已实现',
      key: 'realizedPnl',
      align: 'right',
      render: (_value: unknown, row) =>
        row.realizedPnl === null ? (
          <span data-testid="roll-row-realized">{EMPTY_VALUE}</span>
        ) : (
          <SignedMoney value={row.realizedPnl} testId="roll-row-realized" />
        ),
    },
    {
      title: '展期 / 该次净额',
      key: 'roll',
      render: (_value: unknown, row) =>
        row.rollNumber === null ? (
          EMPTY_VALUE
        ) : (
          <Space size={8} style={NOWRAP}>
            <span data-testid="roll-row-roll-number">{`第 ${String(row.rollNumber)} 次`}</span>
            {firstRows.has(row.tradeId) && row.rollNetAmount !== null && (
              <SignedMoney value={row.rollNetAmount} testId="roll-row-roll-net" />
            )}
          </Space>
        ),
    },
    {
      title: '关联',
      key: 'links',
      render: (_value: unknown, row) =>
        row.type !== 'CLOSE' || row.links.length === 0 ? (
          EMPTY_VALUE
        ) : (
          <Space orientation="vertical" size={2}>
            {row.links.map((link) => (
              <Space key={link.tradeId} size={4} style={NOWRAP}>
                <span
                  data-testid="roll-link"
                  data-close-trade-id={row.tradeId}
                  data-open-trade-id={link.tradeId}
                  data-source={link.source}
                >
                  {linkText(link)}
                </span>
                {onUnlink !== undefined && (
                  <Button
                    type="link"
                    size="small"
                    onClick={() => {
                      onUnlink({ close: row, link })
                    }}
                    data-testid="roll-unlink"
                    data-close-trade-id={row.tradeId}
                    data-open-trade-id={link.tradeId}
                  >
                    取消关联
                  </Button>
                )}
              </Space>
            ))}
          </Space>
        ),
    },
  ]
  return (
    <div data-testid="roll-chain-detail" data-chain-id={chain.chainId}>
      <Table<RollChainRow>
        rowKey="tradeId"
        size="small"
        columns={columns}
        dataSource={chain.rows}
        pagination={false}
        onRow={(row) =>
          ({
            'data-testid': 'roll-row',
            'data-trade-id': row.tradeId,
            'data-type': row.type,
          }) as HTMLAttributes<HTMLElement>
        }
        scroll={{ x: 'max-content' }}
      />
    </div>
  )
}
