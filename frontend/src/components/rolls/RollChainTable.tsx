import { Button, Space, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { HTMLAttributes, ReactNode } from 'react'
import { useIsAllAccounts } from '../../account/AccountContext'
import type { RollChain } from '../../api/types'
import { EMPTY_VALUE } from '../../utils/format'
import { AccountNameCell } from '../account/AccountNameCell'
import { SignedMoney } from '../position/PositionCells'
import { RollChainDetail } from './RollChainDetail'
import { chainDatesText, openContractText } from './rollLabels'
import type { UnlinkTarget } from './UnlinkModal'

const NOWRAP = { whiteSpace: 'nowrap' } as const
const SMALL = { fontSize: 12 } as const

/** 当前盈亏 while in progress (`—` + the backend's reason when unknown), 最终盈亏 when ended. */
function PnlCell({ chain }: { chain: RollChain }) {
  const ended = chain.status === 'ENDED'
  const value = ended ? chain.finalPnl : chain.currentPnl
  return (
    <div style={{ lineHeight: 1.3 }}>
      <Space size={4} style={NOWRAP}>
        <Typography.Text type="secondary" style={SMALL} data-testid="roll-chain-pnl-kind">
          {ended ? '最终' : '当前'}
        </Typography.Text>
        {value === null ? (
          <span data-testid="roll-chain-pnl">{EMPTY_VALUE}</span>
        ) : (
          <SignedMoney value={value} testId="roll-chain-pnl" />
        )}
      </Space>
      {value === null && chain.currentPnlLabel !== null && (
        <div>
          <Typography.Text type="secondary" style={SMALL} data-testid="roll-chain-pnl-reason">
            {chain.currentPnlLabel}
          </Typography.Text>
        </div>
      )}
    </div>
  )
}

function OpenContractsCell({ chain }: { chain: RollChain }) {
  if (chain.openContracts.length === 0) return EMPTY_VALUE
  // With several open contracts, name the ones that keep 当前盈亏 from being computed.
  const showReason = chain.openContracts.length > 1
  return chain.openContracts.map((contract) => (
    <div key={contract.contractLabel}>
      <span
        data-testid="roll-chain-open-contract"
        title={contract.adjustmentLabel ?? undefined}
        style={NOWRAP}
      >
        {openContractText(contract)}
      </span>
      {showReason && contract.unrealizedLabel !== null && (
        <div style={{ lineHeight: 1.3 }}>
          <Typography.Text type="secondary" style={SMALL}>
            {contract.unrealizedLabel}
          </Typography.Text>
        </div>
      )}
    </div>
  ))
}

const accountColumn: ColumnsType<RollChain>[number] = {
  title: '账户',
  key: 'account',
  render: (_value: unknown, chain: RollChain) => (
    // Long names are cut so the row still fits at 1280 px (full name on hover).
    <div
      title={chain.accountName}
      style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}
    >
      <AccountNameCell row={chain} testId="roll-chain-account" />
    </div>
  ),
}

const columns: ColumnsType<RollChain> = [
  {
    title: '标的',
    key: 'symbol',
    render: (_value: unknown, chain) => (
      <span style={NOWRAP}>
        <span data-testid="roll-chain-symbol">{chain.symbol}</span>{' '}
        <Typography.Text type="secondary" style={SMALL}>
          {chain.optionType === 'CALL' ? 'Call' : 'Put'}
        </Typography.Text>
      </span>
    ),
  },
  {
    title: '状态',
    key: 'status',
    render: (_value: unknown, chain) => (
      <Tag
        color={chain.status === 'IN_PROGRESS' ? 'processing' : 'default'}
        data-testid="roll-chain-status"
      >
        {chain.statusLabel}
      </Tag>
    ),
  },
  {
    title: '展期次数',
    key: 'rollCount',
    render: (_value: unknown, chain) => (
      <span data-testid="roll-chain-roll-count" style={NOWRAP}>
        {`展期 ${String(chain.rollCount)} 次`}
      </span>
    ),
  },
  {
    title: '累计净收',
    key: 'cumulativeNet',
    align: 'right',
    render: (_value: unknown, chain) => (
      <SignedMoney value={chain.cumulativeNet} testId="roll-chain-cumulative-net" />
    ),
  },
  {
    title: '当前 / 最终盈亏',
    key: 'pnl',
    align: 'right',
    render: (_value: unknown, chain) => <PnlCell chain={chain} />,
  },
  {
    title: '已实现',
    key: 'realizedPnl',
    align: 'right',
    render: (_value: unknown, chain) => (
      <SignedMoney value={chain.realizedPnl} testId="roll-chain-realized" />
    ),
  },
  {
    title: '当前合约',
    key: 'openContracts',
    render: (_value: unknown, chain) => <OpenContractsCell chain={chain} />,
  },
  {
    title: '起止日期',
    key: 'dates',
    render: (_value: unknown, chain) => (
      <span data-testid="roll-chain-dates" style={NOWRAP}>
        {chainDatesText(chain)}
      </span>
    ),
  },
]

/** FEAT-024: one row per chain in the backend's order; expands to its records. */
export function RollChainTable({
  chains,
  loading,
  empty,
  onUnlink,
}: {
  chains: RollChain[]
  loading: boolean
  empty: ReactNode
  onUnlink: (target: UnlinkTarget) => void
}) {
  const allAccounts = useIsAllAccounts()
  return (
    <Table<RollChain>
      rowKey="chainId"
      size="small"
      columns={allAccounts ? [accountColumn, ...columns] : columns}
      dataSource={chains}
      loading={loading}
      pagination={false}
      onRow={(chain) =>
        ({
          'data-testid': 'roll-chain-row',
          'data-chain-id': chain.chainId,
          'data-symbol': chain.symbol,
          'data-status': chain.status,
          'data-account-id': chain.accountId,
        }) as HTMLAttributes<HTMLElement>
      }
      expandable={{
        expandedRowRender: (chain) => (
          <RollChainDetail chain={chain} onUnlink={allAccounts ? undefined : onUnlink} />
        ),
        expandIcon: ({ expanded, onExpand, record }) => (
          <Button
            type="text"
            size="small"
            aria-expanded={expanded}
            aria-label={expanded ? '收起明细' : '展开明细'}
            onClick={(event) => {
              onExpand(record, event)
            }}
            data-testid="roll-chain-expand"
          >
            {expanded ? '−' : '+'}
          </Button>
        ),
      }}
      locale={{ emptyText: empty }}
      scroll={{ x: 'max-content' }}
    />
  )
}
