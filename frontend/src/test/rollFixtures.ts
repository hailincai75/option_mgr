import type {
  RollChain,
  RollChainRow,
  RollLink,
  RollOpenContract,
  RollTradeSummary,
} from '../api/types'

/** FEAT-024 scene R, as in the examples of docs/api/FEAT-024.md (fictional tickers / accounts). */

type Trade = Pick<
  RollTradeSummary,
  'tradeId' | 'action' | 'tradedAtLocal' | 'contractLabel' | 'contracts' | 'cashChange'
>

/** The contract fields follow from the label `ZEXA 2026-11-20 50 C`. */
export function rollTrade(trade: Trade): RollTradeSummary {
  const [symbol = '', expirationDate = '', strike = '', type] = trade.contractLabel.split(' ')
  return {
    ...trade,
    tradedAt: `${trade.tradedAtLocal}Z`,
    symbol,
    expirationDate,
    strike,
    optionType: type === 'P' ? 'PUT' : 'CALL',
  }
}

function rollLink(trade: RollTradeSummary, source: RollLink['source']): RollLink {
  const { tradeId, action, contractLabel, contracts, tradedAt, tradedAtLocal } = trade
  return { tradeId, action, contractLabel, contracts, tradedAt, tradedAtLocal, source }
}

function row(
  trade: RollTradeSummary,
  extra: Partial<RollChainRow> & Pick<RollChainRow, 'type' | 'typeLabel'>,
): RollChainRow {
  return {
    ...trade,
    adjustedContractLabel: null,
    splitRatio: null,
    realizedPnl: null,
    rollNumber: null,
    rollNetAmount: null,
    links: [],
    ...extra,
  }
}

function trade(
  tradeId: number,
  action: RollTradeSummary['action'],
  tradedAtLocal: string,
  contractLabel: string,
  cashChange: string,
  contracts = 1,
): RollTradeSummary {
  return rollTrade({ tradeId, action, tradedAtLocal, contractLabel, cashChange, contracts })
}

const Z1 = trade(1, 'STO', '2026-10-20T10:00:00', 'ZEXA 2026-11-20 50 C', '85.35')
const Z2 = trade(3, 'BTC', '2026-11-18T10:00:00', 'ZEXA 2026-11-20 50 C', '-120.65')
const Z3 = trade(4, 'STO', '2026-11-18T10:05:00', 'ZEXA 2026-12-18 52 C', '150.35')
const Z4 = trade(5, 'STO', '2026-12-16T10:00:00', 'ZEXA 2027-01-15 52 C', '190.35')
const Z5 = trade(6, 'BTC', '2026-12-16T10:08:00', 'ZEXA 2026-12-18 52 C', '-60.65')
export const B1 = trade(7, 'STO', '2026-11-02T10:05:00', 'QRTV 2026-11-20 45 P', '60.35')
export const B2 = trade(8, 'BTC', '2026-11-16T10:00:00', 'QRTV 2026-11-20 45 P', '-90.65')
export const B3 = trade(9, 'STO', '2026-11-24T10:00:00', 'QRTV 2026-12-18 44 P', '110.35')
export const C2 = trade(13, 'BTC', '2026-11-17T10:00:00', 'IXQZ 2026-11-20 30 C', '-240.00', 3)
export const C3 = trade(14, 'STO', '2026-11-25T10:00:00', 'IXQZ 2026-12-18 31 C', '76.00')
export const C3B = trade(15, 'STO', '2026-11-25T10:01:00', 'IXQZ 2026-12-18 31 C', '74.00')

export function openContract(
  contractLabel: string,
  partial: Partial<RollOpenContract> = {},
): RollOpenContract {
  const [symbol = '', expirationDate = '', strike = '', type] = contractLabel.split(' ')
  return {
    symbol,
    expirationDate,
    strike,
    optionType: type === 'P' ? 'PUT' : 'CALL',
    contractLabel,
    adjustmentLabel: null,
    direction: 'SHORT',
    contracts: 1,
    unrealizedPnl: null,
    unrealizedStatus: 'OK',
    unrealizedLabel: null,
    ...partial,
  }
}

