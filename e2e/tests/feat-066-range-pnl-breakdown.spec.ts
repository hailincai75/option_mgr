import type { Locator, Page } from '@playwright/test'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant, setBackendNow } from '../support/clock'
import { apiTransfer, expect, MINUS, test } from '../support/fixtures'

/**
 * FEAT-066 区间盈亏的说明和拆分 (docs/requirements/FEAT-066-range-pnl-breakdown.md, Q359; contract docs/api/FEAT-066.md).
 * AC 1, 2, 3, 6 (rows), 7, 8 (column title), 9 and 10 as the user sees them on "账户表现". AC 4, 5, 6 (accounts), the
 * other figures of AC 8 and the boundaries are in backend/.../systemtest/Feat066*SystemTest.
 *
 * Scenario W (fictional tickers and accounts, December = EST, 12-17 = the application is not running):
 *   测试甲  12-14 deposit 30,000.00, BUY 100 ZEXA 5,000.00, STO ZEXA 2027-01-15 55C 149.35, STO QRTV 2026-12-18 40P 119.35;
 *           12-15 withdraw 2,000.00, BTC 55C 80.65; 12-18 40P assigned (fee 0).
 *   测试乙  12-15 deposit 1,000.00, 转入 10 QRTV cost 380.00.
 *   测试丙  12-14 deposit 2,000.00, BUY 100 MNOX 1,000.00, STO MNOX 2027-01-15 15C 49.35; 12-16 8 : 1 (→ MNOX1);
 *           12-18 fraction cash 41.00.
 *
 * Test ids (frontend-dev, FEAT-066): perf-range-pnl-help (? button) → perf-range-pnl-help-text; perf-breakdown-toggle on
 * perf-range-pnl-card; perf-breakdown with perf-breakdown-value-row-{total|net-invested|pnl} (-from / -to / -change) and
 * perf-breakdown-source-row-{stock|option|pending-fraction|unclassified|total} (-realized / -unrealized /
 * -unrealized-range / -pnl); perf-breakdown-note, perf-breakdown-pending-fraction-note, perf-breakdown-unavailable.
 */

const JIA = '测试甲'
const YI = '测试乙'
const BING = '测试丙'
const DASH = '—'
const UNAVAILABLE = '至少两个有总值的交易日才能拆分'
const EMPTY = '还没有收盘记录。应用在交易日 16:20 后运行时会自动记录'
const REALIZED_NOTE =
  '已实现从开仓算起。区间开始前已有的浮盈，在区间内平仓后会计入已实现，同时从未实现里减掉，合计只反映区间内的变化。'
const PENDING_NOTE = '拆股零股的现金到账前，成本暂时算作减少；到账后加回。'

const m = (v: string): string => `${MINUS}${v}`

/** 已实现, 未实现的变化, 期初未实现, 期末未实现, 合计 */
type Source = [realized: string, change: string, from: string, to: string, pnl: string]
interface Expected {
  rangePnl: string
  stock: Source
  option: Source
  total: Source
  /** 待入账零股; absent = the row must not be there. */
  pending?: string
}

const AC1: Expected = {
  rangePnl: m('120.65'),
  stock: ['0.00', m('150.00'), '+50.00', m('100.00'), m('150.00')],
  option: ['+68.70', m('39.35'), m('1.30'), m('40.65'), '+29.35'],
  total: ['+68.70', m('189.35'), '+48.70', m('140.65'), m('120.65')],
}
const AC2: Expected = {
  rangePnl: '+10.00',
  stock: ['0.00', m('200.00'), '+100.00', m('100.00'), m('200.00')],
  option: ['+119.35', '+90.65', m('90.65'), '0.00', '+210.00'],
  total: ['+119.35', m('109.35'), '+9.35', m('100.00'), '+10.00'],
}
const AC3: Expected = {
  rangePnl: '+39.35',
  stock: ['0.00', m('150.00'), '+50.00', m('100.00'), m('150.00')],
  option: ['+188.05', '+1.30', m('1.30'), '0.00', '+189.35'],
  total: ['+188.05', m('148.70'), '+48.70', m('100.00'), '+39.35'],
}
const AC6: Expected = {
  rangePnl: m('105.65'),
  stock: ['0.00', m('135.00'), '+50.00', m('85.00'), m('135.00')],
  option: AC1.option,
  total: ['+68.70', m('174.35'), '+48.70', m('125.65'), m('105.65')],
}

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

