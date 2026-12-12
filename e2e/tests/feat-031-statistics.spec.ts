import type { Locator, Page } from '@playwright/test'
import { apiTransfer, expect, MINUS, test } from '../support/fixtures'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow } from '../support/clock'
import { apiTrade } from '../support/trade'

/**
 * FEAT-031 统计图表（第一批）E2E.
 *
 * Clock: backend and browser fixed at 2026-11-24 10:00 New York (= the requirement's "后端测试时钟"), so "运行当天"
 * is 2026-11-24 and T8–T10 keep the requirement's expirations; the default range "近 12 个月" is then
 * 2025-12-01 ~ 2026-11-24 on every run day. DB reset before every test (ids from 1). Tickers are fictional.
 *
 * Charts are drawn on canvas by @ant-design/plots (Q284); the numbers are read from the data table the page renders
 * under each chart (testids from the requirement's Implementation Notes → Frontend → data-testid).
 */

// ================================================================================================ test ids (FEAT-031)
const TID = {
  nav: 'nav-statistics',
  page: 'statistics-page',
  /** "截至 <as-of>（美东）· 账户 <account-name> · 范围 <start> ~ <end>" */
  header: 'stats-header',
  asOf: 'stats-as-of',
  accountName: 'stats-account-name',
  effectiveStart: 'stats-effective-start',
  effectiveEnd: 'stats-effective-end',
  /** Range options (Q273): testid on the visible button text. */
  range: (r: 'THIS_YEAR' | 'LAST_12_MONTHS' | 'ALL' | 'CUSTOM') => `stats-range-${r}`,
  customStart: 'stats-start-date',
  customEnd: 'stats-end-date',
  customSubmit: 'stats-custom-submit',
  endError: 'stats-end-date-error',
  invalid: 'stats-invalid',
  /** Chart cards; each has `<card>-loading` / `<card>-error` + `<card>-retry` / `<card>-empty` / `<card>-table`. */
  cardA: 'stats-monthly-realized',
  cardB: 'stats-monthly-premium',
  cardC: 'stats-by-symbol',
  cardD: 'stats-win-loss',
  cardE: 'stats-endings',
  cardF: 'stats-expiration-weeks',
  aRowPrefix: 'stats-monthly-realized-row-',
  aCount: 'stats-monthly-realized-count',
  aPnl: 'stats-monthly-realized-pnl',
  aCum: 'stats-monthly-realized-cumulative',
  aTotalCount: 'stats-monthly-realized-total-count',
  aTotal: 'stats-monthly-realized-total-pnl',
  bRowPrefix: 'stats-monthly-premium-row-',
  bReceived: 'stats-monthly-premium-received',
  bPaid: 'stats-monthly-premium-paid',
  bNet: 'stats-monthly-premium-net',
  bTotalNet: 'stats-monthly-premium-total-net',
  /** Rows in drawing order; option / stock cell "—" when 0 笔. */
  cRowPrefix: 'stats-by-symbol-row-',
  cPnl: 'stats-by-symbol-pnl',
  cCount: 'stats-by-symbol-count',
  cOption: 'stats-by-symbol-option',
  cStock: 'stats-by-symbol-stock',
  dIncluded: 'stats-win-loss-included',
  dWins: 'stats-win-loss-wins',
  dLosses: 'stats-win-loss-losses',
  dBreakevens: 'stats-win-loss-breakevens',
  dExcluded: 'stats-win-loss-excluded',
  dWinRate: 'stats-win-loss-win-rate',
  dAvgWin: 'stats-win-loss-average-win',
  dAvgLoss: 'stats-win-loss-average-loss',
  dRatio: 'stats-win-loss-ratio',
  dLargestWin: 'stats-win-loss-largest-win',
  dLargestLoss: 'stats-win-loss-largest-loss',
  hBinWidth: 'stats-histogram-bin-width',
  hRowPrefix: 'stats-histogram-row-',
  hRange: 'stats-histogram-range',
  hCount: 'stats-histogram-count',
  eRowPrefix: 'stats-endings-row-',
  eType: 'stats-endings-type',
  eContracts: 'stats-endings-contracts',
  eCount: 'stats-endings-count',
  ePercent: 'stats-endings-percent',
  eTotal: 'stats-endings-total-contracts',
  eTotalCount: 'stats-endings-total-count',
  /** stats-week-row-expired (first) / stats-week-row-<weekStart>. */
  fRowPrefix: 'stats-week-row-',
  fLabel: 'stats-week-label',
  fPositions: 'stats-week-positions',
  fContracts: 'stats-week-contracts',
  fFrozen: 'stats-week-frozen',
  fTotal: 'stats-expiration-weeks-total-frozen',
  fTotalPositions: 'stats-expiration-weeks-total-positions',
  fTotalContracts: 'stats-expiration-weeks-total-contracts',
  /** 全部账户 placeholder (Q272, shared FEAT-035 component). */
  allAccounts: 'all-accounts-placeholder',
  allAccountsMessage: 'all-accounts-placeholder-message',
  allAccountsSwitch: (id: number) => `all-accounts-placeholder-account-${id}`,
} as const

