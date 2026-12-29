import http from 'node:http'
import { setApiAccount } from '../support/backend'
import { nyInstant, setBackendNow } from '../support/clock'
import { apiTransfer, expect, test } from '../support/fixtures'
import { api, JIA, NOW, seedJ, YI } from '../support/income'
import {
  closeServer, col, fails, type Json, listen, type McpHandle, ok, one, pick, pickOrNull, rest, rows, startMcp, withProxy,
} from '../support/mcp'
import { seedJia as seedRJia, seedYi as seedRYi } from '../support/rollChains'
import { A_NAME, B_NAME, S, seedL, T } from '../support/scenarioL'

/**
 * FEAT-072 MCP 查看交易、平仓、资金流水、按标的的盈亏和股息 (docs/requirements/FEAT-072-mcp-records-ledger-dividends.md; contract
 * docs/api/FEAT-072.md). Each test starts the real MCP server (support/mcp.ts) against this worker's backend. Scenarios:
 * L = support/scenarioL.ts (FEAT-046), J = support/income.ts (FEAT-070), R = support/rollChains.ts (FEAT-024: assignment,
 * expiration, stock split).
 *
 * Simulated HTTP: a 500 of one account, a 500 of ledger page 2 and "backend not running" are done here with a local proxy.
 * AC6 "after the first 100 ledger rows" runs against the real backend. Left to the unit tests in mcp/test: the 15-second
 * timeout, missing / wrong fields, a 4xx of ledger page 2, ledger rows that change while reading, an unknown sourceType.
 * AC10 is manual. Parameters of the 22 older tools: feat-053, 055–058, 060, 070, 071.
 */

const TRADES = 'list_trades'
const CLOSED = 'list_closed_trades'
const LEDGER = 'get_cash_ledger'
const SYMBOLS = 'get_pnl_by_symbol'
const TOOLS = [TRADES, CLOSED, LEDGER, SYMBOLS]
const argsFor = (tool: string): Json => (tool === TRADES ? { kind: 'OPTION' } : {})

// ------------------------------------------------------------------------------------------------ expected from REST

const list = (v: unknown, keys: string[]): Json[] | null => (v === null ? null : rows(v).map((x) => pick(x, keys)))

const optionRow = (t: Json): Json => ({
  ...pick(t, [
    'id', 'tradedAtLocal', 'action', 'contractLabel', 'symbol', 'expirationDate', 'strike', 'optionType', 'multiplier', 'contracts',
    'deliverableSymbol', 'netAmount', 'cashChange', 'realizedPnl', 'note', 'hasAuditLog',
  ]),
  coveredLots: list(t.coveredLots, ['tradeId', 'action', 'tradedAtLocal', 'contracts', 'netAmount']),
  carriedFrom: pickOrNull(t.carriedFrom, ['tradeId', 'action', 'tradedAtLocal']),
})

const stockRow = (t: Json): Json => ({
  ...pick(t, [
    'id', 'tradedAtLocal', 'tradeDate', 'symbol', 'shares', 'fractionalShares', 'amount', 'pricePerShare', 'cashChange', 'realizedPnl',
    'soldCost', 'lotMode', 'assignmentTradeId', 'exerciseTradeId', 'splitTradeId', 'note', 'hasAuditLog',
  ]),
  action: t.type,
  soldLots: list(t.soldLots, ['tradeId', 'type', 'tradedAtLocal', 'shares', 'cost']),
  split: pickOrNull(t.split, ['ratioLabel', 'effectiveDate', 'sharesBefore', 'sharesAfter']),
})

const closedRow = (t: Json): Json => pick(t, [
  'type', 'id', 'tradedAtLocal', 'action', 'symbol', 'contractLabel', 'deliverableSymbol', 'closedDirection', 'contracts', 'shares',
  'fractionalShares', 'openingNetTotal', 'closeNetAmount', 'realizedPnl', 'note',
])

const CASH_TYPES = ['DEPOSIT', 'WITHDRAWAL', 'FEE', 'DIVIDEND', 'INTEREST']

const ledgerRow = (e: Json): Json => ({
  ...pick(e, ['occurredAtLocal', 'sourceType', 'symbol', 'amount', 'balanceAfter', 'description']),
  id: e.sourceId,
  type: CASH_TYPES.includes(String(e.sourceType)) ? e.sourceType : 'TRADE',
  note: e.remark,
})

/** The first 100 rows of a REST list. */
const itemsOf = async (url: string, account: number): Promise<Json[]> => rows((await rest(`${url}?page=1&size=100`, account)).items)