type Chain = [price: number, options?: Record<string, number>]

/** The 16:20 record of `day`; fake CBOE, options quoted mark ± 0.05. */
async function close(day: string, chains: Record<string, Chain>): Promise<void> {
  const cboe = Object.fromEntries(
    Object.entries(chains).map(([symbol, [price, marks = {}]]) => [
      symbol,
      {
        httpStatus: 200,
        body: {
          timestamp: `${day} 16:15:00`,
          data: {
            symbol, current_price: price, bid: null, ask: null, prev_day_close: 50,
            options: Object.entries(marks).map(([option, mark]) => ({
              option, bid: +(mark - 0.05).toFixed(2), ask: +(mark + 0.05).toFixed(2),
            })),
          },
        },
      },
    ]),
  )
  await api('PUT', '/api/test-support/market-data/sources', { finnhubKeyPresent: true, cboe, finnhub: {} })
  await setBackendNow(nyInstant(`${day}T16:20`))
  const t = await api('POST', '/api/test-support/market-data/tick')
  if (t.ran !== true || t.trigger !== 'CLOSE') throw new Error(`close ${day} did not run: ${JSON.stringify(t)}`)
}

const P40 = 'QRTV261218P00040000'

const buy = (symbol: string, shares: number, amount: string, at: string): Promise<unknown> =>
  api('POST', '/api/stock-trades', { type: 'BUY', symbol, shares, amount, tradedAtLocal: at, note: null })

const sto = (symbol: string, expirationDate: string, strike: string, optionType: 'CALL' | 'PUT', netAmount: string): Promise<unknown> =>
  api('POST', '/api/option-trades', {
    symbol, expirationDate, strike, optionType, action: 'STO', contracts: 1, netAmount, tradedAtLocal: '2026-12-14T10:00', multiplier: 100, note: null,
  })

/** 测试甲 (account 1) and an empty 测试乙 (account 2; its records with `withYi`); `mark16` null = no 40P quote on 12-16. */
async function seedJia({ withYi = false, mark16 = 2.1 }: { withYi?: boolean; mark16?: number | null } = {}): Promise<void> {
  await setBackendNow(nyInstant('2026-12-14T10:05'))
  await api('PUT', '/api/accounts/1', { name: JIA, brokerNote: null })
  await api('POST', '/api/accounts', { name: YI, brokerNote: null })
  await apiTransfer('DEPOSIT', '30000.00', '2026-12-14T09:35')
  await buy('ZEXA', 100, '5000.00', '2026-12-14T09:40')
  await sto('ZEXA', '2027-01-15', '55', 'CALL', '149.35')
  await sto('QRTV', '2026-12-18', '40', 'PUT', '119.35')
  await close('2026-12-14', { ZEXA: [50.5, { ZEXA270115C00055000: 1.5 }], QRTV: [40.5, { [P40]: 1.2 }] })
  await setBackendNow(nyInstant('2026-12-15T12:00'))
  await apiTransfer('WITHDRAWAL', '2000.00', '2026-12-15T10:00')
  await api('POST', '/api/option-trades/closes', {
    symbol: 'ZEXA', expirationDate: '2027-01-15', strike: '55', optionType: 'CALL', action: 'BTC', contracts: 1, netAmount: '80.65',
    tradedAtLocal: '2026-12-15T11:00', note: null,
  })
  if (withYi) {
    setApiAccount(2)
    await apiTransfer('DEPOSIT', '1000.00', '2026-12-15T09:40')
    await api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol: 'QRTV', shares: 10, amount: '380.00', tradeDate: '2026-12-15', note: null })
    setApiAccount(1)
  }
  await close('2026-12-15', { ZEXA: [49], QRTV: [39.5, { [P40]: 1.6 }] })
  await close('2026-12-16', { ZEXA: [51], QRTV: [38.5, mark16 === null ? {} : { [P40]: mark16 }] })
  await close('2026-12-18', { ZEXA: [52], QRTV: [37, { [P40]: 3 }] })
  await setBackendNow(nyInstant('2026-12-18T16:30'))
  await api('POST', '/api/option-trades/assignments', {
    symbol: 'QRTV', expirationDate: '2026-12-18', strike: '40', optionType: 'PUT', contracts: 1, assignmentDate: '2026-12-18', assignmentFee: '0.00', note: null,
  })
}