// ================================================================================================ texts (requirement)
const EMPTY = '所选范围内没有记录'
const EMPTY_F = '当前没有期权持仓'
const NEED_ACCOUNT = '统计需要选择一个账户'
const START_AFTER_END = '开始日期不能晚于结束日期'
const DASH = '—'
const NOW = '2026-11-24T15:00:00Z' // 2026-11-24 10:00 New York (EST)

// ================================================================================================ API seeding

const BACKEND = BACKEND_URL

async function post(path: string, body: Record<string, unknown>): Promise<{ id: number }> {
  const r = await fetch(`${BACKEND}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (r.status !== 201) throw new Error(`POST ${path} ${JSON.stringify(body)} failed: ${r.status} ${await r.text()}`)
  return (await r.json()) as { id: number }
}

type Cp = 'CALL' | 'PUT'

async function apiClose(action: 'BTC' | 'STC', symbol: string, exp: string, strike: string, type: Cp, contracts: number, net: string, at: string): Promise<number> {
  return (await post('/api/option-trades/closes', { symbol, expirationDate: exp, strike, optionType: type, action, contracts, netAmount: net, tradedAtLocal: at, note: null })).id
}

async function apiExpire(symbol: string, exp: string, strike: string, type: Cp, contracts: number): Promise<number> {
  return (await post('/api/option-trades/expirations', { symbol, expirationDate: exp, strike, optionType: type, contracts })).id
}

async function apiAssign(symbol: string, exp: string, strike: string, type: Cp, contracts: number, date: string): Promise<number> {
  return (await post('/api/option-trades/assignments', { symbol, expirationDate: exp, strike, optionType: type, contracts, assignmentDate: date, assignmentFee: '0.00', note: null })).id
}

async function apiCreateAccount(name: string): Promise<number> {
  setApiAccount(null)
  try {
    return (await post('/api/accounts', { name, brokerNote: null })).id
  } finally {
    setApiAccount(1)
  }
}

/** Requirement scenario S in the current API account (default account 1 = 账户 A). Returns the id of T5's EXP. */
async function scenarioS(): Promise<{ t5Exp: number }> {
  await apiTransfer('DEPOSIT', '50000.00', '2026-08-03T10:00')
  await apiTrade({ action: 'STO', symbol: 'IXQZ', expiration: '2026-09-18', strike: '20', type: 'PUT', netAmount: '120.00', time: '2026-09-02T10:00' })
  await apiClose('BTC', 'IXQZ', '2026-09-18', '20', 'PUT', 1, '40.00', '2026-09-10T10:00')
  await apiTrade({ action: 'BTO', symbol: 'QRTL', expiration: '2026-10-16', strike: '50', type: 'CALL', contracts: 2, netAmount: '300.00', time: '2026-09-15T10:00' })
  await apiClose('STC', 'QRTL', '2026-10-16', '50', 'CALL', 2, '180.00', '2026-10-05T10:00')
  await apiTrade({ action: 'STO', symbol: 'ZVNX', expiration: '2026-10-16', strike: '30', type: 'PUT', netAmount: '90.00', time: '2026-10-01T10:00' })
  await apiTrade({ action: 'STO', symbol: 'IXQZ', expiration: '2026-10-16', strike: '18', type: 'PUT', netAmount: '75.00', time: '2026-10-02T10:00' })
  const t5Exp = await apiExpire('ZVNX', '2026-10-16', '30', 'PUT', 1)
  await apiAssign('IXQZ', '2026-10-16', '18', 'PUT', 1, '2026-10-16')
  // T7 is covered by the 100 IXQZ from T6's assignment
  await apiTrade({ action: 'STO', symbol: 'IXQZ', expiration: '2026-11-20', strike: '19', type: 'CALL', netAmount: '60.00', time: '2026-11-03T10:00' })
  await apiAssign('IXQZ', '2026-11-20', '19', 'CALL', 1, '2026-11-20')
  await apiTrade({ action: 'STO', symbol: 'QRTL', expiration: '2026-12-18', strike: '45', type: 'PUT', netAmount: '150.00', time: '2026-11-10T10:00' })
  await apiTrade({ action: 'STO', symbol: 'ZVNX', expiration: '2027-01-15', strike: '25', type: 'PUT', contracts: 2, netAmount: '200.00', time: '2026-11-12T10:00' })
  await apiTrade({ action: 'BTO', symbol: 'IXQZ', expiration: '2026-12-18', strike: '22', type: 'CALL', netAmount: '50.00', time: '2026-11-13T10:00' })
  return { t5Exp }
}

/** Account B of AC 8 (in the current API account). */
async function scenarioB(): Promise<void> {
  await apiTransfer('DEPOSIT', '10000.00', '2026-08-03T10:00')
  await apiTrade({ action: 'STO', symbol: 'IXQZ', expiration: '2026-11-20', strike: '15', type: 'PUT', netAmount: '500.00', time: '2026-11-02T10:00' })
  await apiExpire('IXQZ', '2026-11-20', '15', 'PUT', 1)
}

// ================================================================================================ page helpers

const id = (page: Page, testId: string): Locator => page.getByTestId(testId)

/** Signed P&L as the app shows it (formatMoney signed): "+80.00", "−30.00", "0.00". */
const pnl = (v: string): string => (v.startsWith('-') ? `${MINUS}${v.slice(1)}` : v === '0.00' ? v : `+${v}`)

async function openStats(page: Page, query = ''): Promise<void> {
  await page.goto(`/statistics${query}`)
  await expect(id(page, TID.page)).toBeVisible()
}

/** Rows whose testid starts with `prefix`: "<key> | <cell> | …" (key = rest of the row testid). */
async function rowsOf(page: Page, prefix: string, cells: string[]): Promise<string[]> {
  return page.locator(`[data-testid^="${prefix}"]`).evaluateAll(
    (rs, [p, cs]) =>
      rs.map((r) =>
        [
          (r.getAttribute('data-testid') ?? '').slice((p as string).length),
          ...(cs as string[]).map((c) => r.querySelector(`[data-testid="${c}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ?? ''),
        ].join(' | '),
      ),
    [prefix, cells] as const,
  )
}

