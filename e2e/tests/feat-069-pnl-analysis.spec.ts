import type { Locator, Page } from '@playwright/test'
import { type AnalysisTab, gotoTab, navAnalysis, pickCustomRange, TAB_CONTENT } from '../support/analysis'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant, setBackendNow } from '../support/clock'
import { apiTransfer, expect, MINUS, test } from '../support/fixtures'
import { apiTrade } from '../support/trade'

/**
 * FEAT-069 盈亏分析页 (docs/requirements/FEAT-069-pnl-analysis-page.md, Q364–Q367; contract docs/api/FEAT-069.md): the ten
 * acceptance criteria as the user sees them. Exact JSON, every range × account, ties and date boundaries are in
 * backend/.../systemtest/Feat069*SystemTest; the MCP half of AC 10 is in feat-057 and in ac10_legacyRequests there.
 *
 * Scenario G (fictional tickers and accounts; now = Tue 2026-12-29 10:05 New York, latest close 12-28):
 *   测试甲 (1)  10-05 deposit 20,000.00; 10-06 BUY 100 ZEXA 5,000.00; 10-07 STO ZEXA 2026-11-20 55C 149.35, 10-20 BTC 50.65;
 *               12-02 BTO QRTV 2027-01-15 40C 200.65, 12-10 STC 120.35; 12-15 fee 25.00; 12-16 STO ZEXA 2027-01-15 55C 149.35
 *   测试乙 (2)  12-01 deposit 3,000.00; 12-03 STO QRTV 2026-12-18 20P 60.00, expired worthless
 *   Closes: every trading day from 10-06; ZEXA 50.00, on 12-28 50.50 and 55C 1.50. Now ZEXA 51.00, 55C 1.60.
 *
 * The charts are canvas: the bars of 按月 are read from `monthSeries` of the page's own request, everything else from the DOM.
 */

const JIA = '测试甲'
const YI = '测试乙'
const DASH = '—'
const NOW = '2026-12-29T10:05'
const EXP = '2027-01-15'
const HOLIDAYS = ['2026-11-26', '2026-12-25']
const EMPTY_REALIZED = '所选范围内没有平仓记录'
const EMPTY_CLOSE = '还没有收盘记录。应用在交易日 16:20 后运行时会自动记录'
const CARDS_NOTE = '总值、净投入和区间盈亏按收盘价，累计盈亏按最新行情，盘中不能直接相减。'

const m = (v: string): string => `${MINUS}${v}`
const id = (scope: Page | Locator, testId: string): Locator => scope.getByTestId(testId)

// ------------------------------------------------------------------------------------------------ REST seeding

async function api(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const r = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? (JSON.parse(text) as Record<string, unknown>) : {}
}

/** Fake CBOE at `at` (New York): ZEXA `zexa`, 2027-01-15 55C `mark`; the other contracts 1.00 / 2.00 / 0.40. */
async function sources(at: string, zexa: number, mark: number): Promise<void> {
  const chain = (symbol: string, price: number, marks: Record<string, number>): unknown => ({
    httpStatus: 200,
    body: {
      timestamp: `${at.replace('T', ' ')}:00`,
      data: {
        symbol, current_price: price, bid: null, ask: null, prev_day_close: price,
        options: Object.entries(marks).map(([option, x]) => ({ option, bid: +(x - 0.05).toFixed(2), ask: +(x + 0.05).toFixed(2) })),
      },
    },
  })
  await api('PUT', '/api/test-support/market-data/sources', {
    finnhubKeyPresent: true,
    finnhub: {},
    cboe: {
      ZEXA: chain('ZEXA', zexa, { ZEXA261120C00055000: 1, ZEXA270115C00055000: mark }),
      QRTV: chain('QRTV', 30, { QRTV270115C00040000: 2, QRTV261218P00020000: 0.4 }),
    },
  })
}

/** The 16:20 record of every trading day `from` ~ `to`. */
async function closes(from: string, to: string, zexa = 50): Promise<void> {
  for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.toISOString().slice(0, 10)
    if ([0, 6].includes(d.getUTCDay()) || HOLIDAYS.includes(day)) continue
    await sources(`${day}T16:15`, zexa, 1.5)
    await setBackendNow(nyInstant(`${day}T16:20`))
    const t = await api('POST', '/api/test-support/market-data/tick')
    if (t.ran !== true || t.trigger !== 'CLOSE') throw new Error(`close ${day} did not run: ${JSON.stringify(t)}`)
  }
}

const buy = (symbol: string, amount: string, at: string): Promise<unknown> =>
  api('POST', '/api/stock-trades', { type: 'BUY', symbol, shares: 100, amount, tradedAtLocal: at, note: null })

const closeOption = (
  action: 'BTC' | 'STC', symbol: string, expirationDate: string, strike: string, optionType: 'CALL' | 'PUT', netAmount: string, at: string,
): Promise<unknown> =>
  api('POST', '/api/option-trades/closes', {
    symbol, expirationDate, strike, optionType, action, contracts: 1, netAmount, tradedAtLocal: at, note: null,
  })

/** Clock to `at`, new quotes and a refresh through the API. */
async function refreshAt(at: string, zexa: number, mark: number): Promise<void> {
  await setBackendNow(nyInstant(at))
  await sources(at, zexa, mark)
  await api('POST', '/api/market-data/refresh')
}