/** 测试丙 as account 1. */
async function seedBing(): Promise<void> {
  await setBackendNow(nyInstant('2026-12-14T10:05'))
  await api('PUT', '/api/accounts/1', { name: BING, brokerNote: null })
  await apiTransfer('DEPOSIT', '2000.00', '2026-12-14T09:35')
  await buy('MNOX', 100, '1000.00', '2026-12-14T09:40')
  await sto('MNOX', '2027-01-15', '15', 'CALL', '49.35')
  await close('2026-12-15', { MNOX: [10.5, { MNOX270115C00015000: 0.3 }] })
  await setBackendNow(nyInstant('2026-12-16T10:00'))
  const split = await api('POST', '/api/stock-splits', {
    symbol: 'MNOX', effectiveDate: '2026-12-16', ratioOld: 8, ratioNew: 1, note: null,
    optionAdjustments: [{ expirationDate: '2027-01-15', strike: '15', optionType: 'CALL', newSymbol: 'MNOX1' }],
  })
  await close('2026-12-16', { MNOX: [82] })
  await close('2026-12-18', { MNOX: [83] })
  await setBackendNow(nyInstant('2026-12-18T16:30'))
  await api('POST', `/api/stock-splits/${String(split.id)}/fraction-cash`, { amount: '41.00', receivedDate: '2026-12-18', note: null })
}

// ------------------------------------------------------------------------------------------------ page helpers

const NOW = '2026-12-18T16:45'
const id = (scope: Page | Locator, testId: string): Locator => scope.getByTestId(testId)
const custom = (from: string, to: string): string => `?range=CUSTOM&startDate=${from}&endDate=${to}`

async function open(page: Page, search = ''): Promise<void> {
  await fixNow(page, nyInstant(NOW))
  await page.goto(`/performance${search}`)
  await expect(id(page, 'perf-cards')).toBeVisible()
}

/** Picks 自定义 on the page (no reload). */
async function pickCustom(page: Page, from: string, to: string): Promise<void> {
  await id(page, 'perf-range-CUSTOM').click()
  await id(page, 'perf-start-date').fill(from)
  await id(page, 'perf-end-date').fill(to)
  await id(page, 'perf-custom-submit').click()
}

async function expand(page: Page): Promise<void> {
  await expect(id(page, 'perf-breakdown')).toHaveCount(0)
  await id(page, 'perf-range-pnl').click()
  await expect(id(page, 'perf-breakdown')).toBeVisible()
}

async function expectSource(page: Page, key: string, label: string, [realized, change, from, to, pnl]: Source): Promise<void> {
  const row = id(page, `perf-breakdown-source-row-${key}`)
  await expect(row.locator('td').first()).toHaveText(label)
  await expect(id(row, 'perf-breakdown-realized')).toHaveText(realized)
  await expect(id(row, 'perf-breakdown-unrealized')).toHaveText(change)
  await expect(id(row, 'perf-breakdown-unrealized-range')).toHaveText(`期初 ${from} → 期末 ${to}`)
  await expect(id(row, 'perf-breakdown-pnl')).toHaveText(pnl)
}

