import http from 'node:http'
import { nyInstant, setBackendNow } from '../support/clock'
import { N1, N2, N3, N4, N6, N7, N8, scenarioD, W1 } from '../support/expirationAlerts'
import { expect, test } from '../support/fixtures'
import { api, JIA, YI } from '../support/income'
import {
  closeServer, col, fails, type Json, listen, type McpHandle, ok, one, pick, pickOrNull, rest, rows, startMcp, withProxy,
} from '../support/mcp'
import { seedJia as seedW } from '../support/rangePnl'
import { link, seedJia as seedRJia, seedYi as seedRYi, T } from '../support/rollChains'

/**
 * FEAT-071 MCP 查看到期提醒、展期链、账户表现 (docs/requirements/FEAT-071-mcp-alerts-rolls-performance.md; contract
 * docs/api/FEAT-071.md). Each test starts the real MCP server (mcp/dist, or E2E_MCP_ENTRY) against this worker's backend.
 * Scenarios: D = support/expirationAlerts.ts, R = support/rollChains.ts, W = support/rangePnl.ts.
 *
 * AC8 needs simulated HTTP: the 500 of one account and "backend not running" are done here with a local proxy; the
 * 15-second timeout and a missing / wrong field in a backend answer are left to the unit tests in mcp/test. AC10 is manual.
 * Parameters of the 19 older tools: feat-053, 055–058, 060, 070.
 */

const ALERTS = 'get_expiration_alerts'
const ROLLS = 'list_roll_chains'
const PERF = 'get_account_performance'
const TOOLS = [ALERTS, ROLLS, PERF]

const ALERT_FIELDS = [
  'contractLabel', 'symbol', 'expirationDate', 'strike', 'optionType', 'direction', 'contracts', 'dte', 'remainingTradingDays',
  'phase', 'statusLabel', 'moneyness', 'moneynessLabel', 'coveredShares', 'uncoveredContracts', 'uncoveredShares',
  'uncoveredShortfallAtLocal', 'uncoveredShortfallHeldShares', 'adjusted', 'adjustmentLabel',
]

/** What the contract makes of GET /api/expiration-alerts, without the account. */
async function alertsOf(account: number): Promise<Json> {
  const r = await rest('/api/expiration-alerts', account)
  const row = (x: Json): Json => ({
    ...pick(x, ALERT_FIELDS),
    quote: pickOrNull(x.quote, ['symbol', 'price', 'quoteTimeLocal', 'stale', 'label']),
    settlement: pickOrNull(x.settlement, ['type', 'cashToPay', 'shares', 'label', 'note']),
    reasons: col(x.reasons, 'label'),
    tags: col(x.tags, 'label'),
  })
  return {
    ...pick(r, ['asOfLocal', 'attentionCount', 'upcomingCount']),
    attention: rows(r.attention).map(row), upcoming: rows(r.upcoming).map(row), unjudgedLabel: (r.unjudged as Json).label,
  }
}

const TRADE_FIELDS = ['tradeId', 'action', 'tradedAtLocal', 'contractLabel', 'contracts', 'cashChange']
const CHAIN_FIELDS = [
  'chainId', 'symbol', 'optionType', 'direction', 'status', 'statusLabel', 'rollCount', 'cumulativeNet', 'realizedPnl', 'currentPnl',
  'currentPnlLabel', 'finalPnl', 'startDate', 'endDate',
]
const OPEN_FIELDS = ['contractLabel', 'contracts', 'direction', 'adjustmentLabel', 'unrealizedPnl', 'unrealizedLabel']
const ROW_FIELDS = [
  'tradeId', 'tradedAtLocal', 'typeLabel', 'action', 'contractLabel', 'adjustedContractLabel', 'splitRatio', 'contracts', 'cashChange',
  'realizedPnl', 'rollNumber', 'rollNetAmount',
]

/** All chains of the account in the backend's order. */
async function chainsOf(account: number, includeRows = false): Promise<Json[]> {
  return rows((await rest('/api/option-rolls/chains', account)).chains).map((c) => ({
    ...pick(c, CHAIN_FIELDS),
    openContracts: rows(c.openContracts).map((o) => pick(o, OPEN_FIELDS)),
    ...(includeRows ? { rows: rows(c.rows).map((r) => pick(r, ROW_FIELDS)) } : {}),
  }))
}

async function suggestionsOf(account: number): Promise<Json[]> {
  return rows((await rest('/api/option-rolls/suggestions', account)).items).map((i) => ({
    close: pick(i.close as Json, TRADE_FIELDS), candidates: rows(i.candidates).map((c) => pick(c, TRADE_FIELDS)),
  }))
}