const rowCount = (page: Page, prefix: string): Locator => page.locator(`[data-testid^="${prefix}"]`)

/** Chart A: "month | count | pnl | cumulative". */
const aRows = (page: Page) => rowsOf(page, TID.aRowPrefix, [TID.aCount, TID.aPnl, TID.aCum])
/** Chart B: "month | received | paid | net". */
const bRows = (page: Page) => rowsOf(page, TID.bRowPrefix, [TID.bReceived, TID.bPaid, TID.bNet])
/** Chart C (drawing order): "symbol | pnl | count | option | stock". */
const cRows = (page: Page) => rowsOf(page, TID.cRowPrefix, [TID.cPnl, TID.cCount, TID.cOption, TID.cStock])
/** Chart D histogram: "lower | [lower, upper) | count". */
const hRows = (page: Page) => rowsOf(page, TID.hRowPrefix, [TID.hRange, TID.hCount])
/** Chart E: "TYPE | label | contracts | count | percent". */
const eRows = (page: Page) => rowsOf(page, TID.eRowPrefix, [TID.eType, TID.eContracts, TID.eCount, TID.ePercent])
/** Chart F: "key | label | positions | contracts | frozen". */
const fRows = (page: Page) => rowsOf(page, TID.fRowPrefix, [TID.fLabel, TID.fPositions, TID.fContracts, TID.fFrozen])

interface WinLoss {
  included: string
  wins?: string
  losses?: string
  breakevens?: string
  excluded?: string | null
  rate: string
  avgWin: string
  avgLoss: string
  ratio: string
  maxWin: string
  maxLoss: string
}

async function expectWinLoss(page: Page, w: WinLoss): Promise<void> {
  await expect(id(page, TID.dIncluded)).toHaveText(w.included)
  if (w.wins !== undefined) await expect(id(page, TID.dWins)).toHaveText(w.wins)
  if (w.losses !== undefined) await expect(id(page, TID.dLosses)).toHaveText(w.losses)
  if (w.breakevens !== undefined) await expect(id(page, TID.dBreakevens)).toHaveText(w.breakevens)
  if (w.excluded === null) await expect(id(page, TID.dExcluded)).toHaveCount(0)
  else if (w.excluded !== undefined) await expect(id(page, TID.dExcluded)).toHaveText(w.excluded)
  await expect(id(page, TID.dWinRate)).toHaveText(w.rate)
  await expect(id(page, TID.dAvgWin)).toHaveText(w.avgWin)
  await expect(id(page, TID.dAvgLoss)).toHaveText(w.avgLoss)
  await expect(id(page, TID.dRatio)).toHaveText(w.ratio)
  await expect(id(page, TID.dLargestWin)).toHaveText(w.maxWin)
  await expect(id(page, TID.dLargestLoss)).toHaveText(w.maxLoss)
}