const part = (closedCount: number, realizedPnl: string): Json => ({ closedCount, realizedPnl })
const NONE = part(0, '0.00')
const symbolRow = (symbol: string | null, option: Json, stock: Json, total: Json, dividends: string | null): Json => ({
  symbol, ...total, option, stock, dividends,
})

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-072 MCP 交易、平仓、资金流水、按标的', () => {
  let mcp: McpHandle

  test.beforeEach(async () => {
    mcp = await startMcp()
  })

  test.afterEach(async () => {
    await mcp?.close()
  })

  test('AC1: 期权交易 size 2：甲 #11 #9、乙 #10 #7，各剩 2 条；page 2；页码超过最后一页', async () => {
    await seedL()
    const [optionsA, optionsB] = [await itemsOf('/api/option-trades', 1), await itemsOf('/api/option-trades', 2)]
    const p1 = await ok(mcp.client, TRADES, { kind: 'OPTION', size: 2 })
    const more = { totalItems: 4, remaining: 2, message: '还有 2 条没有列出，用 page: 2 继续查看' }
    expect(p1).toEqual({
      kind: 'OPTION', page: 1, size: 2,
      accounts: [
        { accountId: 1, accountName: A_NAME, ...more, trades: optionsA.slice(0, 2).map(optionRow) },
        { accountId: 2, accountName: B_NAME, ...more, trades: optionsB.slice(0, 2).map(optionRow) },
      ],
    })
    expect(p1.accounts.map((a) => col(a.trades, 'id'))).toEqual([[T.n11, T.n9], [T.n10, T.n7]])
    expect(rows(p1.accounts[0]!.trades)[0]).toEqual({
      id: 8, tradedAtLocal: '2026-11-16T10:30:00', action: 'STO', contractLabel: 'IXQZ 2026-11-27 65 C', symbol: 'IXQZ',
      expirationDate: '2026-11-27', strike: '65', optionType: 'CALL', multiplier: 100, contracts: 1, deliverableSymbol: 'IXQZ',
      netAmount: '84.35', cashChange: '84.35', realizedPnl: null, coveredLots: null, carriedFrom: null, note: null, hasAuditLog: false,
    })
    expect(rows(p1.accounts[1]!.trades)[0]).toMatchObject({ note: '同价位', hasAuditLog: true })

    const p2 = await ok(mcp.client, TRADES, { kind: 'OPTION', size: 2, page: 2 })
    expect(p2.accounts.map((a) => col(a.trades, 'id'))).toEqual([[T.n8, T.n6], [T.n5, T.n4]])
    expect(rows(p2.accounts[0]!.trades)[0]).toMatchObject({
      action: 'BTC', netAmount: '40.00', cashChange: '-40.00', realizedPnl: '60.00',
      coveredLots: [{ tradeId: T.n6, action: 'STO', tradedAtLocal: '2026-11-02T10:00:00', contracts: 1, netAmount: '100.00' }],
    })
    // covered lots carry the sign of the cash: a long lot was paid
    expect(rows(p2.accounts[1]!.trades)[0]).toMatchObject({ action: 'STC', realizedPnl: '30.00', coveredLots: [{ tradeId: T.n4, netAmount: '-50.00' }] })
    const p3 = await ok(mcp.client, TRADES, { kind: 'OPTION', size: 2, page: 3 })
    expect(p3.accounts.map((a) => a.trades)).toEqual([[], []])
    for (const a of [...p2.accounts, ...p3.accounts]) {
      expect(a).toMatchObject({ totalItems: 4, remaining: 0 })
      expect(a).not.toHaveProperty('message')
    }
  })

  test('AC2: 期权筛选：symbol "qrtv"、actions、合约、日期只填一端；后端的 400 和中文原因', async () => {
    await seedL()
    const ids = async (args: Json): Promise<unknown[][]> =>
      (await ok(mcp.client, TRADES, { kind: 'OPTION', ...args })).accounts.map((a) => {
        expect(a.totalItems).toBe(rows(a.trades).length)
        return col(a.trades, 'id')
      })
    expect(await ids({ symbol: 'qrtv' })).toEqual([[T.n9, T.n8, T.n6], [T.n10, T.n7, T.n5, T.n4]])
    expect(await ids({ actions: ['STO'] })).toEqual([[T.n11, T.n9, T.n6], [T.n10, T.n7]])
    expect(await ids({ actions: ['BTC', 'STC'] })).toEqual([[T.n8], [T.n5]])
    expect(await ids({ expirationDate: '2026-12-18', strike: '50', optionType: 'PUT' })).toEqual([[T.n9], [T.n10]])
    expect(await ids({ startDate: '2026-11-16' })).toEqual([[T.n11, T.n9], [T.n10]])
    expect(await ids({ endDate: '2026-11-02' })).toEqual([[T.n6], [T.n7, T.n5, T.n4]])
    expect(await ids({ symbol: ' ', startDate: '' })).toEqual(await ids({})) // blank = not given

    const errors: [string, Json, string, string, RegExp][] = [
      [TRADES, { kind: 'OPTION', actions: ['XYZ'] }, 'BAD_REQUEST', 'action', /^方向只能是 .*STO/],
      [TRADES, { kind: 'OPTION', actions: ['sto'] }, 'BAD_REQUEST', 'action', /^方向只能是 /],
      [TRADES, { kind: 'STOCK', actions: ['XYZ'] }, 'BAD_REQUEST', 'type', /^类型只能是 .*BUY/],
      ...([[TRADES, { kind: 'OPTION' }], [TRADES, { kind: 'STOCK' }], [CLOSED, {}]] as [string, Json][]).flatMap(
        ([tool, args]): [string, Json, string, string, RegExp][] => [
          [tool, { ...args, startDate: '2026-11-20', endDate: '2026-11-01' }, 'VALIDATION_ERROR', 'endDate', /^开始日期不能晚于结束日期$/],
          [tool, { ...args, startDate: '11/20/2026' }, 'BAD_REQUEST', 'startDate', /^日期格式不正确（YYYY-MM-DD）$/],
        ],
      ),
    ]
    for (const [tool, args, code, field, message] of errors) {
      expect.soft((await fails(mcp.client, tool, args)).data, `${tool} ${JSON.stringify(args)}`).toMatchObject({
        httpStatus: 400, code, details: [{ field, message: expect.stringMatching(message) as unknown }],
      })
    }
  })

  test('AC3: 股票交易：甲转入 IXQZ 100 股；乙卖出 50 股 +50.00、买入 100 股', async () => {
    await seedL()
    const r = await ok(mcp.client, TRADES, { kind: 'STOCK' })
    expect(r).toEqual({
      kind: 'STOCK', page: 1, size: 20,
      accounts: [
        { accountId: 1, accountName: A_NAME, totalItems: 1, remaining: 0, trades: (await itemsOf('/api/stock-trades', 1)).map(stockRow) },
        { accountId: 2, accountName: B_NAME, totalItems: 2, remaining: 0, trades: (await itemsOf('/api/stock-trades', 2)).map(stockRow) },
      ],
    })
    expect(rows(r.accounts[0]!.trades)[0]).toMatchObject({
      id: S.n3, action: 'TRANSFER_IN', tradeDate: '2026-10-01', symbol: 'IXQZ', shares: 100, amount: '5880.00', cashChange: '0.00', realizedPnl: null,
      soldLots: null, split: null,
    })
    const [sell, buy] = rows(r.accounts[1]!.trades) as [Json, Json]
    expect(sell).toMatchObject({
      id: S.n13, action: 'SELL', symbol: 'QRTV', shares: 50, amount: '2450.00', cashChange: '2450.00', realizedPnl: '50.00', soldCost: '2400.00',
      soldLots: [{ tradeId: S.n12, type: 'BUY', shares: 50, cost: '2400.00' }],
    })
    expect(buy).toMatchObject({ id: S.n12, action: 'BUY', shares: 100, cashChange: '-4800.00', realizedPnl: null })
    const buys = await ok(mcp.client, TRADES, { kind: 'STOCK', actions: ['BUY', 'TRANSFER_IN'], symbol: 'qrtv' })
    expect(buys.accounts.map((a) => col(a.trades, 'id'))).toEqual([[], [S.n12]])
  })

  test('AC4: 平仓记录 size 1：甲 1 笔 60.00，乙 2 笔 80.00 只列股票；11 月；type、symbol；没有跨账户合计', async () => {
    await seedL()
    const r = await ok(mcp.client, CLOSED, { size: 1 })
    expect(Object.keys(r).sort()).toEqual(['accounts', 'page', 'size'])
    expect(r.accounts).toEqual([
      {
        accountId: 1, accountName: A_NAME, closedCount: 1, realizedPnlTotal: '60.00', totalItems: 1, remaining: 0,
        trades: (await itemsOf('/api/closed-trades', 1)).map(closedRow),
      },
      {
        accountId: 2, accountName: B_NAME, closedCount: 2, realizedPnlTotal: '80.00', totalItems: 2, remaining: 1,
        message: '还有 1 条没有列出，用 page: 2 继续查看',
        trades: [{
          type: 'STOCK', id: S.n13, tradedAtLocal: '2026-11-18T10:00:00', action: 'SELL', symbol: 'QRTV', contractLabel: null,
          deliverableSymbol: null, closedDirection: null, contracts: null, shares: 50, fractionalShares: null, openingNetTotal: '-2400.00',
          closeNetAmount: '2450.00', realizedPnl: '50.00', note: null,
        }],
      },
    ])
    expect(rows(r.accounts[0]!.trades)[0]).toMatchObject({
      type: 'OPTION', id: T.n8, action: 'BTC', closedDirection: 'SHORT', openingNetTotal: '100.00', closeNetAmount: '-40.00', realizedPnl: '60.00',
    })
    const totals = async (args: Json): Promise<unknown[][]> =>
      (await ok(mcp.client, CLOSED, args)).accounts.map((a) => [a.closedCount, a.realizedPnlTotal, ...col(a.trades, 'id')])
    expect(await totals({ startDate: '2026-11-01', endDate: '2026-11-30' })).toEqual([[1, '60.00', T.n8], [1, '50.00', S.n13]])
    expect(await totals({ type: 'OPTION' })).toEqual([[1, '60.00', T.n8], [1, '30.00', T.n5]])
    expect(await totals({ type: 'STOCK', symbol: 'qrtv' })).toEqual([[0, '0.00'], [1, '50.00', S.n13]])
    // beyond the last page the totals stay
    expect((await one(mcp.client, CLOSED, { accountId: 2, size: 1, page: 3 }))).toMatchObject({
      closedCount: 2, realizedPnlTotal: '80.00', totalItems: 2, remaining: 0, trades: [],
    })
  })

  test('AC5: 现在的现金和默认流水：只列入金，tradeRowCount 4 / 6；TRADE；日期不改变现金', async () => {
    await seedL()
    const cashA = { totalCash: '50263.05', frozenCash: '5000.00', availableCash: '45263.05' }
    const cashB = { totalCash: '17860.00', frozenCash: '9500.00', availableCash: '8360.00' }
    const deposit = (id: number, amount: string): Json => ({
      id, occurredAtLocal: '2026-10-01T09:30:00', type: 'DEPOSIT', sourceType: 'DEPOSIT', symbol: null, amount, balanceAfter: amount,
      description: null, note: null,
    })
    expect(await ok(mcp.client, LEDGER)).toEqual({
      page: 1, size: 20,
      accounts: [
        { accountId: 1, accountName: A_NAME, ...cashA, totalItems: 1, remaining: 0, tradeRowCount: 4, entries: [deposit(1, '50000.00')] },
        { accountId: 2, accountName: B_NAME, ...cashB, totalItems: 1, remaining: 0, tradeRowCount: 6, entries: [deposit(2, '20000.00')] },
      ],
    })

    const trade = await ok(mcp.client, LEDGER, { types: ['TRADE'] })
    for (const [i, count] of [4, 6].entries()) {
      const a = trade.accounts[i]!
      const expected = (await itemsOf('/api/cash/ledger', i + 1)).map(ledgerRow).filter((e) => e.type === 'TRADE')
      expect(a).toMatchObject({ totalItems: count, remaining: 0, entries: expected })
      expect(a).not.toHaveProperty('tradeRowCount')
    }
    // the ids are those of list_trades, not the ids of the ledger rows
    expect(col(trade.accounts[0]!.entries, 'id')).toEqual([T.n11, T.n9, T.n8, T.n6])
    expect(rows(trade.accounts[0]!.entries)[0]).toMatchObject({ sourceType: 'OPTION_OPEN', symbol: null, amount: '84.35', balanceAfter: '50263.05' })
    expect(rows(trade.accounts[1]!.entries).slice(0, 2).map((e) => [e.sourceType, e.id])).toEqual([['STOCK_SELL', S.n13], ['STOCK_BUY', S.n12]])

    const october = await ok(mcp.client, LEDGER, { endDate: '2026-10-31' })
    expect(october.accounts.map((a) => [a.totalCash, a.totalItems, a.tradeRowCount])).toEqual([['50263.05', 1, 0], ['17860.00', 1, 2]])
  })

  test('AC6: 场景 J：股息 4 条 / 1 条；12-22 ~ 12-23 的费用和利息；分页', async () => {
    await seedJ()
    const dividends = await ok(mcp.client, LEDGER, { types: ['DIVIDEND'] })
    for (const [i, a] of dividends.accounts.entries()) {
      expect(a.entries).toEqual((await itemsOf('/api/cash/ledger', i + 1)).map(ledgerRow).filter((e) => e.type === 'DIVIDEND'))
    }
    const show = (a: Json): string[] => rows(a.entries).map((e) => `${String(e.occurredAtLocal).slice(0, 10)} ${String(e.type)} ${String(e.symbol)} ${String(e.amount)}`)
    const [jia, yi] = dividends.accounts as [Json, Json]
    expect(show(jia).slice(0, 3).sort()).toEqual(['2026-12-24 DIVIDEND MNOX 8.00', '2026-12-24 DIVIDEND QRTV 12.00', '2026-12-24 DIVIDEND null 5.00'])
    expect(show(jia).slice(3)).toEqual(['2026-12-21 DIVIDEND ZEXA 45.00'])
    expect(rows(jia.entries)[3]).toMatchObject({ id: 2, note: '分红', description: null })
    expect(show(yi)).toEqual(['2026-12-24 DIVIDEND ZEXA 2.00'])

    const days = await ok(mcp.client, LEDGER, { startDate: '2026-12-22', endDate: '2026-12-23' })
    expect(days.accounts.map(show)).toEqual([
      ['2026-12-23 FEE null -25.00', '2026-12-22 INTEREST null 3.20'], ['2026-12-22 INTEREST null 1.80'],
    ])
    expect(days.accounts.map((a) => a.tradeRowCount)).toEqual([0, 0])

    const p1 = await one(mcp.client, LEDGER, { accountId: 1, types: ['DIVIDEND', 'FEE'], size: 2 })
    expect(p1).toMatchObject({ totalItems: 5, remaining: 3, message: '还有 3 条没有列出，用 page: 2 继续查看' })
    const p3 = await one(mcp.client, LEDGER, { accountId: 1, types: ['DIVIDEND', 'FEE'], size: 2, page: 3 })
    expect(p3).toMatchObject({ totalItems: 5, remaining: 0 })
    expect(show(p3)).toEqual(['2026-12-21 DIVIDEND ZEXA 45.00'])
  })

  test('AC6 + AC8: 206 行流水：第 3 页的股息查得到；有开始日期时提前停；第 2 页失败时不返回已读到的部分', async () => {
    await setBackendNow(nyInstant(NOW))
    await apiTransfer('DIVIDEND', '20.00', '2026-12-21T09:30', null, 'ZEXA')
    for (let i = 0; i < 205; i++) await apiTransfer('DEPOSIT', '1.00', '2026-12-22T10:00')
    let broken = false
    await withProxy(async (client, requests) => {
      const pages = async (args: Json): Promise<[Json, string[]]> => {
        requests.length = 0
        const a = await one(client, LEDGER, { accountId: 1, ...args })
        return [a, requests.filter((r) => r.path === '/api/cash/ledger').map((r) => `${r.query.get('page')}/${r.query.get('size')}`)]
      }
      const all = ['1/100', '2/100', '3/100']
      const [dividend, read] = await pages({ types: ['DIVIDEND'] })
      expect(dividend).toMatchObject({ totalItems: 1, remaining: 0, entries: [{ symbol: 'ZEXA', amount: '20.00', balanceAfter: '20.00' }] })
      expect(read).toEqual(all)
      const [last] = await pages({ types: ['DEPOSIT'], page: 11 })
      expect(last).toMatchObject({ totalItems: 205, remaining: 0 })
      expect(rows(last.entries)).toHaveLength(5)
      expect((await pages({ startDate: '2026-12-22' }))).toEqual([expect.objectContaining({ totalItems: 205, remaining: 185 }), all])
      expect((await pages({ startDate: '2026-12-23' }))).toEqual([expect.objectContaining({ totalItems: 0, entries: [] }), ['1/100']])
      // the end date only skips rows
      expect((await pages({ endDate: '2026-12-21' }))).toEqual([expect.objectContaining({ totalItems: 1 }), all])

      broken = true
      requests.length = 0
      const r = await fails(client, LEDGER, { accountId: 1 })
      expect(r.data).toMatchObject({ httpStatus: 500, code: 'INTERNAL_ERROR' })
      expect(r.text).not.toMatch(/"(entries|totalCash|totalItems)":/)
      expect(requests.filter((x) => x.query.get('page') === '2')).toHaveLength(1) // not repeated
      expect(requests.filter((x) => x.query.get('page') === '3')).toEqual([])
    }, (r) => broken && r.path === '/api/cash/ledger' && r.query.get('page') === '2')
  })

  test('AC7: 场景 J 按标的：四行和次序、合计、股息、利息、费用；CUSTOM 12-24 ~ 12-28；日期错误', async () => {
    await seedJ()
    const zexa = part(1, '68.70')
    const qrtv = part(1, '30.00')
    expect(await ok(mcp.client, SYMBOLS)).toEqual({
      range: 'ALL',
      accounts: [
        {
          accountId: 1, accountName: JIA, startDate: '2026-12-14', endDate: '2026-12-29', closedCount: 2, realizedPnlTotal: '98.70',
          option: zexa, stock: qrtv, dividends: '70.00', interest: '3.20', accountFees: '-25.00',
          symbols: [
            symbolRow('ZEXA', zexa, NONE, zexa, '45.00'), symbolRow('QRTV', NONE, qrtv, qrtv, '12.00'),
            symbolRow('MNOX', NONE, NONE, NONE, '8.00'), symbolRow(null, NONE, NONE, NONE, '5.00'),
          ],
        },
        {
          accountId: 2, accountName: YI, startDate: '2026-12-14', endDate: '2026-12-29', closedCount: 0, realizedPnlTotal: '0.00',
          option: NONE, stock: NONE, dividends: '2.00', interest: '1.80', accountFees: null,
          symbols: [symbolRow('ZEXA', NONE, NONE, NONE, '2.00')],
        },
      ],
    })
    const custom = { range: 'CUSTOM', startDate: '2026-12-24', endDate: '2026-12-28' }
    expect(await one(mcp.client, SYMBOLS, { accountId: 1, ...custom })).toEqual({
      accountId: 1, accountName: JIA, startDate: '2026-12-24', endDate: '2026-12-28', closedCount: 1, realizedPnlTotal: '68.70',
      option: zexa, stock: NONE, dividends: '25.00', interest: null, accountFees: null,
      symbols: [
        symbolRow('ZEXA', zexa, NONE, zexa, null), symbolRow('QRTV', NONE, NONE, NONE, '12.00'),
        symbolRow('MNOX', NONE, NONE, NONE, '8.00'), symbolRow(null, NONE, NONE, NONE, '5.00'),
      ],
    })
    const errors: [Json, string, string, string][] = [
      [{ range: 'CUSTOM' }, 'VALIDATION_ERROR', 'startDate', '自定义范围至少要填开始日期或结束日期'],
      [{ startDate: '2026-12-24' }, 'VALIDATION_ERROR', 'range', '只有自定义范围可以指定开始 / 结束日期'], // ALL is always sent
      [{ range: 'CUSTOM', startDate: '2026-12-28', endDate: '2026-12-24' }, 'VALIDATION_ERROR', 'endDate', '开始日期不能晚于结束日期'],
      [{ range: 'CUSTOM', endDate: '2026/12/24' }, 'BAD_REQUEST', 'endDate', '日期格式不正确（YYYY-MM-DD）'],
    ]
    for (const [args, code, field, message] of errors) {
      expect((await fails(mcp.client, SYMBOLS, args)).data, JSON.stringify(args)).toMatchObject({ httpStatus: 400, code, details: [{ field, message }] })
    }
  })

  test('边界：指派、作废、拆股、零股现金的记录与后端一致；QFZ 带出 QFZ1；没有记录的账户', async () => {
    await seedRJia()
    await seedRYi()
    const bing = Number((await api('POST', '/api/accounts', { name: '丙', brokerNote: null })).id)
    setApiAccount(bing)
    await api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol: 'ZEXA', shares: 100, amount: '1000.00', tradeDate: '2026-10-01', note: null })
    const split = await api('POST', '/api/stock-splits', {
      symbol: 'ZEXA', effectiveDate: '2026-12-07', ratioOld: 8, ratioNew: 1, note: null, optionAdjustments: [],
    })
    await api('POST', `/api/stock-splits/${String(split.id)}/fraction-cash`, { amount: '41.00', receivedDate: '2026-12-18', note: null })
    const empty = Number((await api('POST', '/api/accounts', { name: '空账户', brokerNote: null })).id)
    setApiAccount(1)

    const options = await ok(mcp.client, TRADES, { kind: 'OPTION', size: 100 })
    const stocks = await ok(mcp.client, TRADES, { kind: 'STOCK', size: 100 })
    const closed = await ok(mcp.client, CLOSED, { size: 100 })
    const ledger = await ok(mcp.client, LEDGER, { types: [...CASH_TYPES, 'TRADE'], size: 100 })
    for (const [i, account] of [1, 2, bing, empty].entries()) {
      expect(options.accounts[i]!.trades).toEqual((await itemsOf('/api/option-trades', account)).map(optionRow))
      expect(stocks.accounts[i]!.trades).toEqual((await itemsOf('/api/stock-trades', account)).map(stockRow))
      expect(closed.accounts[i]!.trades).toEqual((await itemsOf('/api/closed-trades', account)).map(closedRow))
      expect(ledger.accounts[i]!.entries).toEqual((await itemsOf('/api/cash/ledger', account)).map(ledgerRow))
    }
    const find = (v: unknown, action: string): Json => rows(v).find((x) => x.action === action)!
    // the cash of an assignment is on the option record only
    expect(find(options.accounts[0]!.trades, 'ASG')).toMatchObject({ netAmount: '0.00', cashChange: '-4400.00', realizedPnl: '110.35' })
    expect(find(stocks.accounts[0]!.trades, 'ASSIGN_BUY')).toMatchObject({ symbol: 'QRTV', shares: 100, amount: '4400.00', cashChange: '0.00' })
    expect(find(closed.accounts[1]!.trades, 'EXP')).toMatchObject({ contracts: 2, closeNetAmount: '0.00', realizedPnl: '100.70' })
    expect(find(stocks.accounts[2]!.trades, 'SPLIT')).toMatchObject({
      shares: null, amount: null, cashChange: '0.00', split: { ratioLabel: '合股 8 : 1', effectiveDate: '2026-12-07', sharesBefore: 100, sharesAfter: 12 },
    })
    // the cost of 0.5 share is 40.00
    expect(find(stocks.accounts[2]!.trades, 'FRACTION_CASH')).toMatchObject({
      shares: null, fractionalShares: '0.5000', cashChange: '41.00', soldCost: '40.00', realizedPnl: '1.00', splitTradeId: split.id,
    })
    expect(rows(ledger.accounts[2]!.entries)).toHaveLength(1)
    expect(rows(ledger.accounts[2]!.entries)[0]).toMatchObject({ type: 'TRADE', sourceType: 'STOCK_FRACTION_CASH', amount: '41.00' })

    const qfz = await one(mcp.client, TRADES, { accountId: 2, kind: 'OPTION', symbol: 'qfz' })
    expect(qfz.totalItems).toBe(5)
    expect(find(qfz.trades, 'SPLIT_OPEN')).toMatchObject({
      symbol: 'QFZ1', deliverableSymbol: 'QFZ', netAmount: '45.35', cashChange: '0.00', realizedPnl: null, coveredLots: null,
      carriedFrom: { action: 'STO', tradedAtLocal: '2026-11-25T10:05:00' },
    })
    // moves the old contract away; not a closing
    expect(find(qfz.trades, 'SPLIT_REMOVE')).toMatchObject({
      symbol: 'QFZ', netAmount: '0.00', cashChange: '0.00', realizedPnl: '0.00', coveredLots: [{ action: 'STO', netAmount: '45.35' }], carriedFrom: null,
    })
    expect(col((await one(mcp.client, CLOSED, { accountId: 2, symbol: 'QFZ' })).trades, 'action')).toEqual(['BTC'])

    expect(options.accounts[3]).toEqual({ accountId: empty, accountName: '空账户', totalItems: 0, remaining: 0, trades: [] })
    expect(closed.accounts[3]).toMatchObject({ closedCount: 0, realizedPnlTotal: '0.00', totalItems: 0, trades: [] })
    expect(await one(mcp.client, LEDGER, { accountId: empty })).toMatchObject({
      totalCash: '0.00', frozenCash: '0.00', availableCash: '0.00', totalItems: 0, tradeRowCount: 0, entries: [],
    })
    expect(await one(mcp.client, SYMBOLS, { accountId: empty })).toMatchObject({
      startDate: null, closedCount: 0, realizedPnlTotal: '0.00', dividends: null, interest: null, accountFees: null, symbols: [],
    })
  })

  test('AC8 (simulated HTTP): 甲正常、乙 500 → 整个工具失败，不重试；不存在的账户 404', async () => {
    await seedL()
    let failing = ''
    await withProxy(async (client, requests) => {
      for (const [tool, args, url] of [
        [TRADES, { kind: 'OPTION' }, '/api/option-trades'],
        [TRADES, { kind: 'STOCK' }, '/api/stock-trades'],
        [CLOSED, {}, '/api/closed-trades'],
        [LEDGER, {}, '/api/cash/summary'],
        [LEDGER, {}, '/api/cash/ledger'],
        [SYMBOLS, {}, '/api/pnl-summary'],
      ] as [string, Json, string][]) {
        failing = url
        requests.length = 0
        const r = await fails(client, tool, args)
        expect(r.data, url).toMatchObject({ httpStatus: 500, code: 'INTERNAL_ERROR' })
        expect(r.text, url).not.toMatch(/"(trades|entries|symbols|closedCount|totalCash)":/)
        expect(requests.filter((x) => x.path === url && x.account === '2'), `${url}: not repeated`).toHaveLength(1)
        await ok(client, tool, { ...args, accountId: 1 }) // the other account alone still works
      }
    }, (r) => r.path === failing && r.account === '2')
    for (const tool of TOOLS) {
      expect((await fails(mcp.client, tool, { ...argsFor(tool), accountId: 999 })).data, tool).toMatchObject({ httpStatus: 404, code: 'ACCOUNT_NOT_FOUND' })
    }
  })

  test('AC8: 后端没有运行 → 四个工具都返回 Q286 的提示', async () => {
    const s = http.createServer()
    const url = await listen(s)
    await closeServer(s)
    const down = await startMcp(url)
    try {
      for (const tool of TOOLS) {
        expect((await fails(down.client, tool, argsFor(tool))).text, tool).toContain(`Option Manager 后端没有运行（${url} 连不上），请先运行 start.cmd`)
      }
    } finally {
      await down.close()
    }
  })

  test('AC3 + AC8: 股票带期权筛选、未知参数、非法取值、流水的日期错误直接被拒绝，不发请求', async () => {
    const kind = 'kind 必须是 OPTION（期权）或 STOCK（股票）'
    const optionOnly = 'expirationDate、strike、optionType 只用于 kind: OPTION'
    const actions = 'actions 至少填一个类型，不要填空白'
    const types = 'types 只能是 DEPOSIT、WITHDRAWAL、FEE、DIVIDEND、INTEREST、TRADE'
    const format = '日期格式不正确（YYYY-MM-DD）'
    const unknown = '本工具没有这些参数：'
    const cases: [string, Json, string][] = [
      ...TOOLS.map((t): [string, Json, string] => [t, { ...argsFor(t), foo: 1 }, unknown]),
      [TRADES, {}, kind], [TRADES, { kind: 'FUTURE' }, kind],
      [TRADES, { kind: 'STOCK', strike: '50' }, optionOnly],
      [TRADES, { kind: 'STOCK', expirationDate: '2026-12-18' }, optionOnly],
      [TRADES, { kind: 'STOCK', optionType: 'PUT' }, optionOnly],
      [TRADES, { kind: 'OPTION', actions: [] }, actions], [TRADES, { kind: 'OPTION', actions: ['STO', ' '] }, actions],
      [TRADES, { kind: 'OPTION', page: 0 }, 'page 请用从 1 开始的整数'], [CLOSED, { size: 101 }, 'size 请用 1 到 100 的整数'],
      [CLOSED, { type: 'FUTURE' }, 'type 只能是 OPTION 或 STOCK'], [CLOSED, { strike: '50' }, unknown],
      [LEDGER, { types: ['SPLIT'] }, types], [LEDGER, { types: ['dividend'] }, types], [LEDGER, { types: [] }, 'types 至少填一个类型'],
      [LEDGER, { startDate: '12/01/2026' }, format], [LEDGER, { endDate: '2026-02-30' }, format],
      [LEDGER, { startDate: '2026-12-02', endDate: '2026-12-01' }, '开始日期不能晚于结束日期'],
      [SYMBOLS, { range: 'LAST_WEEK' }, 'range 只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM'],
      [SYMBOLS, { page: 1 }, unknown], // not paged
    ]
    await withProxy(async (client, requests) => {
      for (const [tool, args, message] of cases) {
        expect.soft((await fails(client, tool, args)).text, `${tool} ${JSON.stringify(args)}`).toContain(message)
      }
      for (const tool of TOOLS) await fails(client, tool, { ...argsFor(tool), accountId: 'ALL' })
      expect(requests).toEqual([])
    })
  })

  test('AC9 只读：只有 GET，每个账户用自己的 id；调用前后交易、现金、报价、审计都不变', async () => {
    await seedJ()
    const state = async (): Promise<Json[]> => {
      const all: Json[] = []
      for (const account of [1, 2]) {
        for (const url of ['/api/option-trades', '/api/stock-trades', '/api/cash/ledger', '/api/audit-log']) {
          all.push(await rest(`${url}?page=1&size=100`, account))
        }
        all.push(await rest('/api/cash/summary', account))
      }
      return [...all, await rest('/api/test-support/market-data/stored')]
    }
    const before = await state()
    await withProxy(async (client, requests) => {
      await ok(client, TRADES, { kind: 'OPTION' })
      await ok(client, TRADES, { kind: 'STOCK' })
      await ok(client, CLOSED)
      await ok(client, LEDGER, { types: [...CASH_TYPES, 'TRADE'] })
      await ok(client, SYMBOLS)
      expect(new Set(requests.map((r) => r.method))).toEqual(new Set(['GET']))
      const perAccount = requests.filter((r) => !r.path.startsWith('/api/accounts')).map((r) => `${r.path} ${String(r.account)}`)
      expect(perAccount.sort()).toEqual(
        ['/api/option-trades', '/api/stock-trades', '/api/closed-trades', '/api/cash/summary', '/api/cash/ledger', '/api/pnl-summary']
          .flatMap((p) => [`${p} 1`, `${p} 2`]).sort(),
      )
      expect(requests.filter((r) => r.path === '/api/pnl-summary').map((r) => r.query.get('range'))).toEqual(['ALL', 'ALL'])
    })
    expect(await state()).toEqual(before)
  })

  test('AC9: 26 个工具；四个新工具的参数和只读标记；说明含规则 11、12；两个旧工具的说明按规则 13', async () => {
    const { tools } = await mcp.client.listTools()
    expect(tools).toHaveLength(26) // all names: feat-053, 055–058
    const tool = (name: string): (typeof tools)[number] => tools.find((t) => t.name === name)!
    const paging = { page: 'integer', size: 'integer' }
    const dates = { startDate: 'string', endDate: 'string' }
    const params: Record<string, [Record<string, string>, string[]]> = {
      [TRADES]: [{
        accountId: 'integer', kind: 'string', symbol: 'string', actions: 'array', ...dates, expirationDate: 'string', strike: 'string',
        optionType: 'string', ...paging,
      }, ['kind']],
      [CLOSED]: [{ accountId: 'integer', type: 'string', symbol: 'string', ...dates, ...paging }, []],
      [LEDGER]: [{ accountId: 'integer', types: 'array', ...dates, ...paging }, []],
      [SYMBOLS]: [{ accountId: 'integer', range: 'string', ...dates }, []],
    }
    for (const [name, [types, required]] of Object.entries(params)) {
      const t = tool(name)
      const props = (t.inputSchema.properties ?? {}) as Record<string, { type?: string }>
      expect.soft(Object.fromEntries(Object.entries(props).map(([k, v]) => [k, v.type])), name).toEqual(types)
      expect.soft(t.inputSchema.required ?? [], name).toEqual(required)
      expect.soft(t.annotations, name).toMatchObject({ readOnlyHint: true, idempotentHint: true, openWorldHint: false })
    }

    // key sentences of the contract
    const incomplete = 'remaining 大于 0 时告诉用户还有多少条，不要把一页当作全部'
    const twoRecords = '一次 call 被指派或 put 行权算 2 笔（期权 1 + 股票 1），不要用笔数算胜率'
    const wrong = '本 MCP 不能修改或删除，请用户到网页'
    const sentences: Record<string, string[]> = {
      [TRADES]: [
        incomplete, wrong, '不要自己把列表加起来当合计', '作废按到期日，被指派 / 行权按其日期', '开仓收付的权利金不是盈亏',
        '不含股息、利息、费用', '生成的股票记录 cashChange 为 0.00，不要重复计算',
        'SPLIT_OPEN 的 netAmount 是原开仓结转来的同一笔权利金，不是新收付，不要重复计算', '查 ZEXA 会带出拆股调整后的 ZEXA1 合约',
        '现在持有什么、批次用 list_option_positions、list_stock_positions', '每一笔平仓的结果用 list_closed_trades',
        '当月 / 本季 / 今年的已实现用 get_period_pnl', '展期的来龙去脉用 list_roll_chains',
      ],
      [CLOSED]: [
        incomplete, twoRecords, wrong, 'closedCount、realizedPnlTotal 是全部符合条件的，不只是这一页；直接用它们，不要自己把列表加起来',
        '作废按到期日，被指派 / 行权按其日期', '不含股息、利息、账户费用', '包括开仓在内的所有记录用 list_trades',
        '每个标的赚了多少、股息、费用用 get_pnl_by_symbol',
      ],
      [LEDGER]: [
        incomplete, wrong, '默认不含 TRADE', 'tradeRowCount 是同一日期范围内没有列出的交易收付条数', '入金、出金不是盈亏',
        '该账户自己的现金，不含持仓市值', '三个现金数总是现在的，不随日期变化', '以前按入金记录、还没改类型的股息在这里是入金',
        '股息、利息、费用的合计用 get_pnl_by_symbol', '每笔交易的明细用 list_trades',
      ],
      [SYMBOLS]: [
        twoRecords, wrong, '已实现盈亏不含股息、利息、账户费用，不要加进已实现', 'symbol 为 null 的一行是没有填标的的股息',
        'null 表示没有，合计直接用后端给出的', '作废按到期日，被指派 / 行权按其日期', '当月 / 本季 / 今年的已实现合计用 get_period_pnl',
        '每一笔平仓用 list_closed_trades', '每一笔股息、利息、费用用 get_cash_ledger',
      ],
    }
    for (const [name, required] of Object.entries(sentences)) {
      const d = tool(name).description ?? ''
      expect.soft(d.length, name).toBeLessThan(2048)
      for (const s of [...required, '不下任何真实订单']) expect.soft(d, name).toContain(s)
    }
    const period = tool('get_period_pnl').description ?? ''
    expect.soft(period).toContain('不含账户费用，费用用 get_pnl_by_symbol 看。')
    expect.soft(period).not.toContain('费用在网页')
    const income = tool('record_cash_income').description ?? ''
    expect.soft(income).toContain('可以用 get_cash_ledger 核对是否已经记入。')
    for (const d of [period, income]) expect.soft(d.length).toBeLessThan(2048)
  })
})