// ------------------------------------------------------------------------------------------------ expected values

const ZEXA_CHAIN = {
  chainId: 'R1', symbol: 'ZEXA', optionType: 'CALL', direction: 'SHORT', status: 'IN_PROGRESS', statusLabel: '进行中', rollCount: 2,
  cumulativeNet: '244.75', realizedPnl: '54.40', currentPnl: '124.75', currentPnlLabel: null, finalPnl: null,
  openContracts: [{
    contractLabel: 'ZEXA 2027-01-15 52 C', contracts: 1, direction: 'SHORT', adjustmentLabel: null, unrealizedPnl: '70.35', unrealizedLabel: null,
  }],
  startDate: '2026-10-20', endDate: null,
}

const part = (realizedPnl: string, unrealizedPnlChange: string, pnl: string): Json => ({ realizedPnl, unrealizedPnlChange, pnl })
const breakdown = (stock: Json, option: Json, total: Json): Json => ({
  stock, option, total, dividends: null, interest: null, accountFees: null, pendingFraction: null, unclassified: null,
})
const point = (date: string, totalValue: string, netInvested: string, cumulativePnl: string): Json => ({
  date, status: 'OK', totalValue, netInvested, cumulativePnl,
})

const W_JIA = {
  accountId: 1, accountName: JIA, startDate: '2026-12-14', endDate: '2026-12-18',
  latest: point('2026-12-18', '28088.05', '28000.00', '88.05'),
  rangePnl: '39.35', rangePnlFromDate: '2026-12-14', rangePnlToDate: '2026-12-18',
  breakdown: breakdown(part('0.00', '-150.00', '-150.00'), part('188.05', '1.30', '189.35'), part('188.05', '-148.70', '39.35')),
  valuedCount: 4, estimatedCount: 0, gapCount: 1,
}
const W_YI = {
  accountId: 2, accountName: YI, startDate: '2026-12-15', endDate: '2026-12-18',
  latest: point('2026-12-18', '1370.00', '1380.00', '-10.00'),
  rangePnl: '-25.00', rangePnlFromDate: '2026-12-15', rangePnlToDate: '2026-12-18',
  breakdown: breakdown(part('0.00', '-25.00', '-25.00'), part('0.00', '0.00', '0.00'), part('0.00', '-25.00', '-25.00')),
  valuedCount: 3, estimatedCount: 0, gapCount: 1,
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-071 MCP 到期提醒、展期链、账户表现', () => {
  let mcp: McpHandle

  test.beforeEach(async () => {
    mcp = await startMcp()
  })

  test.afterEach(async () => {
    await mcp?.close()
  })

  test('AC1: 场景 D：甲需关注 4 个、7 天内 2 个，乙今天到期 1 个；每行的字段与后端一致；没有跨账户个数', async () => {
    await scenarioD()
    const r = await ok(mcp.client, ALERTS)
    expect(Object.keys(r)).toEqual(['accounts'])
    expect(r.accounts).toEqual([
      { accountId: 1, accountName: '甲', ...(await alertsOf(1)) },
      { accountId: 2, accountName: '乙', ...(await alertsOf(2)) },
    ])
    const [jia, yi] = r.accounts as [Json, Json]
    expect(jia).toMatchObject({ asOfLocal: '2026-12-28T11:05:00', attentionCount: 4, upcomingCount: 2, unjudgedLabel: null })
    expect(col(jia.attention, 'contractLabel')).toEqual([N6, N2, N1, N8])
    expect(col(jia.upcoming, 'contractLabel')).toEqual([N4, N3])
    expect(col(jia.attention, 'reasons')).toEqual([['已过期未处理'], ['接近行权价'], ['价内'], ['价内']])
    const [n6, n2, n1] = rows(jia.attention) as [Json, Json, Json]
    expect(n6).toMatchObject({ dte: -4, phase: 'EXPIRED', statusLabel: '已过期 4 天，待处理', moneyness: null, quote: null, settlement: null })
    expect(n2).toMatchObject({ moneynessLabel: '价外 0.50（1.03%）', coveredShares: 100, tags: ['接近行权价'] })
    expect(n1).toEqual({
      contractLabel: N1, symbol: 'ZEXA', expirationDate: '2026-12-31', strike: '50', optionType: 'PUT', direction: 'SHORT', contracts: 1,
      dte: 3, remainingTradingDays: 3, phase: 'UPCOMING', statusLabel: '3 天后到期（3 个交易日）', moneyness: 'ITM', moneynessLabel: '价内 2.00（4.00%）',
      quote: { symbol: 'ZEXA', price: '48.00', quoteTimeLocal: '2026-12-28T10:45:00', stale: false, label: 'ZEXA 48.00（12-28 10:45）' },
      settlement: { type: 'ASSIGNMENT', cashToPay: '5000.00', shares: 100, label: '若被指派：付 5,000.00，买入 100 股', note: null },
      coveredShares: null, uncoveredContracts: null, uncoveredShares: null, uncoveredShortfallAtLocal: null, uncoveredShortfallHeldShares: null,
      reasons: ['价内'], tags: [], adjusted: false, adjustmentLabel: null,
    })
    expect(yi).toMatchObject({ attentionCount: 1, upcomingCount: 0, upcoming: [], unjudgedLabel: null })
    expect(rows(yi.attention)).toHaveLength(1)
    expect(rows(yi.attention)[0]).toMatchObject({ contractLabel: N7, statusLabel: '今天到期', reasons: ['今天到期'] })
  })

  test('AC1 边界：14:00 报价过期 → stale、标签和原因，本工具不刷新报价；没有记录的账户 0 个', async () => {
    await scenarioD()
    const empty = Number((await api('POST', '/api/accounts', { name: '空账户', brokerNote: null })).id)
    await setBackendNow(nyInstant('2026-12-28T14:00'))
    const { accounts } = await ok(mcp.client, ALERTS)
    expect(accounts[0]).toEqual({ accountId: 1, accountName: '甲', ...(await alertsOf(1)) })
    const n1 = rows(accounts[0]!.attention).find((r) => r.contractLabel === N1)!
    expect(n1).toMatchObject({ quote: { stale: true, quoteTimeLocal: '2026-12-28T10:45:00' }, tags: ['报价已过期'], reasons: ['价内', '报价已过期'] })
    expect(accounts[0]!.unjudgedLabel).toBe('另有 1 个较远到期的空头未判断价内 / 价外：报价已过期 1 个')
    expect(accounts[2]).toEqual({
      accountId: empty, accountName: '空账户', asOfLocal: '2026-12-28T14:00:00', attentionCount: 0, upcomingCount: 0, attention: [],
      upcoming: [], unjudgedLabel: null,
    })
  })

  test('AC2: 没有报价的 WOLV：只有甲一项，需关注 5 个，带未判断的说明；不存在的账户 999 三个工具都是 404 ACCOUNT_NOT_FOUND', async () => {
    await scenarioD('STO 1 WOLV 2026-12-31 10P', 'STO 1 WOLV 2027-01-15 10P')
    const jia = await one(mcp.client, ALERTS, { accountId: 1 })
    expect(jia).toEqual({ accountId: 1, accountName: '甲', ...(await alertsOf(1)) })
    expect(jia).toMatchObject({ attentionCount: 5, unjudgedLabel: '另有 1 个较远到期的空头未判断价内 / 价外：没有报价 1 个' })
    expect(col(jia.attention, 'contractLabel')).toEqual([N6, W1, N2, N1, N8])
    expect(rows(jia.attention)[1]).toMatchObject({ moneyness: null, moneynessLabel: '没有标的报价，无法判断价内 / 价外', quote: null, reasons: ['没有标的报价'] })
    for (const tool of TOOLS) {
      expect((await fails(mcp.client, tool, { accountId: 999 })).data, tool).toMatchObject({ httpStatus: 404, code: 'ACCOUNT_NOT_FOUND' })
    }
  })

  test('AC3: 场景 R：甲 1 条 ZEXA 链、4 笔可能的展期；乙 1 条 QFZ 链（无报价），endedCount 1，没有提示', async () => {
    await seedRJia()
    await seedRYi()
    const r = await ok(mcp.client, ROLLS)
    expect(r).toEqual({
      page: 1, size: 20,
      accounts: [
        {
          accountId: 1, accountName: '甲', inProgressCount: 1, endedCount: 0, totalItems: 1, remaining: 0, chains: [ZEXA_CHAIN],
          suggestions: await suggestionsOf(1),
        },
        {
          accountId: 2, accountName: '乙', inProgressCount: 1, endedCount: 1, totalItems: 1, remaining: 0,
          chains: (await chainsOf(2)).slice(0, 1), suggestions: [],
        },
      ],
    })
    const [jia, yi] = r.accounts as [Json, Json]
    const suggestions = rows(jia.suggestions)
    expect(suggestions.map((s) => [(s.close as Json).tradeId, col(s.candidates, 'tradeId')])).toEqual([
      [T.B2, [T.B3]], [T.C2, [T.C3, T.C3b]], [T.C4, [T.C6]], [T.C5, [T.C6]],
    ])
    expect(suggestions[0]).toEqual({
      close: { tradeId: 8, action: 'BTC', tradedAtLocal: '2026-11-16T10:00:00', contractLabel: 'QRTV 2026-11-20 45 P', contracts: 1, cashChange: '-90.65' },
      candidates: [
        { tradeId: 9, action: 'STO', tradedAtLocal: '2026-11-24T10:00:00', contractLabel: 'QRTV 2026-12-18 44 P', contracts: 1, cashChange: '110.35' },
      ],
    })
    expect(rows(yi.chains)[0]).toMatchObject({
      symbol: 'QFZ', cumulativeNet: '55.05', realizedPnl: '9.70', currentPnl: null, currentPnlLabel: '无报价',
      openContracts: [{ contractLabel: 'QFZ1 2027-01-15 5 C', unrealizedPnl: null, unrealizedLabel: '无报价' }],
    })
  })

  test('AC4: B2 → B3 后：ENDED 只有 QRTV；symbol "zexa" + includeRows 5 行、净额 29.70 / 129.70；ALL + size 1 翻页；提示不受参数影响', async () => {
    await seedRJia()
    await link(T.B2, T.B3)
    const jia = (args: Json): Promise<Json> => one(mcp.client, ROLLS, { accountId: 1, ...args })
    const suggestions = await suggestionsOf(1)
    expect(suggestions).toHaveLength(3)

    const ended = await jia({ status: 'ENDED' })
    expect(ended).toMatchObject({ inProgressCount: 1, endedCount: 1, totalItems: 1, remaining: 0, suggestions })
    expect(rows(ended.chains)).toHaveLength(1)
    expect(rows(ended.chains)[0]).toMatchObject({
      symbol: 'QRTV', statusLabel: '已结束 · 被指派', finalPnl: '80.05', currentPnl: null, currentPnlLabel: null, openContracts: [],
      startDate: '2026-11-02', endDate: '2026-12-18',
    })
    expect(rows(ended.chains)[0]).not.toHaveProperty('rows')

    const zexa = await jia({ symbol: 'zexa', includeRows: true })
    expect(zexa).toMatchObject({ inProgressCount: 1, endedCount: 0, totalItems: 1, suggestions })
    const { rows: detail, ...chain } = rows(zexa.chains)[0]!
    expect(chain).toEqual(ZEXA_CHAIN)
    expect(rows(detail).map((d) => [d.tradeId, d.tradedAtLocal, d.typeLabel, d.contractLabel, d.cashChange, d.realizedPnl, d.rollNumber, d.rollNetAmount])).toEqual([
      [T.Z1, '2026-10-20T10:00:00', '开仓', 'ZEXA 2026-11-20 50 C', '85.35', null, null, null],
      [T.Z2, '2026-11-18T10:00:00', '平仓', 'ZEXA 2026-11-20 50 C', '-120.65', '-35.30', 1, '29.70'],
      [T.Z3, '2026-11-18T10:05:00', '开仓', 'ZEXA 2026-12-18 52 C', '150.35', null, 1, '29.70'],
      [T.Z4, '2026-12-16T10:00:00', '开仓', 'ZEXA 2027-01-15 52 C', '190.35', null, 2, '129.70'],
      [T.Z5, '2026-12-16T10:08:00', '平仓', 'ZEXA 2026-12-18 52 C', '-60.65', '89.70', 2, '129.70'],
    ])
    expect(zexa.chains).toEqual((await chainsOf(1, true)).slice(0, 1))

    const page1 = await jia({ status: 'ALL', size: 1 })
    expect(page1).toMatchObject({ totalItems: 2, remaining: 1, message: '还有 1 条没有列出，用 page: 2 继续查看', suggestions })
    expect(col(page1.chains, 'symbol')).toEqual(['ZEXA'])
    const page2 = await jia({ status: 'ALL', size: 1, page: 2 })
    expect(col(page2.chains, 'symbol')).toEqual(['QRTV'])
    const page3 = await jia({ status: 'ALL', size: 1, page: 3 })
    expect(page3).toMatchObject({ chains: [], inProgressCount: 1, endedCount: 1, suggestions })
    for (const p of [page2, page3]) {
      expect(p).toMatchObject({ totalItems: 2, remaining: 0 })
      expect(p).not.toHaveProperty('message')
    }

    // the ended chain of the symbol is still counted; spaces are trimmed, a blank symbol is no filter
    expect(await jia({ symbol: ' qrtv ' })).toMatchObject({ inProgressCount: 0, endedCount: 1, totalItems: 0, chains: [], suggestions })
    expect(await jia({ symbol: '  ' })).toEqual(await jia({}))
  })

  test('AC4 边界：拆股后填 QFZ 查得到、QFZ1 查不到；拆股调整行；已过期未处理的链当前盈亏算不出；没有记录的账户', async () => {
    await seedRJia()
    await seedRYi()
    const empty = Number((await api('POST', '/api/accounts', { name: '空账户', brokerNote: null })).id)
    const qfz = await ok(mcp.client, ROLLS, { symbol: 'QFZ', includeRows: true })
    expect(qfz.accounts[0]).toMatchObject({ inProgressCount: 0, endedCount: 0, totalItems: 0, chains: [], suggestions: await suggestionsOf(1) })
    expect(qfz.accounts[1]!.chains).toEqual((await chainsOf(2, true)).slice(0, 1))
    expect(rows(rows(qfz.accounts[1]!.chains)[0]!.rows).at(-1)).toMatchObject({
      typeLabel: '拆股调整', contractLabel: 'QFZ 2027-01-15 5 C', adjustedContractLabel: 'QFZ1 2027-01-15 5 C', splitRatio: '合股 8 : 1', cashChange: '0.00',
    })
    expect(qfz.accounts[2]).toEqual({
      accountId: empty, accountName: '空账户', inProgressCount: 0, endedCount: 0, totalItems: 0, remaining: 0, chains: [], suggestions: [],
    })
    expect(await one(mcp.client, ROLLS, { accountId: 2, symbol: 'QFZ1' })).toMatchObject({ inProgressCount: 0, endedCount: 0, chains: [] })

    await setBackendNow(nyInstant('2027-01-19T10:00'))
    const expired = await one(mcp.client, ROLLS, { accountId: 1 })
    expect(rows(expired.chains)[0]).toMatchObject({ status: 'IN_PROGRESS', cumulativeNet: '244.75', currentPnl: null, currentPnlLabel: '已到期，待处理' })
  })

  test('AC5: 场景 W：测试甲 28088.05 / 28000.00 / 88.05、区间 39.35；测试乙 1370.00 / 1380.00 / -10.00、区间 -25.00；没有每日数据和合计', async () => {
    await seedW({ withYi: true })
    expect(await ok(mcp.client, PERF)).toEqual({ range: 'ALL', accounts: [W_JIA, W_YI] })
    expect(await ok(mcp.client, PERF, { accountId: 2, range: 'THIS_YEAR' })).toMatchObject({
      range: 'THIS_YEAR', accounts: [{ accountId: 2, startDate: '2026-01-01', rangePnl: '-25.00' }],
    })
  })

  test('AC6: CUSTOM 12-14 ~ 12-15 的拆分；只填一端；日期错误返回后端的 400 和中文原因', async () => {
    await seedW({ withYi: true })
    expect(await ok(mcp.client, PERF, { range: 'CUSTOM', startDate: '2026-12-14', endDate: '2026-12-15' })).toEqual({
      range: 'CUSTOM',
      accounts: [
        {
          accountId: 1, accountName: JIA, startDate: '2026-12-14', endDate: '2026-12-15',
          latest: point('2026-12-15', '27928.05', '28000.00', '-71.95'),
          rangePnl: '-120.65', rangePnlFromDate: '2026-12-14', rangePnlToDate: '2026-12-15',
          breakdown: breakdown(part('0.00', '-150.00', '-150.00'), part('68.70', '-39.35', '29.35'), part('68.70', '-189.35', '-120.65')),
          valuedCount: 2, estimatedCount: 0, gapCount: 0,
        },
        {
          accountId: 2, accountName: YI, startDate: '2026-12-14', endDate: '2026-12-15',
          latest: point('2026-12-15', '1395.00', '1380.00', '15.00'),
          rangePnl: null, rangePnlFromDate: null, rangePnlToDate: null, breakdown: null, valuedCount: 1, estimatedCount: 0, gapCount: 0,
        },
      ],
    })
    expect(await one(mcp.client, PERF, { accountId: 1, range: 'CUSTOM', startDate: '2026-12-16' })).toMatchObject({
      rangePnl: '10.00', rangePnlFromDate: '2026-12-16', rangePnlToDate: '2026-12-18',
    })

    const day = '2026-12-15'
    const errors: [Json, string, string, string][] = [
      [{ range: 'CUSTOM' }, 'VALIDATION_ERROR', 'startDate', '自定义范围至少要填开始日期或结束日期'],
      [{ range: 'THIS_YEAR', startDate: day }, 'VALIDATION_ERROR', 'range', '只有自定义范围可以指定开始 / 结束日期'],
      [{ endDate: day }, 'VALIDATION_ERROR', 'range', '只有自定义范围可以指定开始 / 结束日期'], // range defaults to ALL
      [{ range: 'CUSTOM', startDate: '2026-12-16', endDate: day }, 'VALIDATION_ERROR', 'endDate', '开始日期不能晚于结束日期'],
      [{ range: 'CUSTOM', startDate: '12/15/2026' }, 'BAD_REQUEST', 'startDate', '日期格式不正确（YYYY-MM-DD）'],
    ]
    for (const [args, code, field, message] of errors) {
      expect((await fails(mcp.client, PERF, args)).data, JSON.stringify(args)).toMatchObject({ httpStatus: 400, code, details: [{ field, message }] })
    }
  })

  test('AC7: 每日数据 size 2：12-18、12-17（缺口），remaining 3，汇总不变；page 3 只有 12-14；页码超过最后一页', async () => {
    await seedW({ withYi: true })
    const daily = async (page?: number): Promise<Json> => {
      const r = await ok(mcp.client, PERF, { accountId: 1, includeDaily: true, size: 2, ...(page === undefined ? {} : { page }) })
      expect(r).toMatchObject({ range: 'ALL', page: page ?? 1, size: 2 })
      expect(r.accounts).toHaveLength(1)
      return r.accounts[0]!
    }
    expect(await daily()).toEqual({
      ...W_JIA, totalItems: 5, remaining: 3, message: '还有 3 条没有列出，用 page: 2 继续查看',
      days: [
        { ...W_JIA.latest, reasons: [] },
        { date: '2026-12-17', status: 'GAP', totalValue: null, netInvested: '28000.00', cumulativePnl: null, reasons: ['当天没有收盘记录'] },
      ],
    })
    const page2 = await daily(2)
    expect(col(page2.days, 'date')).toEqual(['2026-12-16', '2026-12-15'])
    expect(page2).toMatchObject({ remaining: 1, message: '还有 1 条没有列出，用 page: 3 继续查看' })
    const last = { ...W_JIA, totalItems: 5, remaining: 0 } // no message
    expect(await daily(3)).toEqual({ ...last, days: [{ ...point('2026-12-14', '30048.70', '30000.00', '48.70'), reasons: [] }] })
    expect(await daily(4)).toEqual({ ...last, days: [] })

    // counted per account
    const both = await ok(mcp.client, PERF, { includeDaily: true, size: 4 })
    expect(both.accounts.map((a) => [a.totalItems, a.remaining, rows(a.days).length, 'message' in a])).toEqual([[5, 1, 4, true], [4, 0, 4, false]])
  })

  test('AC7 边界：估算的日子带原因；没有任何记录的账户金额为 null，不是错误', async () => {
    await seedW({ mark16: null }) // 测试乙 stays empty
    const { accounts } = await ok(mcp.client, PERF, { includeDaily: true })
    expect(accounts[0]).toMatchObject({ valuedCount: 4, estimatedCount: 1, gapCount: 1 })
    expect(rows(accounts[0]!.days).find((d) => d.date === '2026-12-16')).toEqual({
      ...point('2026-12-16', '28128.05', '28000.00', '128.05'), status: 'ESTIMATED', reasons: ['QRTV 2026-12-18 40P，用 2026-12-15 报价'],
    })
    expect(accounts[1]).toEqual({
      accountId: 2, accountName: YI, startDate: null, endDate: '2026-12-18', latest: null, rangePnl: null, rangePnlFromDate: null,
      rangePnlToDate: null, breakdown: null, valuedCount: 0, estimatedCount: 0, gapCount: 0, totalItems: 0, remaining: 0, days: [],
    })
  })

  test('AC8 (simulated HTTP): 甲正常、乙 500 → 整个工具失败，不含甲的数字，不重试', async () => {
    await seedRJia()
    await seedRYi()
    let failing = ''
    await withProxy(async (client, requests) => {
      for (const [tool, url] of [
        [ALERTS, '/api/expiration-alerts'],
        [ROLLS, '/api/option-rolls/chains'],
        [ROLLS, '/api/option-rolls/suggestions'],
        [PERF, '/api/account-value-history'],
      ] as const) {
        failing = url
        requests.length = 0
        const r = await fails(client, tool)
        expect(r.data, url).toMatchObject({ httpStatus: 500, code: 'INTERNAL_ERROR' })
        expect(r.text, url).not.toMatch(/244\.75|"(attention|chains|suggestions|latest)":/) // the path of the error may name them
        expect(requests.filter((x) => x.path === url && x.account === '2'), `${url}: not repeated`).toHaveLength(1)
        await ok(client, tool, { accountId: 1 }) // the other account alone still works
      }
    }, (r) => r.path === failing && r.account === '2')
  })

  test('AC8: 后端没有运行 → 三个工具都返回 Q286 的提示', async () => {
    const s = http.createServer()
    const url = await listen(s)
    await closeServer(s)
    const down = await startMcp(url)
    try {
      for (const tool of TOOLS) {
        for (const args of [{}, { accountId: 1 }]) {
          expect((await fails(down.client, tool, args)).text, tool).toContain(`Option Manager 后端没有运行（${url} 连不上），请先运行 start.cmd`)
        }
      }
    } finally {
      await down.close()
    }
  })

  test('AC8: 未知参数、非法的 page / size / status / range 直接被拒绝，不发请求', async () => {
    const page = 'page 请用从 1 开始的整数'
    const size = 'size 请用 1 到 100 的整数'
    const status = 'status 只能是 IN_PROGRESS、ENDED、ALL'
    const range = 'range 只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM'
    const daily = 'page、size 只用于每日数据，请同时传 includeDaily: true'
    const cases: [string, Json, string][] = [
      ...TOOLS.map((t): [string, Json, string] => [t, { foo: 1 }, '本工具没有这些参数：']),
      [ALERTS, { page: 1 }, '本工具没有这些参数：'], // not paged
      [ROLLS, { page: 0 }, page], [ROLLS, { page: 1.5 }, page], [ROLLS, { size: 0 }, size], [ROLLS, { size: 101 }, size],
      [ROLLS, { status: 'OPEN' }, status], [ROLLS, { status: 'ended' }, status],
      [PERF, { includeDaily: true, page: -1 }, page], [PERF, { includeDaily: true, size: 101 }, size],
      [PERF, { range: 'LAST_WEEK' }, range], [PERF, { page: 1 }, daily], [PERF, { size: 5, includeDaily: false }, daily],
    ]
    await withProxy(async (client, requests) => {
      for (const [tool, args, message] of cases) {
        expect.soft((await fails(client, tool, args)).text, `${tool} ${JSON.stringify(args)}`).toContain(message)
      }
      for (const tool of TOOLS) await fails(client, tool, { accountId: 'ALL' })
      expect(requests).toEqual([])
    })
  })

  test('AC9 只读：只有 GET，每个账户用自己的 id；调用前后交易、现金、关联、报价、审计都不变', async () => {
    await seedRJia()
    await seedRYi()
    const state = async (): Promise<Json[]> => {
      const all: Json[] = []
      for (const account of [1, 2]) {
        for (const url of [
          '/api/option-trades?page=1&size=100', '/api/stock-trades?page=1&size=100', '/api/cash/ledger?page=1&size=100',
          '/api/option-rolls/chains', '/api/option-rolls/suggestions', '/api/audit-log?page=1&size=100',
        ]) all.push(await rest(url, account))
      }
      return [...all, await rest('/api/test-support/market-data/stored')]
    }
    const before = await state()
    await withProxy(async (client, requests) => {
      await ok(client, ALERTS)
      await ok(client, ROLLS, { status: 'ALL', includeRows: true })
      await ok(client, PERF, { includeDaily: true })
      expect(new Set(requests.map((r) => r.method))).toEqual(new Set(['GET']))
      const perAccount = requests.filter((r) => !r.path.startsWith('/api/accounts')).map((r) => `${r.path} ${String(r.account)}`)
      expect(perAccount.sort()).toEqual(
        ['/api/expiration-alerts', '/api/option-rolls/chains', '/api/option-rolls/suggestions', '/api/account-value-history']
          .flatMap((p) => [`${p} 1`, `${p} 2`]).sort(),
      )
    })
    expect(await state()).toEqual(before)
  })

  test('AC9: 26 个工具（FEAT-072 起）；三个新工具的参数和只读标记；说明含规则 7、11、12、16 各点；三个旧工具的说明按规则 8', async () => {
    const { tools } = await mcp.client.listTools()
    expect(tools).toHaveLength(26) // all names: feat-053, 055–058
    const tool = (name: string): (typeof tools)[number] => tools.find((t) => t.name === name)!
    const params: Record<string, Record<string, string>> = {
      [ALERTS]: { accountId: 'integer' },
      [ROLLS]: { accountId: 'integer', status: 'string', symbol: 'string', includeRows: 'boolean', page: 'integer', size: 'integer' },
      [PERF]: {
        accountId: 'integer', range: 'string', startDate: 'string', endDate: 'string', includeDaily: 'boolean', page: 'integer', size: 'integer',
      },
    }
    type Props = Record<string, { type?: string; enum?: string[] }>
    for (const name of TOOLS) {
      const t = tool(name)
      const props = (t.inputSchema.properties ?? {}) as Props
      expect(Object.fromEntries(Object.entries(props).map(([k, v]) => [k, v.type])), name).toEqual(params[name])
      expect(t.inputSchema.required ?? [], name).toEqual([])
      expect(t.annotations, name).toMatchObject({ readOnlyHint: true, idempotentHint: true, openWorldHint: false })
    }
    expect((tool(ROLLS).inputSchema.properties as Props).status!.enum).toEqual(['IN_PROGRESS', 'ENDED', 'ALL'])
    expect((tool(PERF).inputSchema.properties as Props).range!.enum).toEqual([
      'LAST_1_MONTH', 'LAST_3_MONTHS', 'THIS_YEAR', 'LAST_12_MONTHS', 'ALL', 'CUSTOM',
    ])

    // key sentences of the contract
    const sentences: Record<string, string[]> = {
      [ALERTS]: [
        '用的是库里最近一次的报价，本工具不触发刷新；想要最新价先调 refresh_quotes',
        '标有「报价已过期」时要告诉用户',
        '价内不等于已被指派',
        '不能据此记录被指派、行权或作废，实际结果必须由用户或券商确认',
        '【没有除息日数据】',
        '只陈述事实，不给操作建议',
        'unjudgedLabel 不为空时要告诉用户',
        '批次、可平张数、可记录的张数和日期用 list_option_positions',
        '市值和未实现盈亏用 get_unrealized_pnl',
        '每次对话最多顺便查一次',
      ],
      [ROLLS]: [
        'cumulativeNet 累计净收含还没平仓的权利金，不等于已赚到的钱',
        '链不含股票盈亏',
        '没有展期过的仓位不在这里，用 list_option_positions',
        'suggestions 不为空时，相关的链可能还不完整：要告诉用户，并请用户到网页策略页的「展期链」确认；本工具不能确认或忽略',
        'rollNetAmount 是整次展期的净额，同一次的几行带相同的值，不要相加',
        'remaining 大于 0 时告诉用户还有多少条',
      ],
      [PERF]: [
        '【按收盘价】latest 是范围内最后一个有总值的日子，不是现在；报数字时带上日期',
        '现在的未实现盈亏用 get_unrealized_pnl，两者不要相减',
        '不是盈亏；入金、出金不影响 rangePnl',
        'estimatedCount 或 gapCount 大于 0 时要告诉用户',
        'null 表示没有或算不出，不是 0',
        '至少要有两个有总值的日子',
        '各账户的 rangePnl 不要相加当作网页「全部账户」的数字',
        '当月 / 本季 / 今年的已实现盈亏用 get_period_pnl',
        'total.pnl 已包含股息、利息、费用、待入账零股和未归类差额，不要再加一次',
      ],
    }
    for (const [name, list] of Object.entries(sentences)) {
      const d = tool(name).description ?? ''
      expect.soft(d.length, name).toBeLessThan(2048)
      for (const s of [...list, '不下任何真实订单']) expect.soft(d, name).toContain(s)
    }
    const rule8 = '本次对话还没查过到期提醒时，顺便调一次 get_expiration_alerts，有需关注的就告诉用户；每次对话最多一次。'
    for (const t of tools) {
      const d = t.description ?? ''
      const has = ['list_option_positions', 'get_unrealized_pnl', 'get_period_pnl'].includes(t.name)
      expect.soft(d.split(rule8).length - 1, `${t.name}: rule 8`).toBe(has ? 1 : 0)
      if (has) expect.soft(d.length, t.name).toBeLessThan(2048)
    }
  })
})