async function colorOf(l: Locator): Promise<'green' | 'red' | 'other'> {
  const colors = await l.evaluate((el) => [el, ...Array.from(el.querySelectorAll('*'))].map((e) => getComputedStyle(e).color))
  for (const c of colors) {
    const [r, g] = (c.match(/\d+/g) ?? []).map(Number)
    if (r === undefined || g === undefined) continue
    if (g > r + 40) return 'green'
    if (r > g + 40) return 'red'
  }
  return 'other'
}

async function switchTo(page: Page, accountId: number, name: string): Promise<void> {
  await id(page, 'account-switcher').click()
  await expect(id(page, `account-option-${accountId}`)).toBeVisible()
  await id(page, `account-option-${accountId}`).click()
  await expect(id(page, 'account-current')).toHaveText(name)
}

async function switchToAll(page: Page): Promise<void> {
  await id(page, 'account-switcher').click()
  await expect(id(page, 'account-option-all')).toBeVisible()
  await id(page, 'account-option-all').click()
  await expect(id(page, 'account-switcher')).toHaveAttribute('data-all-accounts', 'true')
}

async function markNoReload(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __noReload: boolean }).__noReload = true
  })
}

async function expectNoReload(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
}

/** Records requests to GET /api/statistics (A–E) and /api/statistics/expiration-weeks (F). */
function trackStatsRequests(page: Page): { stats: string[]; weeks: string[] } {
  const seen = { stats: [] as string[], weeks: [] as string[] }
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.pathname === '/api/statistics') seen.stats.push(u.search)
    if (u.pathname === '/api/statistics/expiration-weeks') seen.weeks.push(u.search)
  })
  return seen
}

// ================================================================================================ expected values (scenario S, range ALL)

const S_A = [
  `2026-09 | 1 | ${pnl('80.00')} | ${pnl('80.00')}`,
  `2026-10 | 3 | ${pnl('45.00')} | ${pnl('125.00')}`,
  `2026-11 | 2 | ${pnl('160.00')} | ${pnl('285.00')}`,
]
const S_B = [
  `2026-09 | 120.00 | 340.00 | ${pnl('-220.00')}`,
  `2026-10 | 345.00 | 0.00 | ${pnl('345.00')}`,
  `2026-11 | 410.00 | 50.00 | ${pnl('360.00')}`,
]
const S_C = [
  `IXQZ | ${pnl('315.00')} | 4 | ${pnl('215.00')} | ${pnl('100.00')}`,
  `ZVNX | ${pnl('90.00')} | 1 | ${pnl('90.00')} | ${DASH}`,
  `QRTL | ${pnl('-120.00')} | 1 | ${pnl('-120.00')} | ${DASH}`,
]
const bin = (lo: number, hi: number, n: number) => {
  const f = (x: number) => (x < 0 ? `${MINUS}${-x}` : String(x))
  return `${lo} | [${f(lo)}, ${f(hi)}) | ${n}`
}
// FEAT-061: the two assignments count now (+75.00, +60.00) and the call assignment's stock sale is +100.00 (was +235.00)
const S_H = [bin(-150, -100, 1), bin(-100, -50, 0), bin(-50, 0, 0), bin(0, 50, 0), bin(50, 100, 4), bin(100, 150, 1)]
const S_E = ['CLOSE | 平仓 | 3 | 2 | 50.0%', 'EXPIRE | 到期作废 | 1 | 1 | 16.7%', 'ASSIGN | 被指派 | 2 | 2 | 33.3%', 'EXERCISE | 行权 | 0 | 0 | 0.0%']
const S_F = ['2026-12-14 | 12-14 ~ 12-20 | 2 | 2 | 4,500.00', '2027-01-11 | 01-11 ~ 01-17 | 1 | 2 | 5,000.00']
const S_D: WinLoss = {
  included: '6', wins: '5', losses: '1', breakevens: '0', excluded: null, rate: '83.3%',
  avgWin: pnl('81.00'), avgLoss: pnl('-120.00'), ratio: '0.68', maxWin: pnl('100.00'), maxLoss: pnl('-120.00'),
}