async function scenarioG(): Promise<void> {
  const at = async (time: string, account: number, action: () => Promise<unknown>): Promise<void> => {
    await setBackendNow(nyInstant(`${time.slice(0, 10)}T10:05`))
    setApiAccount(account)
    await action()
    setApiAccount(1)
  }
  await setBackendNow(nyInstant('2026-10-05T10:05'))
  setApiAccount(null)
  await api('PUT', '/api/accounts/1', { name: JIA, brokerNote: null })
  await api('POST', '/api/accounts', { name: YI, brokerNote: null })
  await at('2026-10-05', 1, () => apiTransfer('DEPOSIT', '20000.00', '2026-10-05T10:00'))
  await at('2026-10-06', 1, () => buy('ZEXA', '5000.00', '2026-10-06T10:00'))
  await closes('2026-10-06', '2026-10-06')
  await at('2026-10-07', 1, () =>
    apiTrade({ action: 'STO', symbol: 'ZEXA', expiration: '2026-11-20', strike: '55', type: 'CALL', netAmount: '149.35', time: '2026-10-07T10:00' }))
  await closes('2026-10-07', '2026-10-19')
  await at('2026-10-20', 1, () => closeOption('BTC', 'ZEXA', '2026-11-20', '55', 'CALL', '50.65', '2026-10-20T10:00'))
  await closes('2026-10-20', '2026-11-30')
  await at('2026-12-01', 2, () => apiTransfer('DEPOSIT', '3000.00', '2026-12-01T10:00'))
  await closes('2026-12-01', '2026-12-01')
  await at('2026-12-02', 1, () =>
    apiTrade({ action: 'BTO', symbol: 'QRTV', expiration: EXP, strike: '40', type: 'CALL', netAmount: '200.65', time: '2026-12-02T10:00' }))
  await closes('2026-12-02', '2026-12-02')
  await at('2026-12-03', 2, () =>
    apiTrade({ action: 'STO', symbol: 'QRTV', expiration: '2026-12-18', strike: '20', type: 'PUT', netAmount: '60.00', time: '2026-12-03T10:00' }))
  await closes('2026-12-03', '2026-12-09')
  await at('2026-12-10', 1, () => closeOption('STC', 'QRTV', EXP, '40', 'CALL', '120.35', '2026-12-10T10:00'))
  await closes('2026-12-10', '2026-12-14')
  await at('2026-12-15', 1, () => apiTransfer('FEE', '25.00', '2026-12-15T10:00'))
  await closes('2026-12-15', '2026-12-15')
  await at('2026-12-16', 1, () =>
    apiTrade({ action: 'STO', symbol: 'ZEXA', expiration: EXP, strike: '55', type: 'CALL', netAmount: '149.35', time: '2026-12-16T10:00' }))
  await closes('2026-12-16', '2026-12-18')
  await setBackendNow(nyInstant('2026-12-18T17:35'))
  setApiAccount(2)
  await api('POST', '/api/option-trades/expirations', {
    symbol: 'QRTV', expirationDate: '2026-12-18', strike: '20', optionType: 'PUT', contracts: 1,
  })
  setApiAccount(1)
  await closes('2026-12-21', '2026-12-24')
  await closes('2026-12-28', '2026-12-28', 50.5)
  await refreshAt(NOW, 51, 1.6)
}

// ------------------------------------------------------------------------------------------------ page helpers

const PATHS = {
  '/api/pnl-summary': 'summary',
  '/api/account-value-history': 'history',
  '/api/statistics': 'statistics',
  '/api/statistics/expiration-weeks': 'weeks',
} as const
type Seen = (typeof PATHS)[keyof typeof PATHS]

/** Which report requests the page sends from now on. */
function track(page: Page): { all: Seen[]; take: () => Seen[] } {
  const all: Seen[] = []
  page.on('request', (r) => {
    const name = PATHS[new URL(r.url()).pathname as keyof typeof PATHS] as Seen | undefined
    if (name !== undefined) all.push(name)
  })
  return { all, take: () => [...new Set(all.splice(0))].sort() }
}

/** Opens `path` with backend and browser at `now`. */
async function go(page: Page, path: string, now = NOW): Promise<void> {
  await fixNow(page, nyInstant(now))
  await page.goto(path)
}

function param(page: Page, name: string): string | null {
  return new URL(page.url()).searchParams.get(name)
}

async function expectRange(page: Page, text: string): Promise<void> {
  await expect(id(page, 'stats-effective-range')).toHaveText(text)
}

const rangeButton = (page: Page): Locator => id(page, 'perf-range').locator('.ant-radio-button-wrapper-checked')

/** Only the content of `tab` is on the page. */
async function expectTab(page: Page, tab: AnalysisTab): Promise<void> {
  await expect(page.locator('[data-testid="pnl-analysis-tabs"] [role="tab"][aria-selected="true"]')).toContainText(
    { overview: '总览', realized: '已实现', trades: '交易分析' }[tab],
  )
  for (const [other, content] of Object.entries(TAB_CONTENT)) await expect(id(page, content)).toHaveCount(other === tab ? 1 : 0)
}

async function expectCards(page: Page, e: { total: string; net: string; cumulative: string; range: string }): Promise<void> {
  await expect(id(page, 'perf-total-value')).toHaveText(e.total)
  await expect(id(page, 'perf-net-invested')).toHaveText(e.net)
  await expect(id(page, 'perf-cumulative-pnl')).toHaveText(e.cumulative)
  await expect(id(page, 'perf-range-pnl')).toHaveText(e.range)
}

type CompositionRow = [label: string, realized: string, unrealized: string, total: string]
async function expectComposition(page: Page, rows: CompositionRow[]): Promise<void> {
  await expect
    .poll(() =>
      page.locator('[data-testid^="pnl-composition-row-"]').evaluateAll((trs) =>
        trs.map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim() ?? '')),
      ),
    )
    .toEqual(rows)
}

const COMPOSITION: CompositionRow[] = [
  ['期权', '+18.40', m('10.65'), '+7.75'],
  ['股票', '0.00', '+100.00', '+100.00'],
  ['扣除费用前', '+18.40', '+89.35', '+107.75'],
  ['费用', DASH, DASH, m('25.00')],
  ['合计', '+18.40', '+89.35', '+82.75'],
]

/** Table rows as "link count pnl". */
async function rows(page: Page, kind: 'month' | 'symbol'): Promise<string[]> {
  return id(page, `pnl-${kind}-row`).evaluateAll(
    (rs, p) => rs.map((r) => ['link', 'count', 'pnl'].map((c) => r.querySelector(`[data-testid="${p}-${c}"]`)?.textContent?.trim() ?? '').join(' ')),
    `pnl-${kind}`,
  )
}

/** The bars of 按月: `monthSeries` of the page's latest `pnl-summary` response. */
function trackMonths(page: Page): () => string[] {
  let latest: string[] = []
  page.on('response', async (r) => {
    if (new URL(r.url()).pathname !== '/api/pnl-summary' || !r.ok()) return
    // a response cut off by a navigation has no body
    const body = (await r.json().catch(() => null)) as { monthSeries: { month: string; realizedPnl: string }[] } | null
    if (body !== null) latest = body.monthSeries.map((x) => `${x.month} ${x.realizedPnl}`)
  })
  return () => latest
}

async function expectRealized(page: Page, count: string, total: string, months: string[], symbols: string[]): Promise<void> {
  await expect(id(page, 'pnl-total-count')).toHaveText(count)
  await expect(id(page, 'pnl-total')).toHaveText(total)
  await expect.poll(() => rows(page, 'month')).toEqual(months)
  await expect.poll(() => rows(page, 'symbol')).toEqual(symbols)
}

/** The figures of AC 3. */
async function expectTrades(page: Page): Promise<void> {
  for (const [key, value] of Object.entries({
    'win-loss-included': '2', 'win-loss-win-rate': '50.0%', 'win-loss-average-win': '+98.70', 'win-loss-average-loss': m('80.30'),
    'win-loss-ratio': '1.23', 'monthly-premium-total-received': '419.05', 'monthly-premium-total-paid': '251.30',
    'monthly-premium-total-net': '+167.75', 'endings-total-contracts': '2',
  })) {
    await expect(id(page, `stats-${key}`), key).toHaveText(value)
  }
  const close = id(page, 'stats-endings-row-CLOSE')
  await expect(id(close, 'stats-endings-type')).toHaveText('平仓')
  await expect(id(close, 'stats-endings-contracts')).toHaveText('2')
  await expect(id(close, 'stats-endings-percent')).toHaveText('100.0%')
}