/** Acceptance 1. */
export const ZEXA_CHAIN: RollChain = {
  chainId: 'R1',
  accountId: 1,
  accountName: '甲',
  symbol: 'ZEXA',
  optionType: 'CALL',
  direction: 'SHORT',
  status: 'IN_PROGRESS',
  endReason: null,
  statusLabel: '进行中',
  rollCount: 2,
  cumulativeNet: '244.75',
  realizedPnl: '54.40',
  currentPnl: '124.75',
  currentPnlStatus: 'OK',
  currentPnlLabel: null,
  finalPnl: null,
  openContracts: [openContract('ZEXA 2027-01-15 52 C', { unrealizedPnl: '70.35' })],
  startedAt: '2026-10-20T14:00:00Z',
  startDate: '2026-10-20',
  endedAt: null,
  endDate: null,
  rows: [
    row(Z1, { type: 'OPEN', typeLabel: '开仓' }),
    row(Z2, {
      type: 'CLOSE',
      typeLabel: '平仓',
      realizedPnl: '-35.30',
      rollNumber: 1,
      rollNetAmount: '29.70',
      links: [rollLink(Z3, 'AUTO')],
    }),
    row(Z3, {
      type: 'OPEN',
      typeLabel: '开仓',
      rollNumber: 1,
      rollNetAmount: '29.70',
      links: [rollLink(Z2, 'AUTO')],
    }),
    row(Z4, {
      type: 'OPEN',
      typeLabel: '开仓',
      rollNumber: 2,
      rollNetAmount: '129.70',
      links: [rollLink(Z5, 'AUTO')],
    }),
    row(Z5, {
      type: 'CLOSE',
      typeLabel: '平仓',
      realizedPnl: '89.70',
      rollNumber: 2,
      rollNetAmount: '129.70',
      links: [rollLink(Z4, 'AUTO')],
    }),
  ],
}

/** Acceptance 2, after linking B2 → B3. */
export const QRTV_CHAIN: RollChain = {
  ...ZEXA_CHAIN,
  chainId: 'R7',
  symbol: 'QRTV',
  optionType: 'PUT',
  status: 'ENDED',
  endReason: 'ASSIGNED',
  statusLabel: '已结束 · 被指派',
  rollCount: 1,
  cumulativeNet: '80.05',
  realizedPnl: '80.05',
  currentPnl: null,
  currentPnlStatus: null,
  finalPnl: '80.05',
  openContracts: [],
  startedAt: '2026-11-02T15:05:00Z',
  startDate: '2026-11-02',
  endedAt: '2026-12-18T21:00:00Z',
  endDate: '2026-12-18',
  rows: [
    row(B1, { type: 'OPEN', typeLabel: '开仓' }),
    row(B2, {
      type: 'CLOSE',
      typeLabel: '平仓',
      realizedPnl: '-30.30',
      rollNumber: 1,
      rollNetAmount: '19.70',
      links: [rollLink(B3, 'MANUAL')],
    }),
    row(B3, {
      type: 'OPEN',
      typeLabel: '开仓',
      rollNumber: 1,
      rollNetAmount: '19.70',
      links: [rollLink(B2, 'MANUAL')],
    }),
    row(trade(10, 'ASG', '2026-12-18T16:00:00', 'QRTV 2026-12-18 44 P', '0.00'), {
      type: 'ASSIGNED',
      typeLabel: '被指派',
      realizedPnl: '110.35',
    }),
  ],
}

/** Acceptance 4: account 乙, through a reverse split; no quote. */
export const QFZ_CHAIN: RollChain = {
  ...ZEXA_CHAIN,
  chainId: 'R19',
  accountId: 2,
  accountName: '乙',
  symbol: 'QFZ',
  rollCount: 1,
  cumulativeNet: '55.05',
  realizedPnl: '9.70',
  currentPnl: null,
  currentPnlStatus: 'NO_QUOTE',
  currentPnlLabel: '无报价',
  openContracts: [
    openContract('QFZ1 2027-01-15 5 C', {
      unrealizedStatus: 'NO_QUOTE',
      unrealizedLabel: '无报价',
    }),
  ],
  startDate: '2026-11-04',
  rows: [
    row(trade(22, 'SPLIT_REMOVE', '2026-12-07T09:30:00', 'QFZ 2027-01-15 5 C', '0.00'), {
      type: 'SPLIT_ADJUSTMENT',
      typeLabel: '拆股调整',
      realizedPnl: '0.00',
      adjustedContractLabel: 'QFZ1 2027-01-15 5 C',
      splitRatio: '合股 8 : 1',
    }),
  ],
}