async function expectScenarioSAll(page: Page): Promise<void> {
  await expect.poll(() => aRows(page)).toEqual(S_A)
  await expect(id(page, TID.aTotal)).toHaveText(pnl('285.00'))
  await expect(id(page, TID.aTotalCount)).toHaveText('6')
  await expect.poll(() => bRows(page)).toEqual(S_B)
  await expect(id(page, TID.bTotalNet)).toHaveText(pnl('485.00'))
  await expect.poll(() => cRows(page)).toEqual(S_C)
  await expectWinLoss(page, S_D)
  await expect(id(page, TID.hBinWidth)).toHaveText('50')
  await expect.poll(() => hRows(page)).toEqual(S_H)
  await expect.poll(() => eRows(page)).toEqual(S_E)
  await expect(id(page, TID.eTotal)).toHaveText('6')
  await expect(id(page, TID.eTotalCount)).toHaveText('5')
}

async function expectScenarioSF(page: Page): Promise<void> {
  await expect.poll(() => fRows(page)).toEqual(S_F)
  await expect(id(page, TID.fTotal)).toHaveText('9,500.00')
  await expect(id(page, TID.fTotalPositions)).toHaveText('3')
  await expect(id(page, TID.fTotalContracts)).toHaveText('4')
}

// ================================================================================================ tests

