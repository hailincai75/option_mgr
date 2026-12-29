import { expect, type Locator, type Page } from '@playwright/test'
import { BACKEND_URL, setApiAccount } from './backend'
import { fixNow, nyInstant, setBackendNow } from './clock'
import { apiTransfer, MINUS } from './fixtures'

/**
 * FEAT-068 / FEAT-070: scenarios H and J of the requirements, entered through REST day by day with the 16:20 records of
 * every trading day. Fictional tickers and accounts; December = EST; now = 2026-12-29 10:05, ZEXA 51.00.
 *
 *   H 测试甲 (1)  12-14 deposit 10,000.00 (#1), BUY 100 ZEXA 5,000.00, STO ZEXA 2027-01-15 55C 149.35;
 *                12-21 11:00 X = deposit 45.00 "分红" (#2); 12-22 interest 3.20 (#3); 12-23 fee 25.00 (#4); 12-28 BTC 80.65
 *     测试乙 (2)  12-14 deposit 2,000.00; 12-22 interest 1.80
 *   J 测试甲      as H with X a dividend of ZEXA, plus 12-16 BUY 50 QRTV 1,000.00, 12-17 SELL 50 for 1,030.00;
 *                12-24 dividends QRTV 12.00 (#5), MNOX 8.00 (#6), without a symbol 5.00 (#7)
 *     测试乙      as H, plus 12-24 dividend ZEXA 2.00 (#10)
 */
export const JIA = '测试甲'
export const YI = '测试乙'
export const DASH = '—'
export const NOW = '2026-12-29T10:05'
export const X_TIME = '2026-12-21T11:00'
export const X_REMARK = '分红'

const OCC = 'ZEXA270115C00055000'

export const m = (v: string): string => `${MINUS}${v}`
export const id = (scope: Page | Locator, testId: string): Locator => scope.getByTestId(testId)

export async function api(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const r = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? (JSON.parse(text) as Record<string, unknown>) : {}
}

/** Fake CBOE at `local`; the 55C quoted mark ± 0.05 (null = not quoted). QRTV is always 20.00. */
async function sources(local: string, zexa: number, mark: number | null): Promise<void> {
  const quote = (symbol: string, price: number, options: unknown[]): unknown => ({
    httpStatus: 200,
    body: {
      timestamp: `${local.replace('T', ' ')}:00`,
      data: { symbol, current_price: price, bid: null, ask: null, prev_day_close: 50, options },
    },
  })
  const options = mark === null ? [] : [{ option: OCC, bid: +(mark - 0.05).toFixed(2), ask: +(mark + 0.05).toFixed(2) }]
  await api('PUT', '/api/test-support/market-data/sources', {
    finnhubKeyPresent: true, cboe: { ZEXA: quote('ZEXA', zexa, options), QRTV: quote('QRTV', 20, []) }, finnhub: {},
  })
}

async function close(day: string, zexa: number, mark: number | null): Promise<void> {
  await sources(`${day}T16:15`, zexa, mark)
  await setBackendNow(nyInstant(`${day}T16:20`))
  const t = await api('POST', '/api/test-support/market-data/tick')
  if (t.ran !== true || t.trigger !== 'CLOSE') throw new Error(`close ${day} did not run: ${JSON.stringify(t)}`)
}

const stock = (type: 'BUY' | 'SELL', symbol: string, shares: number, amount: string, tradedAtLocal: string): Promise<unknown> =>
  api('POST', '/api/stock-trades', { type, symbol, shares, amount, tradedAtLocal, note: null })

const CALL55 = { symbol: 'ZEXA', expirationDate: '2027-01-15', strike: '55', optionType: 'CALL', contracts: 1 }