/** Card + the whole table "来自哪里", incl. which rows exist and in which order. */
async function expectBreakdown(page: Page, e: Expected): Promise<void> {
  await expect(id(page, 'perf-range-pnl')).toHaveText(e.rangePnl)
  await expectSource(page, 'stock', '股票', e.stock)
  await expectSource(page, 'option', '期权', e.option)
  await expectSource(page, 'total', '合计', e.total)
  expect(e.total[4], 'the total row equals the card').toBe(e.rangePnl)
  const rows = page.locator('[data-testid^="perf-breakdown-source-row-"]')
  await expect(rows.locator('td:first-child')).toHaveText(
    e.pending === undefined ? ['股票', '期权', '合计'] : ['股票', '期权', '待入账零股', '合计'],
  )
  const note = id(page, 'perf-breakdown-pending-fraction-note')
  if (e.pending === undefined) {
    await expect(note).toHaveCount(0)
  } else {
    const row = id(page, 'perf-breakdown-source-row-pending-fraction')
    await expect(row.locator('td')).toHaveText(['待入账零股', DASH, DASH, e.pending])
    await expect(note).toHaveText(PENDING_NOTE)
  }
  await expect(id(page, 'perf-breakdown-note')).toHaveText(REALIZED_NOTE)
}

/** Table "怎么算的": 期初, 期末, 变化 of 总值, 净投入, 累计盈亏. */
async function expectValues(page: Page, rows: [string, string, string][]): Promise<void> {
  const keys = ['total', 'net-invested', 'pnl']
  const labels = ['总值', '净投入', '累计盈亏']
  for (const [i, cells] of rows.entries()) {
    await expect(id(page, `perf-breakdown-value-row-${keys[i]!}`).locator('td')).toHaveText([labels[i]!, ...cells])
  }
}