async function switchTo(page: Page, accountId: number | 'all', name: string): Promise<void> {
  await id(page, 'account-switcher').click()
  await id(page, `account-option-${accountId}`).click()
  await expect(id(page, 'perf-account-name')).toHaveText(name)
}

/** 立即刷新 on the 持仓 page. */
async function refreshOnPositions(page: Page): Promise<void> {
  await id(page, 'nav-positions').click()
  const refreshed = page.waitForResponse((r) => r.url().includes('/api/market-data/refresh') && r.request().method() === 'POST')
  await id(page, 'market-data-refresh').click()
  expect((await refreshed).status()).toBe(200)
}

async function fail(page: Page, path: string): Promise<void> {
  await page.route((u) => u.pathname === path, (r) =>
    r.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path, timestamp: '2026-12-29T15:05:00Z', details: [],
      }),
    }),
  )
}

/** Full-page screenshot in the report; also as a file in the directory E2E_SHOTS, if set. */
async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(1_000) // drawing animation
  const dir = process.env.E2E_SHOTS
  const body = await page.screenshot({ fullPage: true, ...(dir ? { path: `${dir}/${name}.png` } : {}) })
  await test.info().attach(name, { body, contentType: 'image/png' })
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-069 盈亏分析页', () => {
  test('AC1: 菜单一项，默认总览和"全部"；四张卡片、组成表（费用两行）、说明；只请求总览的数据', async ({ page }) => {
    await scenarioG()
    await go(page, '/')
    const seen = track(page)
    for (const old of ['nav-pnl-summary', 'nav-statistics', 'nav-performance']) await expect(id(page, old)).toHaveCount(0)
    await expect(id(page, 'nav-pnl-analysis')).toHaveText('盈亏分析')
    await id(page, 'nav-pnl-analysis').click()
    await expectTab(page, 'overview')
    await expect(id(page, 'pnl-analysis-page')).toContainText('盈亏分析')
    await expect(page.locator('[data-testid^="pnl-tab-"]')).toHaveText(['总览', '已实现', '交易分析'])
    await expect(id(page, 'perf-range').locator('.ant-radio-button-wrapper')).toHaveText(['近 1 个月', '近 3 个月', '今年', '近 12 个月', '全部', '自定义'])
    await expect(rangeButton(page)).toHaveText('全部')
    await expect(id(page, 'perf-header')).toHaveText(/^账户 测试甲\s*· 截至 2026-12-29（美东）\s*· 范围 全部时间$/)

    await expectCards(page, { total: '20,042.75', net: '20,000.00', cumulative: '+82.75', range: '+42.75' })
    await expect(id(page, 'perf-total-value-note')).toHaveText('2026-12-28 收盘')
    await expect(id(page, 'perf-net-invested-note')).toHaveText('2026-12-28 收盘')
    await expect(id(page, 'perf-cumulative-pnl-note')).toHaveText('从第一条记录起，按行情 2026-12-29 10:05')
    await expect(id(page, 'perf-cards-note')).toHaveText(CARDS_NOTE)
    await expect(id(page, 'pnl-composition-table').locator('th')).toHaveText(['', '已实现', '未实现', '合计'])
    await expectComposition(page, COMPOSITION)
    await expect(id(page, 'pnl-unrealized-quote-time')).toHaveText('2026-12-29 10:05')
    await expect(id(page, 'pnl-account-fees-line')).toHaveCount(0)
    for (const chart of ['perf-value-chart', 'perf-pnl-chart']) await expect(id(page, chart).locator('canvas').first()).toBeVisible()
    await expect(id(page, 'perf-issues-toggle')).toHaveCount(0) // every trading day has a record
    expect(seen.take()).toEqual(['history', 'summary'])
    await shot(page, 'overview')
  })

  test('AC2: 已实现 2 笔 +18.40，按月图含 11 月 0.00、表只有两行，按标的从高到低；没有未实现和费用；点 2026-12 → 已平仓 12-01 ~ 12-31', async ({ page }) => {
    await scenarioG()
    const seen = track(page)
    await fixNow(page, nyInstant(NOW))
    const drawn = trackMonths(page)
    await page.goto('/pnl-analysis?tab=realized')
    await expect.poll(drawn).toEqual(['2026-10 98.70', '2026-11 0.00', '2026-12 -80.30'])
    await expectTab(page, 'realized')
    await expectRealized(page, '2', '+18.40', [`2026-12 1 ${m('80.30')}`, '2026-10 1 +98.70'], ['ZEXA 1 +98.70', `QRTV 1 ${m('80.30')}`])
    for (const chart of ['stats-monthly-realized', 'stats-by-symbol']) await expect(id(page, chart).locator('canvas').first()).toBeVisible()
    // each block: the chart above its table
    for (const [card, chart, row] of [['pnl-by-month', 'stats-monthly-realized', 'pnl-month-row'], ['pnl-by-symbol', 'stats-by-symbol', 'pnl-symbol-row']] as const) {
      const above = (await id(id(page, card), chart).boundingBox())!
      const below = (await id(id(page, card), row).first().boundingBox())!
      expect(above.y + above.height, card).toBeLessThanOrEqual(below.y + 1)
    }
    const content = id(page, 'pnl-page')
    await expect(id(content, 'pnl-composition-table')).toHaveCount(0)
    await expect(id(content, 'pnl-account-fees')).toHaveCount(0)
    for (const amount of ['25.00', '10.65', '89.35', '累计']) await expect(content).not.toContainText(amount)
    await expect(id(page, 'pnl-note')).toContainText('账户费用、股息和利息（见总览）')
    expect(seen.take()).toEqual(['summary'])
    await shot(page, 'realized')

    await id(page, 'pnl-month-link').filter({ hasText: '2026-12' }).click()
    await expect(page).toHaveURL(/\/closed\?/)
    expect([param(page, 'startDate'), param(page, 'endDate')]).toEqual(['2026-12-01', '2026-12-31'])
    await expect(id(page, 'closed-pnl-total')).toHaveText(m('80.30'))
  })

  test('AC3: 交易分析：胜负、净权利金、结束方式；没有按标的、每月已实现、到期周；说明用新规则；切换 tab 各自请求', async ({ page }) => {
    await scenarioG()
    await go(page, '/pnl-analysis')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+82.75')
    const seen = track(page)
    await gotoTab(page, 'trades')
    await expectTab(page, 'trades')
    await expectTrades(page)
    expect(seen.take()).toEqual(['statistics'])
    for (const gone of ['stats-by-symbol', 'stats-monthly-realized', 'stats-expiration-weeks']) await expect(id(page, gone)).toHaveCount(0)
    const note = id(page, 'stats-win-loss-note')
    await expect(note).toContainText('指派 / 行权的期权行按盈亏正负计入')
    await expect(note).not.toContainText('不计入胜负')
    await shot(page, 'trades')
  })

  test('AC4: 总览 12-10 ~ 12-28 拆分 +24.35，累计不变；已实现同一范围 1 笔，QRTV 链接带日期；刷新保持，后退回到总览', async ({ page }) => {
    await scenarioG()
    await go(page, '/')
    await id(page, 'nav-pnl-analysis').click()
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+82.75')
    await pickCustomRange(page, '2026-12-10', '2026-12-28')
    await expect(id(page, 'perf-range-pnl')).toHaveText('+24.35')
    await id(page, 'perf-range-pnl').click()
    const overview = async (): Promise<void> => {
      await expectTab(page, 'overview')
      await expectCards(page, { total: '20,042.75', net: '20,000.00', cumulative: '+82.75', range: '+24.35' })
      await expectComposition(page, COMPOSITION)
      const source = (key: string, cell: string): Locator => id(id(page, `perf-breakdown-source-row-${key}`), `perf-breakdown-${cell}`)
      await expect(source('stock', 'pnl')).toHaveText('+50.00')
      await expect(source('option', 'realized')).toHaveText('0.00')
      await expect(source('option', 'pnl')).toHaveText(m('0.65'))
      await expect(source('account-fees', 'pnl')).toHaveText(m('25.00'))
      await expect(source('total', 'pnl')).toHaveText('+24.35')
      await expect(id(page, 'perf-breakdown-realized-tab-note')).toContainText('拆分不含期初日当天的记录')
      await expectRange(page, '2026-12-10 ~ 2026-12-28')
    }
    await overview()

    await gotoTab(page, 'realized')
    const realized = async (): Promise<void> => {
      await expectTab(page, 'realized')
      await expectRange(page, '2026-12-10 ~ 2026-12-28')
      await expect(rangeButton(page)).toHaveText('自定义')
      await expect(id(page, 'perf-start-date')).toHaveValue('2026-12-10')
      await expect(id(page, 'perf-end-date')).toHaveValue('2026-12-28')
      await expectRealized(page, '1', m('80.30'), [`2026-12 1 ${m('80.30')}`], [`QRTV 1 ${m('80.30')}`])
    }
    await realized()
    await page.reload()
    await realized()
    await id(page, 'pnl-symbol-link').filter({ hasText: 'QRTV' }).click()
    await expect(page).toHaveURL(/\/closed\?/)
    expect([param(page, 'symbol'), param(page, 'startDate'), param(page, 'endDate')]).toEqual(['QRTV', '2026-12-10', '2026-12-28'])
    await expect(id(page, 'closed-pnl-total')).toHaveText(m('80.30'))

    await page.goBack()
    await realized()
    await page.goBack()
    await overview()
    await page.reload()
    await overview()
    // the custom range was one step, the range before it is 全部
    await page.goBack()
    await expect(rangeButton(page)).toHaveText('全部')
    await expect(id(page, 'perf-range-pnl')).toHaveText('+42.75')
    await page.goForward()
    await overview()
  })

  test('AC5: 12-15 ~ 12-28：区间 +49.35，拆分没有费用行，另有"所选范围内的账户费用 −25.00"；12-16 起没有这一行', async ({ page }) => {
    await scenarioG()
    await go(page, '/pnl-analysis')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+82.75')
    await pickCustomRange(page, '2026-12-15', '2026-12-28')
    await expectCards(page, { total: '20,042.75', net: '20,000.00', cumulative: '+82.75', range: '+49.35' })
    await id(page, 'perf-breakdown-toggle').click()
    await expect(page.locator('[data-testid^="perf-breakdown-source-row-"] td:first-child')).toHaveText(['股票', '期权', '合计'])
    await expect(id(page, 'pnl-account-fees-line')).toHaveText(`所选范围内的账户费用 ${m('25.00')}`)
    await expectComposition(page, COMPOSITION)

    await pickCustomRange(page, '2026-12-16', '2026-12-28')
    await expectRange(page, '2026-12-16 ~ 2026-12-28')
    await expectComposition(page, COMPOSITION)
    await expect(id(page, 'pnl-account-fees-line')).toHaveCount(0)
  })

  test('AC6: 近 12 个月三个 tab 起止相同、12 个月；只填开始 12-01；开始晚于结束报错且不请求；范围都在地址栏', async ({ page }) => {
    await scenarioG()
    const drawn = trackMonths(page)
    await go(page, '/pnl-analysis')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+82.75')
    await id(page, 'perf-range-LAST_12_MONTHS').click()
    const year = '2026-01-01 ~ 2026-12-29'
    await expectRange(page, year)
    await expectCards(page, { total: '20,042.75', net: '20,000.00', cumulative: '+82.75', range: '+42.75' })
    expect(param(page, 'range')).toBe('LAST_12_MONTHS')
    await gotoTab(page, 'trades')
    await expectRange(page, year)
    await expectTrades(page)
    await gotoTab(page, 'realized')
    await expect.poll(drawn).toEqual([
      ...['01', '02', '03', '04', '05', '06', '07', '08', '09'].map((x) => `2026-${x} 0.00`), '2026-10 98.70', '2026-11 0.00', '2026-12 -80.30',
    ])
    await expectRange(page, year)
    await expect.poll(() => rows(page, 'month')).toEqual([`2026-12 1 ${m('80.30')}`, '2026-10 1 +98.70'])

    await pickCustomRange(page, '2026-12-01', '')
    await expectRealized(page, '1', m('80.30'), [`2026-12 1 ${m('80.30')}`], [`QRTV 1 ${m('80.30')}`])
    expect([param(page, 'range'), param(page, 'startDate'), param(page, 'endDate')]).toEqual(['CUSTOM', '2026-12-01', null])
    const since = '2026-12-01 ~ 2026-12-29'
    await expectRange(page, since)
    await gotoTab(page, 'trades')
    await expect(id(page, 'stats-win-loss-included')).toHaveText('1')
    await expectRange(page, since)
    await gotoTab(page, 'overview')
    await expect(id(page, 'perf-total-value')).toHaveText('20,042.75')
    await expectRange(page, since)

    const seen = track(page)
    await pickCustomRange(page, '2026-12-28', '2026-12-10')
    await expect(id(page, 'perf-end-date-error')).toHaveText('开始日期不能晚于结束日期')
    await expect(id(page, 'perf-invalid')).toBeVisible()
    for (const tab of ['realized', 'trades', 'overview']) {
      await id(page, `pnl-tab-${tab}`).click()
      await expect(id(page, 'perf-end-date-error')).toBeVisible()
    }
    await pickCustomRange(page, '', '')
    await expect(id(page, 'perf-start-date-error')).toBeVisible()
    await page.waitForTimeout(500)
    expect(seen.all).toEqual([])
    await id(page, 'perf-range-ALL').click()
    await expect(id(page, 'perf-range-pnl')).toHaveText('+42.75')
  })

  test('规则 3 / BUG-012: 连续快速点击：范围 → tab、tab → 范围、菜单 → tab，后一次点击不能撤销前一次', async ({ page }) => {
    await scenarioG()
    // two clicks before the page has rendered the first one (on a slow page this lasts some 300 ms)
    const clickBoth = (first: string, second: string): Promise<void> =>
      page.evaluate((ids) => {
        for (const x of ids) document.querySelector<HTMLElement>(`[data-testid="${x}"]`)!.click()
      }, [first, second])
    for (const [first, second, tab] of [
      ['perf-range-ALL', 'pnl-tab-realized', 'realized'],
      ['pnl-tab-realized', 'perf-range-ALL', 'realized'],
      ['nav-pnl-analysis', 'pnl-tab-realized', 'realized'],
    ] as const) {
      const where = `${first} → ${second}`
      await go(page, '/pnl-analysis?tab=overview&range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28')
      await expect(id(page, 'perf-range-pnl')).toHaveText('+24.35')
      await clickBoth(first, second)
      await expect.soft(id(page, TAB_CONTENT[tab]), where).toBeVisible()
      await expect.soft(id(page, 'stats-effective-range'), where).toHaveText('全部时间')
      if (await id(page, 'pnl-page').isVisible()) await expect.soft(id(page, 'pnl-total-line'), where).toHaveText('共 2 笔，已实现盈亏合计 +18.40')
    }
  })

  test('BUG-012: CPU 慢 4 倍，间隔 0 ~ 300 ms 连点两次，两次都生效', async ({ page }) => {
    await scenarioG()
    const cdp = await page.context().newCDPSession(page)
    for (const [first, second] of [
      ['perf-range-ALL', 'pnl-tab-realized'], ['pnl-tab-realized', 'perf-range-ALL'], ['nav-pnl-analysis', 'pnl-tab-realized'],
    ] as const) {
      for (const gap of [0, 50, 150, 300]) {
        const where = `${first} → ${second}, ${gap} ms`
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
        await go(page, '/pnl-analysis?tab=overview&range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28')
        await expect(id(page, 'perf-range-pnl')).toHaveText('+24.35')
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
        await page.evaluate(async ([one, two, wait]) => {
          const click = (x: string): void => document.querySelector<HTMLElement>(`[data-testid="${x}"]`)!.click()
          click(one)
          await new Promise((r) => setTimeout(r, wait))
          click(two)
        }, [first, second, gap] as const)
        await expect.soft(id(page, 'stats-effective-range'), where).toHaveText('全部时间')
        await expect.soft(id(page, 'pnl-total-line'), where).toHaveText('共 2 笔，已实现盈亏合计 +18.40')
      }
    }
  })

  test('BUG-012: 点范围后马上点"自定义"：范围和数字是刚选的范围；再点一次"自定义"打开日期表单', async ({ page }) => {
    await scenarioG()
    await go(page, '/pnl-analysis?tab=realized&range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28')
    await expect(id(page, 'pnl-total-line')).toHaveText(`共 1 笔，已实现盈亏合计 ${m('80.30')}`)
    await page.evaluate(() => {
      for (const x of ['ALL', 'CUSTOM']) document.querySelector<HTMLElement>(`[data-testid="perf-range-${x}"]`)!.click()
    })
    await expect(id(page, 'stats-effective-range')).toHaveText('全部时间')
    await expect(id(page, 'pnl-total-line')).toHaveText('共 2 笔，已实现盈亏合计 +18.40')
    expect(param(page, 'range')).toBe('ALL')
    await id(page, 'perf-range-CUSTOM').click()
    await expect(id(page, 'perf-custom-form')).toBeVisible()
    await expect(id(page, 'pnl-total-line')).toHaveText('共 2 笔，已实现盈亏合计 +18.40')
  })

  test('规则 3: 每次换范围、换 tab 只加一条历史记录，重复点不加；后退逐步还原', async ({ page }) => {
    await scenarioG()
    await go(page, '/pnl-analysis')
    await expect(id(page, 'perf-range-pnl')).toHaveText('+42.75')
    const length = (): Promise<number> => page.evaluate(() => history.length)
    const start = await length()
    const state = async (tab: AnalysisTab, range: string): Promise<void> => {
      await expect(id(page, TAB_CONTENT[tab])).toBeVisible()
      await expect.poll(() => [param(page, 'tab') ?? 'overview', param(page, 'range') ?? 'ALL']).toEqual([tab, range])
    }
    const steps: [string, AnalysisTab, string][] = [
      ['perf-range-THIS_YEAR', 'overview', 'THIS_YEAR'],
      ['pnl-tab-realized', 'realized', 'THIS_YEAR'],
      ['perf-range-LAST_3_MONTHS', 'realized', 'LAST_3_MONTHS'],
      ['pnl-tab-trades', 'trades', 'LAST_3_MONTHS'],
    ]
    for (const [i, [target, tab, range]] of steps.entries()) {
      for (let click = 0; click < 3; click++) {
        await id(page, target).click()
        await state(tab, range)
        expect(await length(), `${target}, click ${click + 1}`).toBe(start + i + 1)
      }
    }
    for (const [, tab, range] of steps.slice(0, -1).reverse()) {
      await page.goBack()
      await state(tab, range)
    }
    await page.goBack()
    await state('overview', 'ALL')
    await expect(id(page, 'perf-range-pnl')).toHaveText('+42.75')
  })

  test('键盘：方向键 + Enter 切换 tab，方向键切换范围，各加一条历史记录', async ({ page }) => {
    await scenarioG()
    await go(page, '/pnl-analysis')
    await expect(id(page, 'perf-range-pnl')).toHaveText('+42.75')
    const length = (): Promise<number> => page.evaluate(() => history.length)
    const start = await length()
    await page.getByRole('tab', { name: '总览' }).focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(id(page, 'pnl-page')).toBeVisible()
    expect(param(page, 'tab')).toBe('realized')
    expect(await length()).toBe(start + 1)
    await page.getByRole('radio', { name: '全部', exact: true }).focus()
    await page.keyboard.press('ArrowLeft')
    await expect.poll(() => param(page, 'range')).toBe('LAST_12_MONTHS')
    await expect(id(page, 'stats-effective-range')).toHaveText('2026-01-01 ~ 2026-12-29')
    expect(param(page, 'tab')).toBe('realized')
    expect(await length()).toBe(start + 2)
  })

  test('规则 2 / 边界：无效的 tab → 总览；无效的范围、日期 → 报错且不查询', async ({ page }) => {
    await scenarioG()
    await go(page, '/pnl-analysis?tab=nothing')
    await expectTab(page, 'overview')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+82.75')
    const seen = track(page)
    for (const [search, error] of [
      ['?range=NOTHING', 'perf-range-error'],
      ['?range=all', 'perf-range-error'], // names are case-sensitive
      ['?tab=realized&range=CUSTOM&startDate=2026-13', 'perf-start-date-error'],
      ['?tab=trades&range=CUSTOM&endDate=yesterday', 'perf-end-date-error'],
      ['?tab=trades&range=CUSTOM', 'perf-start-date-error'],
    ] as const) {
      await page.goto(`/pnl-analysis${search}`)
      await expect(id(page, error), search).toBeVisible()
      await expect(id(page, 'perf-invalid'), search).toBeVisible()
    }
    await page.waitForTimeout(500)
    expect(seen.all).toEqual([])
    // dates left in the address of a preset are ignored
    await page.goto('/pnl-analysis?tab=realized&range=THIS_YEAR&startDate=oops&endDate=2026-01-01')
    await expect(id(page, 'pnl-total')).toHaveText('+18.40')
    await expectRange(page, '2026-01-01 ~ 2026-12-29')
    await expect(id(page, 'perf-invalid')).toHaveCount(0)
  })

  test('AC7: 旧网址跳转：只填开始的 /pnl-summary、/statistics 今年和不带参数、/performance 带拆分；首页链接；后退不会卡在旧网址', async ({ page }) => {
    await scenarioG()
    await go(page, '/pnl-summary?startDate=2026-12-01')
    await expect(page).toHaveURL(/\/pnl-analysis\?/)
    await expectTab(page, 'realized')
    await expectRealized(page, '1', m('80.30'), [`2026-12 1 ${m('80.30')}`], [`QRTV 1 ${m('80.30')}`])
    await expectRange(page, '2026-12-01 ~ 2026-12-29')
    expect([param(page, 'range'), param(page, 'startDate'), param(page, 'endDate')]).toEqual(['CUSTOM', '2026-12-01', null])

    await page.goto('/pnl-summary?endDate=2026-12-09')
    await expectTab(page, 'realized')
    await expectRealized(page, '1', '+98.70', ['2026-10 1 +98.70'], ['ZEXA 1 +98.70'])
    expect([param(page, 'startDate'), param(page, 'endDate')]).toEqual([null, '2026-12-09'])

    await page.goto('/statistics?range=THIS_YEAR')
    await expectTab(page, 'trades')
    await expect(rangeButton(page)).toHaveText('今年')
    await expectRange(page, '2026-01-01 ~ 2026-12-29')
    await expectTrades(page)

    await page.goto('/performance?range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28&breakdown=1')
    await expectTab(page, 'overview')
    await expect(id(page, 'perf-breakdown')).toBeVisible()
    await expect(id(id(page, 'perf-breakdown-source-row-total'), 'perf-breakdown-pnl')).toHaveText('+24.35')
    await expectRange(page, '2026-12-10 ~ 2026-12-28')

    for (const [path, tab] of [['/statistics', 'trades'], ['/pnl-summary', 'realized'], ['/performance', 'overview']] as const) {
      await page.goto(path)
      await expect(page).toHaveURL(/\/pnl-analysis\?/)
      await expectTab(page, tab)
      await expect(rangeButton(page)).toHaveText('全部')
      await expectRange(page, '全部时间')
    }
    await expect(id(page, 'perf-breakdown')).toHaveCount(0)

    await page.goto('/')
    await expect(id(page, 'dashboard-pnl-link')).toHaveText('盈亏分析')
    await id(page, 'dashboard-pnl-link').click()
    await expectTab(page, 'realized')
    await expect(rangeButton(page)).toHaveText('全部')
    await expect(id(page, 'pnl-total')).toHaveText('+18.40')
    await page.goBack()
    await expect(id(page, 'dashboard-pnl-card')).toBeVisible()
    // the redirect replaces the old address in the history
    await page.goto('/statistics')
    await expectTab(page, 'trades')
    await page.goBack()
    await expect(id(page, 'dashboard-pnl-card')).toBeVisible()
  })

  test('AC8: 全部账户：总览 +142.75、已实现 3 笔 +78.40 且有 2026-11 0.00；交易分析的提示和按钮，点测试甲后仍在该 tab、范围不变', async ({ page }) => {
    await scenarioG()
    const drawn = trackMonths(page)
    await go(page, '/pnl-analysis')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+82.75')
    await switchTo(page, 'all', '全部账户')
    await expectCards(page, { total: '23,102.75', net: '23,000.00', cumulative: '+142.75', range: '+102.75' })
    await expectComposition(page, [
      ['期权', '+78.40', m('10.65'), '+67.75'],
      ['股票', '0.00', '+100.00', '+100.00'],
      ['扣除费用前', '+78.40', '+89.35', '+167.75'],
      ['费用', DASH, DASH, m('25.00')],
      ['合计', '+78.40', '+89.35', '+142.75'],
    ])
    await gotoTab(page, 'realized')
    await expect.poll(drawn).toEqual(['2026-10 98.70', '2026-11 0.00', '2026-12 -20.30'])
    await expectRealized(page, '3', '+78.40', [`2026-12 2 ${m('20.30')}`, '2026-10 1 +98.70'], ['ZEXA 1 +98.70', `QRTV 2 ${m('20.30')}`])

    await id(page, 'perf-range-THIS_YEAR').click()
    await expectRange(page, '2026-01-01 ~ 2026-12-29')
    const seen = track(page)
    await id(page, 'pnl-tab-trades').click()
    await expect(id(page, 'all-accounts-placeholder-message')).toHaveText('交易分析需要选择一个账户')
    await expect(page.locator('[data-testid^="all-accounts-placeholder-account-"]')).toHaveText([JIA, YI])
    expect(seen.all).toEqual([])
    await id(page, 'all-accounts-placeholder-account-1').click()
    await expect(id(page, 'perf-account-name')).toHaveText(JIA)
    await expectTab(page, 'trades')
    await expect(rangeButton(page)).toHaveText('今年')
    await expectTrades(page)

    // 测试乙 has no fee: neither 扣除费用前 nor 费用
    await gotoTab(page, 'overview')
    await switchTo(page, 2, YI)
    await expectComposition(page, [['期权', '+60.00', '0.00', '+60.00'], ['股票', '0.00', '0.00', '0.00'], ['合计', '+60.00', '0.00', '+60.00']])
  })

  test('AC9: 持仓页"当前持仓按到期周"默认收起；展开后 01-11 ~ 01-17；不受到期筛选影响；全部账户提示；加载失败不影响持仓表', async ({ page }) => {
    await scenarioG()
    await go(page, '/positions')
    const seen = track(page)
    const toggle = id(page, 'stats-expiration-weeks-toggle')
    await expect(toggle).toHaveText('当前持仓按到期周')
    await expect(id(page, 'stats-expiration-weeks-table')).toHaveCount(0)
    expect(seen.all).toEqual([])
    await toggle.click()
    const weeks = async (): Promise<void> => {
      const row = id(page, 'stats-week-row-2027-01-11')
      await expect(row.locator('td')).toHaveText(['01-11 ~ 01-17', '1', '1', '0.00'])
      await expect(page.locator('[data-testid^="stats-week-row-"]')).toHaveCount(1)
      await expect(id(page, 'stats-expiration-weeks-total-positions')).toHaveText('1')
      await expect(id(page, 'stats-expiration-weeks-total-contracts')).toHaveText('1')
      await expect(id(page, 'stats-expiration-weeks-total-frozen')).toHaveText('0.00')
    }
    await weeks()
    await shot(page, 'positions')
    const options = id(page, 'positions-expiry-filter').locator('[data-testid^="positions-expiry-filter-"]')
    for (let i = 0; i < (await options.count()); i++) {
      await options.nth(i).click()
      await weeks()
    }

    await page.goto('/positions')
    await fail(page, '/api/statistics/expiration-weeks')
    await toggle.click()
    await expect(id(page, 'stats-expiration-weeks-error')).toBeVisible({ timeout: 30_000 })
    await expect(id(page, 'position-row')).toHaveCount(1)
    await page.unrouteAll()
    await id(page, 'stats-expiration-weeks-retry').click()
    await weeks()

    await id(page, 'account-switcher').click()
    await id(page, 'account-option-all').click()
    await expect(id(page, 'account-switcher')).toHaveAttribute('data-all-accounts', 'true')
    if (!(await id(page, 'stats-expiration-weeks-needs-account').isVisible())) await toggle.click()
    await expect(id(page, 'stats-expiration-weeks-needs-account')).toHaveText('选择一个账户后查看')
  })

  test('AC10: 刷新行情后 55C 1.50 → 累计 +92.75、10:20，总值、区间盈亏、每日数据不变，不用重新加载页面', async ({ page }) => {
    await scenarioG()
    await go(page, '/pnl-analysis')
    await expectCards(page, { total: '20,042.75', net: '20,000.00', cumulative: '+82.75', range: '+42.75' })
    const days = async (): Promise<string[]> => {
      const table = id(page, 'perf-days-table')
      if (!(await table.isVisible())) await id(page, 'perf-days-toggle').click()
      await expect(table).toBeVisible()
      return table.locator('[data-testid^="perf-day-row-"]').allTextContents()
    }
    const before = await days()
    expect(before.length).toBeGreaterThan(0)
    await page.evaluate(() => {
      ;(window as unknown as { __noReload: boolean }).__noReload = true
    })

    await fixNow(page, nyInstant('2026-12-29T10:20'))
    await sources('2026-12-29T10:20', 51, 1.5)
    await refreshOnPositions(page)
    await navAnalysis(page, 'overview')
    await expectCards(page, { total: '20,042.75', net: '20,000.00', cumulative: '+92.75', range: '+42.75' })
    await expect(id(page, 'perf-cumulative-pnl-note')).toHaveText('从第一条记录起，按行情 2026-12-29 10:20')
    await expect(id(page, 'pnl-combined-total')).toHaveText('+92.75')
    await expect(id(page, 'pnl-unrealized-option')).toHaveText(m('0.65'))
    expect(await days()).toEqual(before)
    await gotoTab(page, 'realized')
    await expect(id(page, 'pnl-total')).toHaveText('+18.40')
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
  })

  test('总览两部分各自报错和重试；每个 tab 的错误不影响其它 tab', async ({ page }) => {
    await scenarioG()
    await fail(page, '/api/pnl-summary')
    await go(page, '/pnl-analysis')
    await expect(id(page, 'pnl-error')).toBeVisible({ timeout: 30_000 })
    await expect(id(page, 'perf-error')).toHaveCount(0)
    await expect(id(page, 'perf-total-value')).toHaveText('20,042.75')
    await expect(id(page, 'perf-range-pnl')).toHaveText('+42.75')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText(DASH)
    await gotoTab(page, 'trades')
    await expectTrades(page)
    await gotoTab(page, 'overview')
    await expect(id(page, 'pnl-error')).toBeVisible({ timeout: 30_000 })
    await page.unrouteAll()
    await id(page, 'pnl-retry').click()
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+82.75')
    await expect(id(page, 'pnl-error')).toHaveCount(0)

    await fail(page, '/api/account-value-history')
    await page.reload()
    await expect(id(page, 'perf-error')).toBeVisible({ timeout: 30_000 })
    await expect(id(page, 'pnl-error')).toHaveCount(0)
    await expect(id(page, 'perf-total-value')).toHaveText(DASH)
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+82.75')
    await expectComposition(page, COMPOSITION)
    await page.unrouteAll()
    await id(page, 'perf-retry').click()
    await expectCards(page, { total: '20,042.75', net: '20,000.00', cumulative: '+82.75', range: '+42.75' })
  })

  test('边界：范围只有周末 12-26 ~ 12-27：收盘卡片为 —，"所选范围内没有总值"，累计盈亏和组成表照常', async ({ page }) => {
    await scenarioG()
    await go(page, '/pnl-analysis?range=CUSTOM&startDate=2026-12-26&endDate=2026-12-27')
    await expect(id(page, 'perf-no-value-in-range')).toHaveText('所选范围内没有总值')
    await expect(id(page, 'perf-empty')).toHaveCount(0)
    await expectCards(page, { total: DASH, net: DASH, cumulative: '+82.75', range: DASH })
    await expect(id(page, 'pnl-combined-total')).toHaveText('+82.75')
  })

  test('边界：没有任何记录；第一天收盘前有持仓无报价；今天的入金不改变累计盈亏；没有平仓记录', async ({ page }) => {
    await go(page, '/pnl-analysis', '2026-12-14T09:00')
    await expectCards(page, { total: DASH, net: DASH, cumulative: '0.00', range: DASH })
    await expect(id(page, 'perf-cumulative-pnl-note')).toHaveText(`从第一条记录起，按行情 ${DASH}`)
    await expect(id(page, 'perf-empty')).toHaveText(EMPTY_CLOSE)
    await expectComposition(page, [['期权', '0.00', '0.00', '0.00'], ['股票', '0.00', '0.00', '0.00'], ['合计', '0.00', '0.00', '0.00']])
    await gotoTab(page, 'realized')
    await expect(id(page, 'pnl-empty')).toHaveText(EMPTY_REALIZED)
    await expect(id(page, 'pnl-total')).toHaveText('0.00')
    await gotoTab(page, 'trades')
    await expect(id(page, 'stats-win-loss-empty')).toBeVisible()

    // ZEXA quoted, MNOX not: 200.00 of ZEXA, one position left out
    await setBackendNow(nyInstant('2026-12-14T10:05'))
    await apiTransfer('DEPOSIT', '20000.00', '2026-12-14T09:40')
    await buy('ZEXA', '4900.00', '2026-12-14T10:00')
    await buy('MNOX', '1000.00', '2026-12-14T10:01')
    await refreshAt('2026-12-14T10:10', 51, 1.5)
    const opened = async (): Promise<void> => {
      await go(page, '/pnl-analysis', '2026-12-14T10:20')
      await expectCards(page, { total: DASH, net: DASH, cumulative: '+200.00', range: DASH })
      for (const label of ['perf-cumulative-pnl-excluded', 'pnl-unrealized-excluded']) await expect(id(page, label)).toHaveText('1 个持仓无报价，未计入')
      await expect(id(page, 'perf-empty')).toHaveText(EMPTY_CLOSE)
    }
    await opened()
    await apiTransfer('DEPOSIT', '700.00', '2026-12-14T10:15')
    await opened()
  })
})