test.describe('FEAT-031 统计图表', () => {
  test.beforeEach(async ({ page }) => {
    await fixNow(page, NOW)
  })

  test('AC1–6 场景 S 全部范围：导航、截至、图 A–F 数字、颜色；A = 盈亏汇总合计，F = 持仓页冻结合计', async ({ page }) => {
    await scenarioS()
    await page.goto('/')
    await id(page, TID.nav).click()
    await expect(page).toHaveURL(/\/statistics/)
    await expect(id(page, TID.page)).toBeVisible()
    await id(page, TID.range('ALL')).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('range')).toBe('ALL')
    await expect(id(page, TID.asOf)).toHaveText('2026-11-24')
    await expect(id(page, TID.accountName)).toHaveText('默认账户')
    await expect(id(page, TID.header)).toContainText('截至 2026-11-24（美东）· 账户 默认账户')
    await expect(id(page, TID.effectiveStart)).toHaveText('2026-09-01')
    await expect(id(page, TID.effectiveEnd)).toHaveText('2026-11-24')

    await expectScenarioSAll(page)
    await expectScenarioSF(page)
    for (const card of [TID.cardA, TID.cardB, TID.cardC, TID.cardD, TID.cardE, TID.cardF]) {
      await expect(id(page, `${card}-empty`), card).toHaveCount(0)
      await expect(id(page, `${card}-error`), card).toHaveCount(0)
    }

    // 盈利绿、亏损红
    expect(await colorOf(id(page, TID.aTotal))).toBe('green')
    expect(await colorOf(id(page, `${TID.cRowPrefix}QRTL`).getByTestId(TID.cPnl))).toBe('red')
    expect(await colorOf(id(page, `${TID.cRowPrefix}IXQZ`).getByTestId(TID.cPnl))).toBe('green')
    expect(await colorOf(id(page, `${TID.aRowPrefix}2026-09`).getByTestId(TID.aPnl))).toBe('green')
    expect(await colorOf(id(page, `${TID.aRowPrefix}2026-10`).getByTestId(TID.aPnl))).toBe('green') // FEAT-061: October is +45.00 now (ASG +150 counted there)
    expect(await colorOf(id(page, `${TID.bRowPrefix}2026-09`).getByTestId(TID.bNet))).toBe('red')
    expect(await colorOf(id(page, TID.dAvgLoss))).toBe('red')
    expect(await colorOf(id(page, TID.dAvgWin))).toBe('green')

    // A total = 盈亏汇总全部时间合计
    await id(page, 'nav-pnl-summary').click()
    await expect(id(page, 'pnl-total')).toHaveText('+285.00')
    await expect(id(page, 'pnl-total-count')).toHaveText('6')
    // F total = 持仓页冻结合计
    await page.goto('/positions')
    await expect(id(page, 'positions-frozen-total')).toContainText('9,500.00')
  })

  test('AC6 切换范围后图 F 不变且不重新请求', async ({ page }) => {
    await scenarioS()
    await openStats(page, '?range=ALL')
    await expectScenarioSF(page)
    await expect.poll(() => aRows(page)).toEqual(S_A)
    const seen = trackStatsRequests(page)
    await id(page, TID.range('THIS_YEAR')).click()
    await expect(rowCount(page, TID.aRowPrefix)).toHaveCount(11)
    await expectScenarioSF(page)
    await id(page, TID.range('LAST_12_MONTHS')).click()
    await expect(rowCount(page, TID.aRowPrefix)).toHaveCount(12)
    await expectScenarioSF(page)
    expect(seen.stats.length).toBeGreaterThan(0)
    expect(seen.weeks).toHaveLength(0)
  })

  test('AC7 自定义 10-01~10-31：A 只有 10 月 +45（3 笔）；B 净 +345；C ZVNX / IXQZ +75.00 / QRTL；D 计入 3、66.7%、0.69；E 平仓 2 / 作废 1 / 指派 1；地址栏可刷新、后退', async ({ page }) => {
    await scenarioS()
    await openStats(page, '?range=ALL')
    await expect.poll(() => aRows(page)).toEqual(S_A)

    await id(page, TID.range('CUSTOM')).click()
    await id(page, TID.customStart).fill('2026-10-01')
    await id(page, TID.customEnd).fill('2026-10-31')
    await id(page, TID.customSubmit).click()

    const expectOctober = async () => {
      await expect.poll(() => aRows(page)).toEqual([`2026-10 | 3 | ${pnl('45.00')} | ${pnl('45.00')}`])
      await expect(id(page, TID.aTotal)).toHaveText(pnl('45.00'))
      await expect.poll(() => bRows(page)).toEqual([`2026-10 | 345.00 | 0.00 | ${pnl('345.00')}`])
      await expect(id(page, TID.bTotalNet)).toHaveText(pnl('345.00'))
      await expect.poll(() => cRows(page)).toEqual([
        `ZVNX | ${pnl('90.00')} | 1 | ${pnl('90.00')} | ${DASH}`,
        `IXQZ | ${pnl('75.00')} | 1 | ${pnl('75.00')} | ${DASH}`,
        `QRTL | ${pnl('-120.00')} | 1 | ${pnl('-120.00')} | ${DASH}`,
      ])
      await expectWinLoss(page, { included: '3', wins: '2', losses: '1', excluded: null, rate: '66.7%', avgWin: pnl('82.50'), avgLoss: pnl('-120.00'), ratio: '0.69', maxWin: pnl('90.00'), maxLoss: pnl('-120.00') })
      await expect.poll(() => hRows(page)).toEqual([bin(-150, -100, 1), bin(-100, -50, 0), bin(-50, 0, 0), bin(0, 50, 0), bin(50, 100, 2)])
      await expect.poll(() => eRows(page)).toEqual(['CLOSE | 平仓 | 2 | 1 | 50.0%', 'EXPIRE | 到期作废 | 1 | 1 | 25.0%', 'ASSIGN | 被指派 | 1 | 1 | 25.0%', 'EXERCISE | 行权 | 0 | 0 | 0.0%'])
      await expect(id(page, TID.effectiveStart)).toHaveText('2026-10-01')
      await expect(id(page, TID.effectiveEnd)).toHaveText('2026-10-31')
    }
    await expectOctober()
    const url = new URL(page.url())
    expect(url.searchParams.get('range')).toBe('CUSTOM')
    expect(url.searchParams.get('startDate')).toBe('2026-10-01')
    expect(url.searchParams.get('endDate')).toBe('2026-10-31')

    await page.reload()
    await expect(id(page, TID.customStart)).toHaveValue('2026-10-01')
    await expect(id(page, TID.customEnd)).toHaveValue('2026-10-31')
    await expectOctober()

    await page.goBack()
    await expect.poll(() => aRows(page)).toEqual(S_A)
    expect(new URL(page.url()).searchParams.get('range')).toBe('ALL')
    await expectScenarioSF(page)
  })

  test('AC7 默认近 12 个月：12 根柱 2025-12 ~ 2026-11，2025-12 ~ 2026-08 为 0.00，累计终值 +285.00；今年 11 根柱', async ({ page }) => {
    await scenarioS()
    await openStats(page)
    await expect(id(page, TID.effectiveStart)).toHaveText('2025-12-01')
    await expect(id(page, TID.effectiveEnd)).toHaveText('2026-11-24')
    const zero = ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08'].map((m) => `${m} | 0 | 0.00 | 0.00`)
    await expect.poll(() => aRows(page)).toEqual([...zero, ...S_A])
    await expect(id(page, TID.aTotal)).toHaveText(pnl('285.00'))
    await expect(rowCount(page, TID.bRowPrefix)).toHaveCount(12)
    await expect.poll(() => cRows(page)).toEqual(S_C)
    await expect.poll(() => eRows(page)).toEqual(S_E)

    await id(page, TID.range('THIS_YEAR')).click()
    await expect(rowCount(page, TID.aRowPrefix)).toHaveCount(11)
    await expect(id(page, TID.effectiveStart)).toHaveText('2026-01-01')
    await expect.poll(async () => (await aRows(page))[0]).toBe('2026-01 | 0 | 0.00 | 0.00')
    await expect.poll(async () => (await aRows(page)).slice(8)).toEqual(S_A)
    expect(new URL(page.url()).searchParams.get('range')).toBe('THIS_YEAR')
    expect(new URL(page.url()).searchParams.get('startDate')).toBeNull()
  })

  test('AC7 开始 11-07、结束 11-06 → 结束日期下"开始日期不能晚于结束日期"，不发请求', async ({ page }) => {
    await scenarioS()
    await openStats(page, '?range=ALL')
    await expect.poll(() => aRows(page)).toEqual(S_A)
    const seen = trackStatsRequests(page)
    await id(page, TID.range('CUSTOM')).click()
    await id(page, TID.customStart).fill('2026-11-07')
    await id(page, TID.customEnd).fill('2026-11-06')
    await id(page, TID.customSubmit).click()
    await expect(id(page, TID.endError)).toHaveText(START_AFTER_END)
    await expect(id(page, TID.invalid)).toBeVisible()
    await page.waitForTimeout(500)
    expect(seen.stats).toHaveLength(0)
    // F still shown (not affected by the range)
    await expectScenarioSF(page)
  })

  test('AC8 账户独立：B 只有 2026-11 +500（1 笔）、F 无持仓；回到 A 数字不变；全部账户 → "统计需要选择一个账户" + 按钮', async ({ page }) => {
    await scenarioS()
    const b = await apiCreateAccount('乙账户')
    setApiAccount(b)
    await scenarioB()
    setApiAccount(1)

    await openStats(page, '?range=ALL')
    await expectScenarioSAll(page)
    await expectScenarioSF(page)

    await switchTo(page, b, '乙账户')
    await expect(id(page, TID.accountName)).toHaveText('乙账户')
    await expect.poll(() => aRows(page)).toEqual([`2026-11 | 1 | ${pnl('500.00')} | ${pnl('500.00')}`])
    await expect(id(page, `${TID.cardF}-empty`)).toHaveText(EMPTY_F)
    await expect(rowCount(page, TID.fRowPrefix)).toHaveCount(0)

    await switchTo(page, 1, '默认账户')
    await expectScenarioSAll(page)
    await expectScenarioSF(page)

    const seen = trackStatsRequests(page)
    await switchToAll(page)
    await expect(id(page, TID.allAccounts)).toBeVisible()
    await expect(id(page, TID.allAccountsMessage)).toHaveText(NEED_ACCOUNT)
    await expect(id(page, TID.allAccountsSwitch(1))).toBeVisible()
    await expect(id(page, TID.allAccountsSwitch(b))).toBeVisible()
    await expect(rowCount(page, TID.aRowPrefix)).toHaveCount(0)
    expect(seen.stats).toHaveLength(0)
    expect(seen.weeks).toHaveLength(0)

    await id(page, TID.allAccountsSwitch(b)).click()
    await expect(id(page, 'account-current')).toHaveText('乙账户')
    await expect(id(page, TID.allAccounts)).toHaveCount(0)
    await expect.poll(() => aRows(page)).toEqual([`2026-11 | 1 | ${pnl('500.00')} | ${pnl('500.00')}`])
  })

  test('AC9 在交易列表删除 T5 的到期作废，回到统计页不手动刷新即更新 A / D / E / F', async ({ page }) => {
    const { t5Exp } = await scenarioS()
    await openStats(page, '?range=ALL')
    await expectScenarioSAll(page)
    await expectScenarioSF(page)
    await markNoReload(page)

    await id(page, 'nav-trades').click()
    const row = page.locator(`[data-testid="trade-row"][data-trade-id="${t5Exp}"]`)
    await expect(row).toBeVisible()
    await row.getByTestId('trade-delete').click()
    const d = page.getByTestId('trade-delete-modal').getByRole('dialog')
    await d.getByTestId('trade-delete-confirm').click()
    await expect(page.getByTestId('trade-delete-modal').getByRole('dialog')).toBeHidden()
    await expect(row).toHaveCount(0)

    await page.goBack()
    await expect(page).toHaveURL(/\/statistics\?.*range=ALL/)
    await expect.poll(() => aRows(page)).toEqual([
      `2026-09 | 1 | ${pnl('80.00')} | ${pnl('80.00')}`,
      `2026-10 | 2 | ${pnl('-45.00')} | ${pnl('35.00')}`,
      `2026-11 | 2 | ${pnl('160.00')} | ${pnl('195.00')}`,
    ])
    await expectWinLoss(page, { included: '5', wins: '4', losses: '1', excluded: null, rate: '80.0%', avgWin: pnl('78.75'), avgLoss: pnl('-120.00'), ratio: '0.66', maxWin: pnl('100.00'), maxLoss: pnl('-120.00') })
    await expect.poll(async () => (await eRows(page))[1]).toBe('EXPIRE | 到期作废 | 0 | 0 | 0.0%')
    await expect.poll(() => fRows(page)).toEqual(['expired | 已过期未处理 | 1 | 1 | 3,000.00', ...S_F])
    await expect(id(page, TID.fTotal)).toHaveText('12,500.00')
    await expect(id(page, TID.fTotalContracts)).toHaveText('5')
    await expectNoReload(page)
  })

  test('AC10 新账户只有入金：A–E 空状态，D 卡片计入 0、胜率 / 平均 —；F "当前没有期权持仓"；不报错', async ({ page }) => {
    await apiTransfer('DEPOSIT', '50000.00', '2026-08-03T10:00')
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await openStats(page)
    for (const card of [TID.cardA, TID.cardB, TID.cardC, TID.cardE]) {
      await expect(id(page, `${card}-empty`), card).toHaveText(EMPTY)
      await expect(id(page, `${card}-error`), card).toHaveCount(0)
    }
    await expect(id(page, `${TID.cardD}-empty`)).toHaveText(EMPTY)
    await expectWinLoss(page, { included: '0', wins: '0', losses: '0', breakevens: '0', excluded: null, rate: DASH, avgWin: DASH, avgLoss: DASH, ratio: DASH, maxWin: DASH, maxLoss: DASH })
    await expect(id(page, `${TID.cardF}-empty`)).toHaveText(EMPTY_F)
    await expect(id(page, `${TID.cardF}-error`)).toHaveCount(0)
    for (const r of ['ALL', 'THIS_YEAR'] as const) {
      await id(page, TID.range(r)).click()
      await expect.poll(() => new URL(page.url()).searchParams.get('range')).toBe(r)
      await expect(id(page, `${TID.cardA}-empty`)).toHaveText(EMPTY)
      await expect(id(page, `${TID.cardD}-empty`)).toHaveText(EMPTY)
    }
    expect(errors).toEqual([])
  })

  test('后端报错：A–E 一起显示错误 + 重试，F 不受影响；F 出错不影响 A–E；重试后恢复', async ({ page }) => {
    await scenarioS()
    const body = JSON.stringify({ code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: '/api/statistics', timestamp: '2026-11-24T15:00:00Z', details: [] })
    const isStats = (u: URL) => u.pathname === '/api/statistics'
    const isWeeks = (u: URL) => u.pathname === '/api/statistics/expiration-weeks'

    await page.route(isStats, (route) => route.fulfill({ status: 500, contentType: 'application/json', body }))
    await openStats(page, '?range=ALL')
    for (const card of [TID.cardA, TID.cardB, TID.cardC, TID.cardD, TID.cardE]) {
      await expect(id(page, `${card}-error`), card).toBeVisible({ timeout: 30_000 })
      await expect(id(page, `${card}-retry`), card).toBeVisible()
    }
    await expectScenarioSF(page)
    await expect(id(page, `${TID.cardF}-error`)).toHaveCount(0)

    await page.unroute(isStats)
    await id(page, `${TID.cardA}-retry`).click()
    await expectScenarioSAll(page)
    for (const card of [TID.cardA, TID.cardB, TID.cardC, TID.cardD, TID.cardE]) {
      await expect(id(page, `${card}-error`), card).toHaveCount(0)
    }

    await page.route(isWeeks, (route) => route.fulfill({ status: 500, contentType: 'application/json', body }))
    await page.reload()
    await expect(id(page, `${TID.cardF}-error`)).toBeVisible({ timeout: 30_000 })
    await expectScenarioSAll(page)
    await page.unroute(isWeeks)
    await id(page, `${TID.cardF}-retry`).click()
    await expectScenarioSF(page)
  })
})