/** Ends at {@link NOW} with fresh quotes and API account 1. `x` = X as it is entered. */
async function seed(j: boolean, x: 'DEPOSIT' | 'DIVIDEND', withYi: boolean): Promise<void> {
  await setBackendNow(nyInstant('2026-12-14T10:05'))
  await api('PUT', '/api/accounts/1', { name: JIA, brokerNote: null })
  await apiTransfer('DEPOSIT', '10000.00', '2026-12-14T09:35')
  await stock('BUY', 'ZEXA', 100, '5000.00', '2026-12-14T09:40')
  await api('POST', '/api/option-trades', {
    ...CALL55, action: 'STO', netAmount: '149.35', tradedAtLocal: '2026-12-14T10:00', multiplier: 100, note: null,
  })
  await close('2026-12-14', 50, 1.4)
  await close('2026-12-15', 50, 1.4)
  await setBackendNow(nyInstant('2026-12-16T10:05'))
  if (j) await stock('BUY', 'QRTV', 50, '1000.00', '2026-12-16T10:00')
  await close('2026-12-16', 50, 1.4)
  await setBackendNow(nyInstant('2026-12-17T10:05'))
  if (j) await stock('SELL', 'QRTV', 50, '1030.00', '2026-12-17T10:00')
  await close('2026-12-17', 50, 1.4)
  await close('2026-12-18', 50, 1.4)
  await setBackendNow(nyInstant('2026-12-21T11:05'))
  await apiTransfer(x, '45.00', X_TIME, X_REMARK, x === 'DIVIDEND' ? 'ZEXA' : undefined)
  await close('2026-12-21', 49.5, 1.2)
  await setBackendNow(nyInstant('2026-12-22T10:05'))
  await apiTransfer('INTEREST', '3.20', '2026-12-22T10:00')
  await close('2026-12-22', 49.5, 1.2)
  await setBackendNow(nyInstant('2026-12-23T10:05'))
  await apiTransfer('FEE', '25.00', '2026-12-23T10:00')
  await close('2026-12-23', 49.5, 1.2)
  await setBackendNow(nyInstant('2026-12-24T10:05'))
  if (j) {
    await apiTransfer('DIVIDEND', '12.00', '2026-12-24T10:00', null, 'QRTV')
    await apiTransfer('DIVIDEND', '8.00', '2026-12-24T10:00', null, 'MNOX')
    await apiTransfer('DIVIDEND', '5.00', '2026-12-24T10:00')
  }
  await close('2026-12-24', 49.5, 1.2)
  await setBackendNow(nyInstant('2026-12-28T10:05'))
  await api('POST', '/api/option-trades/closes', {
    ...CALL55, action: 'BTC', netAmount: '80.65', tradedAtLocal: '2026-12-28T10:00', note: null,
  })
  await close('2026-12-28', 51, null)
  await setBackendNow(nyInstant(NOW))
  if (withYi) {
    await api('POST', '/api/accounts', { name: YI, brokerNote: null })
    setApiAccount(2)
    await apiTransfer('DEPOSIT', '2000.00', '2026-12-14T09:40')
    await apiTransfer('INTEREST', '1.80', '2026-12-22T10:00')
    if (j) await apiTransfer('DIVIDEND', '2.00', '2026-12-24T10:00', null, 'ZEXA')
    setApiAccount(1)
  }
  await sources(NOW, 51, null)
  await api('POST', '/api/market-data/refresh')
}

/** Scenario H, 测试甲; `dividend` = X is already a dividend of ZEXA (the start of acceptance 2–8). */
export const seedH = (x: 'deposit' | 'dividend', { withYi = false }: { withYi?: boolean } = {}): Promise<void> =>
  seed(false, x === 'dividend' ? 'DIVIDEND' : 'DEPOSIT', withYi)

/** Scenario J, both accounts. */
export const seedJ = (): Promise<void> => seed(true, 'DIVIDEND', true)

// ------------------------------------------------------------------------------------------------ pages

export async function go(page: Page, path: string, now = NOW): Promise<void> {
  await fixNow(page, nyInstant(now))
  await page.goto(path)
}

/** The visible dialog of an antd modal (its test id is on a zero-size root). */
export const dialog = (page: Page, testId: string): Locator => id(page, testId).getByRole('dialog')

/** Waits for the end of the opening animation: a click during it can miss the button, which is still moving. */
export async function dialogSettled(d: Locator): Promise<void> {
  await expect(d).toBeVisible()
  await expect(d).not.toHaveClass(/ant-zoom/)
}

export async function submitEdit(d: Locator): Promise<void> {
  await id(d, 'transfer-edit-submit').click()
  await expect(d).toBeHidden()
}

export async function colorOf(l: Locator): Promise<'green' | 'red' | 'other'> {
  const [r = 0, g = 0] = (await l.evaluate((e) => getComputedStyle(e).color)).match(/\d+/g)?.map(Number) ?? []
  return g > r + 40 ? 'green' : r > g + 40 ? 'red' : 'other'
}

/** Marks the document; {@link expectNoReload} fails if it was loaded again since. */
export async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __noReload: boolean }).__noReload = true
  })
}

export async function expectNoReload(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
}

/** Cell texts of every row that matches `selector`. */
export async function expectCells(page: Page, selector: string, rows: string[][]): Promise<void> {
  await expect
    .poll(() =>
      page.locator(selector).evaluateAll((trs) =>
        trs.map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim() ?? '')),
      ),
    )
    .toEqual(rows)
}

/** "累计盈亏的组成" of 总览. */
export const expectComposition = (page: Page, rows: string[][]): Promise<void> =>
  expectCells(page, '[data-testid^="pnl-composition-row-"]', rows)

/** Full-page screenshot in the report; also as a file in the directory E2E_SHOTS, if set. */
export async function shot(page: Page, attach: (name: string, body: Buffer) => Promise<void>, name: string): Promise<void> {
  await page.waitForTimeout(1_000) // drawing animation
  const dir = process.env.E2E_SHOTS
  await attach(name, await page.screenshot({ fullPage: true, ...(dir ? { path: `${dir}/${name}.png` } : {}) }))
}