test.describe('FEAT-069 手机宽度 375px', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true })

  test('三个 tab 和持仓页都不撑宽页面：卡片上下排列，范围按钮换行，宽表在自己的区域内滚动', async ({ page }) => {
    await scenarioG()
    await go(page, '/pnl-analysis')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+82.75')
    const noPageScroll = async (where: string): Promise<void> => {
      const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth] as const)
      expect(scroll, `${where}: page width`).toBeLessThanOrEqual(client)
    }
    /** Every table is inside the screen, or inside a wrapper that is and scrolls. */
    const tablesInside = async (where: string, content: Locator): Promise<void> => {
      const outside = await content.locator('table:visible').evaluateAll((tables) =>
        tables.flatMap((table) => {
          // antd's fixed header is a table of its own, moved along with the body; the body is checked
          if (table.parentElement?.matches('.ant-table-header') && table.parentElement.parentElement?.querySelector('.ant-table-body')) return []
          for (let e: Element | null = table; e !== null; e = e.parentElement) {
            const scrolls = ['auto', 'scroll'].includes(getComputedStyle(e).overflowX)
            const box = e.getBoundingClientRect()
            if (box.right <= window.innerWidth + 1 && (e === table || scrolls)) return []
          }
          return [table.textContent?.slice(0, 40) ?? '']
        }),
      )
      expect(outside, where).toEqual([])
    }
    const cards = await Promise.all(
      ['perf-total-value-card', 'perf-net-invested-card', 'perf-cumulative-pnl-card', 'perf-range-pnl-card'].map((c) => id(page, c).boundingBox()),
    )
    for (let i = 1; i < cards.length; i++) expect(cards[i]!.y).toBeGreaterThanOrEqual(cards[i - 1]!.y + cards[i - 1]!.height)
    const buttons = await id(page, 'perf-range').locator('.ant-radio-button-wrapper').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((b) => ({ top: b.top, right: b.right })))
    expect(new Set(buttons.map((b) => b.top)).size, 'the range buttons wrap').toBeGreaterThan(1)
    for (const b of buttons) expect(b.right).toBeLessThanOrEqual(375)

    await id(page, 'perf-breakdown-toggle').tap()
    await expect(id(page, 'perf-breakdown')).toBeVisible()
    await id(page, 'perf-days-toggle').tap()
    await expect(id(page, 'perf-days-table')).toBeVisible()
    await noPageScroll('总览')
    await tablesInside('总览', id(page, 'performance-page'))
    await shot(page, '375-overview')

    await id(page, 'perf-range-CUSTOM').tap()
    await expect(id(page, 'perf-custom-form')).toBeVisible()
    await noPageScroll('自定义')

    await gotoTab(page, 'realized')
    await expect(id(page, 'stats-by-symbol').locator('canvas').first()).toBeVisible()
    const month = (await id(page, 'pnl-by-month').boundingBox())!
    expect((await id(page, 'pnl-by-symbol').boundingBox())!.y, 'one block under the other').toBeGreaterThanOrEqual(month.y + month.height)
    await noPageScroll('已实现')
    await tablesInside('已实现', id(page, 'pnl-page'))
    await shot(page, '375-realized')

    await gotoTab(page, 'trades')
    await expectTrades(page)
    await noPageScroll('交易分析')
    await tablesInside('交易分析', id(page, 'statistics-page'))
    // the last column 净额 can be reached, its title moves along
    const premium = id(page, 'stats-monthly-premium')
    await premium.locator('.ant-table-body').evaluate((e) => { e.scrollLeft = e.scrollWidth })
    const area = (await premium.boundingBox())!
    for (const last of [premium.locator('.ant-table-header th', { hasText: '净额' }), id(id(page, 'stats-monthly-premium-row-2026-10'), 'stats-monthly-premium-net')]) {
      await expect(async () => {
        const box = (await last.boundingBox())!
        expect(box.x).toBeGreaterThanOrEqual(area.x)
        expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width)
      }).toPass({ timeout: 5_000 })
    }
    await shot(page, '375-trades')

    // the new block of the 持仓 page does not make it wider than it was
    await page.goto('/positions')
    await expect(id(page, 'position-row')).toHaveCount(1)
    const width = (): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth)
    const before = await width()
    await id(page, 'stats-expiration-weeks-toggle').tap()
    await expect(id(page, 'stats-week-row-2027-01-11')).toBeVisible()
    expect(await width()).toBeLessThanOrEqual(before)
    await shot(page, '375-positions')

    // a long account name is cut off in the header, and complete in the line below the range
    const long = 'Sample Long Account Name 001'
    await api('PUT', '/api/accounts/1', { name: long, brokerNote: null })
    await page.goto('/pnl-analysis')
    await expect(id(page, 'perf-account-name')).toHaveText(long)
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+82.75')
    await expect(id(page, 'account-current')).toHaveText(long)
    await expect(id(page, 'account-switcher')).toBeInViewport({ ratio: 1 })
    await noPageScroll('长账户名')
    await shot(page, '375-long-name')
    await id(page, 'account-switcher').tap()
    await expect(id(page, 'account-option-1')).toContainText(long)
    await expect(id(page, 'account-option-1')).toBeInViewport({ ratio: 1 })
  })
})