async function colorOf(l: Locator): Promise<'green' | 'red' | 'other'> {
  const [r = 0, g = 0] = (await l.evaluate((e) => getComputedStyle(e).color)).match(/\d+/g)?.map(Number) ?? []
  return g > r + 40 ? 'green' : r > g + 40 ? 'red' : 'other'
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-066 区间盈亏的说明和拆分', () => {
  test('AC1: 12-14 ~ 12-15 卡片 −120.65，点开后两张表、小字、颜色正确；已实现 = 盈亏汇总页 12-15', async ({ page }) => {
    await seedJia()
    await open(page, custom('2026-12-14', '2026-12-15'))
    await expect(id(page, 'perf-breakdown')).toHaveCount(0) // collapsed by default
    await expect(id(page, 'perf-range-pnl-card')).toContainText('查看拆分')
    await expand(page)
    await expect(id(page, 'perf-breakdown')).toContainText('怎么算的')
    await expect(id(page, 'perf-breakdown')).toContainText('来自哪里')
    await expect(id(page, 'perf-breakdown-value-table').locator('th')).toHaveText([
      '', '期初（2026-12-14 收盘）', '期末（2026-12-15 收盘）', '变化',
    ])
    await expect(id(page, 'perf-breakdown-source-table').locator('th')).toHaveText(['', '已实现', '未实现的变化', '合计'])
    await expectValues(page, [
      ['30,048.70', '27,928.05', m('2,120.65')],
      ['30,000.00', '28,000.00', m('2,000.00')],
      ['+48.70', m('71.95'), m('120.65')],
    ])
    await expectBreakdown(page, AC1)

    const change = (row: string): Locator => id(id(page, `perf-breakdown-value-row-${row}`), 'perf-breakdown-change')
    expect(await colorOf(change('total'))).toBe('other')
    expect(await colorOf(change('net-invested'))).toBe('other')
    expect(await colorOf(change('pnl'))).toBe('red')
    const option = id(page, 'perf-breakdown-source-row-option')
    expect(await colorOf(id(option, 'perf-breakdown-realized'))).toBe('green')
    expect(await colorOf(id(option, 'perf-breakdown-unrealized'))).toBe('red')
    expect(await colorOf(id(option, 'perf-breakdown-pnl'))).toBe('green')
    await test.info().attach('AC1-breakdown', { body: await id(page, 'performance-page').screenshot(), contentType: 'image/png' })

    await id(page, 'perf-range-pnl').click()
    await expect(id(page, 'perf-breakdown')).toHaveCount(0)

    await page.goto('/pnl-summary?startDate=2026-12-15&endDate=2026-12-15')
    await expect(id(page, 'pnl-total')).toHaveText('+68.70')
    await expect(id(page, 'pnl-total-breakdown')).toContainText('+68.70')
  })

  test('AC2: 12-16 ~ 12-18 指派 +10.00；中间的缺口不影响', async ({ page }) => {
    await seedJia()
    await open(page, custom('2026-12-16', '2026-12-18'))
    await expect(id(page, 'perf-gap-count')).toHaveText('1')
    await expand(page)
    await expectBreakdown(page, AC2)
    await expectValues(page, [
      ['28,078.05', '28,088.05', '+10.00'],
      ['28,000.00', '28,000.00', '0.00'],
      ['+78.05', '+88.05', '+10.00'],
    ])
  })

  test('AC3: 选"全部"，问号悬停和点按都只打开说明，不展开拆分；+39.35、累计 +88.05、期初 +48.70', async ({ page }) => {
    await seedJia()
    await open(page)
    await expect(id(page, 'perf-range').locator('.ant-radio-button-wrapper-checked')).toHaveText('全部')
    const help = id(page, 'perf-range-pnl-help')
    const text = id(page, 'perf-range-pnl-help-text')
    await expect(text).toHaveCount(0)
    await help.hover()
    await expect(text).toBeVisible()
    await expect(text.locator('> div')).toHaveText([
      '区间盈亏 = 期末累计盈亏 − 期初累计盈亏。',
      '累计盈亏 = 总值 − 净投入，所以入金、出金不算盈亏。账户费用不减少净投入，算作亏损。股息、利息不增加净投入，算作盈利。', // FEAT-067, FEAT-068
      '期初是所选范围内第一个有收盘总值的日期（2026-12-14 收盘），那天和更早的盈亏不算在内。',
      '选"全部"时也一样，而且期初可能晚于账户的第一条记录，所以和曲线上的累计盈亏不同，相差的就是期初的累计盈亏。',
    ])
    await expect(id(page, 'perf-breakdown')).toHaveCount(0)
    await help.click()
    await text.click() // clicks inside the bubble do not reach the card either
    await expect(id(page, 'perf-breakdown')).toHaveCount(0)
    await page.mouse.move(0, 0)

    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+88.05')
    await expand(page)
    await expectBreakdown(page, AC3)
    await expect(id(id(page, 'perf-breakdown-value-row-pnl'), 'perf-breakdown-from')).toHaveText('+48.70')
  })

  test('键盘：聚焦问号打开说明；"查看拆分"用 Enter 展开、Space 收起；在问号上按 Enter 不展开', async ({ page }) => {
    await seedJia()
    await open(page)
    const help = id(page, 'perf-range-pnl-help')
    const toggle = id(page, 'perf-breakdown-toggle')
    await help.focus()
    await expect(id(page, 'perf-range-pnl-help-text')).toBeVisible()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Space')
    await expect(id(page, 'perf-breakdown')).toHaveCount(0)
    await page.keyboard.press('Tab')
    await expect(toggle).toBeFocused()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await page.keyboard.press('Enter')
    await expect(id(page, 'perf-breakdown')).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(toggle).toBeFocused()
    await page.keyboard.press('Space')
    await expect(id(page, 'perf-breakdown')).toHaveCount(0)
  })

  test('AC7: 待入账零股行：拆股当天 −40.00、到账区间 +40.00，跨过整个拆股时没有这一行', async ({ page }) => {
    await seedBing()
    await open(page, custom('2026-12-15', '2026-12-16'))
    await expand(page)
    const day15: Source = ['0.00', '+30.00', '+19.35', '+49.35', '+30.00']
    await expectBreakdown(page, {
      rangePnl: m('36.00'),
      stock: ['0.00', m('26.00'), '+50.00', '+24.00', m('26.00')],
      option: day15,
      total: ['0.00', '+4.00', '+69.35', '+73.35', m('36.00')],
      pending: m('40.00'),
    })
    await pickCustom(page, '2026-12-16', '2026-12-18')
    await expectBreakdown(page, {
      rangePnl: '+53.00',
      stock: ['+1.00', '+12.00', '+24.00', '+36.00', '+13.00'],
      option: ['0.00', '0.00', '+49.35', '+49.35', '0.00'],
      total: ['+1.00', '+12.00', '+73.35', '+85.35', '+53.00'],
      pending: '+40.00',
    })
    await pickCustom(page, '2026-12-15', '2026-12-18')
    await expectBreakdown(page, {
      rangePnl: '+17.00',
      stock: ['+1.00', m('14.00'), '+50.00', '+36.00', m('13.00')],
      option: day15,
      total: ['+1.00', '+16.00', '+69.35', '+85.35', '+17.00'],
    })
  })

  test('AC8: 期初是估算点时，表一期初列头标"估算"，期末没有', async ({ page }) => {
    await seedJia({ mark16: null })
    await open(page, custom('2026-12-16', '2026-12-18'))
    await expand(page)
    const heads = id(page, 'perf-breakdown-value-table').locator('th')
    await expect(heads.nth(1)).toContainText('估算')
    await expect(heads.nth(2)).not.toContainText('估算')
    await expect(id(id(page, 'perf-breakdown-value-row-total'), 'perf-breakdown-from')).toHaveText('28,128.05')
    await expect(id(page, 'perf-range-pnl')).toHaveText(m('40.00'))
    await expect(id(id(page, 'perf-breakdown-source-row-option'), 'perf-breakdown-pnl')).toHaveText('+160.00')
  })

  test('AC9: 不足两个点：区间盈亏 —，不能展开，说明仍可打开且没有日期括号；已展开时显示提示文字', async ({ page }) => {
    await seedJia()
    await open(page, custom('2026-12-17', '2026-12-18'))
    await expect(id(page, 'perf-range-pnl')).toHaveText(DASH)
    await expect(id(page, 'perf-breakdown-toggle')).toHaveCount(0)
    await id(page, 'perf-range-pnl').click()
    await expect(id(page, 'perf-breakdown')).toHaveCount(0)
    await id(page, 'perf-range-pnl-help').hover()
    await expect(id(page, 'perf-range-pnl-help-text')).toContainText('期初是所选范围内第一个有收盘总值的日期，那天和更早的盈亏不算在内。')
    await page.mouse.move(0, 0)

    // opened in another range, then this one
    await pickCustom(page, '2026-12-14', '2026-12-15')
    await expect(id(page, 'perf-range-pnl')).toHaveText(AC1.rangePnl)
    await expand(page)
    await pickCustom(page, '2026-12-17', '2026-12-18')
    await expect(id(page, 'perf-range-pnl')).toHaveText(DASH)
    await expect(id(page, 'perf-breakdown')).toHaveText(UNAVAILABLE)
    await expect(id(page, 'perf-breakdown').locator('table')).toHaveCount(0)
    await pickCustom(page, '2026-12-16', '2026-12-18')
    await expectBreakdown(page, AC2)
  })

  test('AC9: 没有任何记录的账户仍显示原来的空状态，区间盈亏 —，没有拆分', async ({ page }) => {
    await fixNow(page, nyInstant('2026-12-14T09:00'))
    await page.goto('/performance')
    await expect(id(page, 'perf-empty')).toHaveText(EMPTY)
    await expect(id(page, 'perf-range-pnl')).toHaveText(DASH) // FEAT-069: the cards stay
    await expect(id(page, 'perf-breakdown-toggle')).toHaveCount(0)
    await expect(id(page, 'perf-breakdown')).toHaveCount(0)
  })

  test('AC10 + AC6: 换范围、换到全部账户都保持展开并更新数字；全部账户没有分账户的行', async ({ page }) => {
    await seedJia({ withYi: true })
    await open(page, custom('2026-12-14', '2026-12-15'))
    await expand(page)
    await expectBreakdown(page, AC1)
    await pickCustom(page, '2026-12-16', '2026-12-18')
    await expectBreakdown(page, AC2)
    await id(page, 'perf-range-ALL').click()
    await expectBreakdown(page, AC3)
    await pickCustom(page, '2026-12-14', '2026-12-15')
    await expectBreakdown(page, AC1)

    await id(page, 'account-switcher').click()
    await id(page, 'account-option-all').click()
    await expect(id(page, 'perf-account-name')).toHaveText('全部账户')
    await expectBreakdown(page, AC6) // exactly 股票 / 期权 / 合计
    await expectValues(page, [
      ['30,048.70', '29,323.05', m('725.65')],
      ['30,000.00', '29,380.00', m('620.00')],
      ['+48.70', m('56.95'), m('105.65')],
    ])
    await expect(id(page, 'perf-breakdown')).not.toContainText(JIA)
    await expect(id(page, 'perf-breakdown')).not.toContainText(YI)
  })

  test('展开时加载失败：显示错误和"重新加载"，没有旧数字；恢复后拆分仍展开', async ({ page }) => {
    await seedJia()
    await open(page, custom('2026-12-14', '2026-12-15'))
    await expand(page)
    const url = (u: URL): boolean => u.pathname === '/api/account-value-history'
    await page.route(url, (r) =>
      r.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: '/api/account-value-history',
          timestamp: '2026-12-18T21:45:00Z', details: [],
        }),
      }),
    )
    await pickCustom(page, '2026-12-16', '2026-12-18')
    await expect(id(page, 'perf-error')).toBeVisible()
    await expect(id(page, 'perf-retry')).toHaveText('重新加载')
    await expect(id(page, 'perf-breakdown')).toHaveCount(0)
    await page.unroute(url)
    await id(page, 'perf-retry').click()
    await expectBreakdown(page, AC2)
  })
})

test.describe('FEAT-066 手机宽度 375px', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true })

  test('点按问号只打开说明；展开拆分不撑宽页面，表格在自己的区域内横向滚动', async ({ page }) => {
    await seedJia()
    await open(page, custom('2026-12-14', '2026-12-15'))
    const width = (): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth)
    const before = await width()

    await id(page, 'perf-range-pnl-help').tap()
    const text = id(page, 'perf-range-pnl-help-text')
    await expect(text).toBeVisible()
    await expect(id(page, 'perf-breakdown')).toHaveCount(0)
    await page.waitForTimeout(500) // opening animation
    const tip = await text.boundingBox()
    expect(tip!.x, 'the help is not cut off on the left').toBeGreaterThanOrEqual(0)
    expect(tip!.x + tip!.width, 'the help is not cut off on the right').toBeLessThanOrEqual(375)
    await id(page, 'perf-total-value').tap() // closes the help
    await expect(text).toBeHidden()

    await id(page, 'perf-range-pnl').tap()
    await expectBreakdown(page, AC1)
    expect(await width(), 'the breakdown does not widen the page').toBeLessThanOrEqual(before)
    const page_ = (await id(page, 'performance-page').boundingBox())!
    for (const table of ['perf-breakdown-value-table', 'perf-breakdown-source-table']) {
      // the scrolling element is a wrapper around the antd table: the nearest ancestor that scrolls horizontally
      const scroller = id(page, table).locator('xpath=ancestor-or-self::*[contains(@style, "overflow")][1]')
      const box = (await scroller.boundingBox())!
      expect(box.x, `${table} stays inside the page area (left)`).toBeGreaterThanOrEqual(page_.x)
      expect(box.x + box.width, `${table} stays inside the page area (right)`).toBeLessThanOrEqual(page_.x + page_.width)
      // the last column can be reached by scrolling inside the table
      await scroller.evaluate((e) => { e.scrollLeft = e.scrollWidth })
      const [overflow, left, max] = await scroller.evaluate((e) => [getComputedStyle(e).overflowX, e.scrollLeft, e.scrollWidth - e.clientWidth] as const)
      expect(overflow).toBe('auto')
      expect(Math.abs(left - max), `${table} scrolls to its end`).toBeLessThanOrEqual(1)
      const last = (await id(page, table).locator('tbody tr:last-child td').last().boundingBox())!
      expect(last.x, `${table}: last column visible (left)`).toBeGreaterThanOrEqual(box.x)
      expect(last.x + last.width, `${table}: last column reachable`).toBeLessThanOrEqual(box.x + box.width + 1)
    }
    expect(await width(), 'still not wider after scrolling the tables').toBeLessThanOrEqual(before)
    await test.info().attach('375px-breakdown', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
