import type { Locator, Page } from '@playwright/test'
import { fixNow, nyInstant } from '../support/clock'
import { expect, MINUS, test } from '../support/fixtures'
import { link, NOW, seedJia, seedYi, setQuotes, T, trade } from '../support/rollChains'

/**
 * FEAT-024 展期链 (docs/requirements/FEAT-024-single-leg-roll.md, Q350–Q353; contract docs/api/FEAT-024.md): what the
 * user sees and does on 策略 → 展期链. Exact JSON, link rules, boundaries, "other numbers unchanged" (AC 9) and the
 * upgrade are in backend/.../systemtest/Feat024RollChain*SystemTest.
 *
 * Scenario R of the requirement, "today" fixed at 2026-12-28 10:00 New York, fictional tickers. Account 甲 (1): option
 * trade ids 1–18 in the order Z1, Z0, Z2–Z5, B1–B5, C1, C2, C3, C3b, C4–C6. Account 乙 (2): QFZ with the 8 : 1 reverse
 * split, ZWLK. QFZ has no quote. Test ids: docs/architecture.md "展期链（FEAT-024）".
 */

const DASH = '—'
const HINT =
  '累计净收 = 链内卖出实收 − 买回实付。按标的卡片包含该标的全部期权和股票，所以数字可能不同；卡片的"净权利金"只算当前持仓。'

/** 状态, 展期次数, 累计净收, 当前 / 最终, kind, 已实现, 当前合约, 起止日期. */
type Chain = [string, string, string, string, string, string, string, string]
const ZEXA: Chain = ['进行中', '展期 2 次', '+244.75', '+124.75', '当前', '+54.40', 'ZEXA 2027-01-15 52 C 空头 1 张', '2026-10-20 至今']
const ZEXA_CUT: Chain = ['进行中', '展期 1 次', '+280.05', '+160.05', '当前', '+89.70', 'ZEXA 2027-01-15 52 C 空头 1 张', '2026-11-18 至今']
const QRTV: Chain = ['已结束 · 被指派', '展期 1 次', '+80.05', '+80.05', '最终', '+80.05', '', '2026-11-02 至 2026-12-18']
const IXQZ: Chain = ['进行中', '展期 2 次', '+230.00', '+80.00', '当前', '+20.00', 'IXQZ 2027-01-15 32 C 空头 3 张', '2026-11-03 至今']
const QFZ: Chain = ['进行中', '展期 1 次', '+55.05', DASH, '当前', '+9.70', 'QFZ1 2027-01-15 5 C 空头 1 张', '2026-11-04 至今']
const ZWLK: Chain = ['已结束 · 作废', '展期 1 次', '+85.05', '+85.05', '最终', '+85.05', '', '2026-11-02 至 2026-12-18']

// ------------------------------------------------------------------------------------------------ REST seeding

/** Account 甲: ZWLK short put rolled every week, 7 automatic rolls (15 records), still open until 2027-01-08. */
async function seedLongChain(): Promise<void> {
  const exp = ['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27', '2026-12-04', '2026-12-11', '2026-12-18', '2027-01-08']
  const days = ['2026-11-04', '2026-11-11', '2026-11-18', '2026-11-25', '2026-12-02', '2026-12-09', '2026-12-16']
  await trade(`STO 1 ZWLK ${exp[0]} 20P 1150.35 2026-11-02T10:00`)
  for (const [i, day] of days.entries()) {
    await trade(`BTC 1 ZWLK ${exp[i]} 20P 1020.65 ${day}T10:00`)
    await trade(`STO 1 ZWLK ${exp[i + 1]} 20P 1150.35 ${day}T10:05`)
  }
}

// ------------------------------------------------------------------------------------------------ page helpers

const id = (scope: Page | Locator, testId: string): Locator => scope.getByTestId(testId)
const neg = (s: string): string => `${MINUS}${s}`

async function openRolls(page: Page, search = ''): Promise<void> {
  await fixNow(page, nyInstant(NOW))
  await page.goto(`/strategies?tab=rolls${search}`)
  await expect(id(page, 'rolls-page')).toBeVisible()
}

const chainRow = (page: Page, symbol: string): Locator => page.locator(`[data-testid="roll-chain-row"][data-symbol="${symbol}"]`)
const suggestion = (page: Page, close: number): Locator => page.locator(`[data-testid="rolls-suggestion-row"][data-close-trade-id="${close}"]`)
const check = (scope: Locator, testId: string, open: number): Locator => scope.locator(`[data-testid="${testId}"][data-open-trade-id="${open}"]`)

async function expectChain(page: Page, symbol: string, c: Chain): Promise<void> {
  const row = chainRow(page, symbol)
  await expect(row).toHaveCount(1)
  const [status, count, net, pnl, kind, realized, contract, dates] = c
  await expect(id(row, 'roll-chain-status')).toHaveText(status)
  await expect(id(row, 'roll-chain-roll-count')).toHaveText(count)
  await expect(id(row, 'roll-chain-cumulative-net')).toHaveText(net)
  await expect(id(row, 'roll-chain-pnl')).toHaveText(pnl)
  await expect(id(row, 'roll-chain-pnl-kind')).toHaveText(kind)
  await expect(id(row, 'roll-chain-realized')).toHaveText(realized)
  if (contract === '') await expect(id(row, 'roll-chain-open-contract')).toHaveCount(0)
  else await expect(id(row, 'roll-chain-open-contract')).toHaveText([contract])
  await expect(id(row, 'roll-chain-dates')).toHaveText(dates)
}

/** The chains shown, top to bottom. */
async function expectSymbols(page: Page, symbols: string[]): Promise<void> {
  await expect
    .poll(() => id(page, 'roll-chain-row').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-symbol'))))
    .toEqual(symbols)
}

/** Expands the chain (if needed) and returns its detail. */
async function expand(page: Page, symbol: string): Promise<Locator> {
  const row = chainRow(page, symbol)
  const button = id(row, 'roll-chain-expand')
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  const chainId = (await row.getAttribute('data-chain-id')) ?? ''
  const detail = page.locator(`[data-testid="roll-chain-detail"][data-chain-id="${chainId}"]`)
  await expect(detail).toBeVisible()
  return detail
}

/** Detail rows as "time | type | contract | contracts | cash | realized | roll | net of the roll". */
async function expectRows(detail: Locator, rows: string[]): Promise<void> {
  await expect
    .poll(() =>
      detail.getByTestId('roll-row').evaluateAll((trs) =>
        trs.map((tr) =>
          ['time', 'type', 'contract', 'contracts', 'cash', 'realized', 'roll-number', 'roll-net']
            .map((k) => tr.querySelector(`[data-testid="roll-row-${k}"]`)?.textContent?.trim() ?? '')
            .join(' | '),
        ),
      ),
    )
    .toEqual(rows)
}

async function unlinkInPage(page: Page, symbol: string, close: number, open: number): Promise<void> {
  const detail = await expand(page, symbol)
  await detail.locator(`[data-testid="roll-unlink"][data-close-trade-id="${close}"][data-open-trade-id="${open}"]`).click()
  await expect(id(page, 'roll-unlink-summary')).toBeVisible()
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

async function switchToAll(page: Page): Promise<void> {
  await id(page, 'account-switcher').click()
  await id(page, 'account-option-all').click()
  await expect(id(page, 'account-switcher')).toHaveAttribute('data-all-accounts', 'true')
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-024 展期链', () => {
  test('AC1 标签与地址栏、列表、展开：默认按标的不变；ZEXA 链的数字、5 行明细、两次净额；刷新后仍在展期链', async ({ page }) => {
    await seedJia()
    await fixNow(page, nyInstant(NOW))
    await page.goto('/')
    await id(page, 'nav-strategies').click()
    await expect(page).toHaveURL(/\/strategies$/)
    await expect(page.getByRole('tab')).toHaveText(['按标的', '展期链'])
    await expect(page.getByRole('tab', { name: '按标的' })).toHaveAttribute('aria-selected', 'true')
    await expect(id(page, 'underlying-card').first()).toBeVisible()

    await id(page, 'strategies-tab-rolls').click()
    await expect(page).toHaveURL(/\/strategies\?tab=rolls$/)
    await expect(id(page, 'rolls-hint')).toHaveText(HINT)
    await expectSymbols(page, ['ZEXA'])
    await expectChain(page, 'ZEXA', ZEXA)
    expect(await colorOf(id(chainRow(page, 'ZEXA'), 'roll-chain-cumulative-net'))).toBe('green')

    const detail = await expand(page, 'ZEXA')
    await expectRows(detail, [
      `2026-10-20 10:00 | 开仓 STO | ZEXA 2026-11-20 50 C | 1 | +85.35 | ${DASH} |  | `,
      `2026-11-18 10:00 | 平仓 BTC | ZEXA 2026-11-20 50 C | 1 | ${neg('120.65')} | ${neg('35.30')} | 第 1 次 | +29.70`,
      `2026-11-18 10:05 | 开仓 STO | ZEXA 2026-12-18 52 C | 1 | +150.35 | ${DASH} | 第 1 次 | `,
      `2026-12-16 10:00 | 开仓 STO | ZEXA 2027-01-15 52 C | 1 | +190.35 | ${DASH} | 第 2 次 | +129.70`,
      `2026-12-16 10:08 | 平仓 BTC | ZEXA 2026-12-18 52 C | 1 | ${neg('60.65')} | +89.70 | 第 2 次 | `,
    ])
    await expect(id(detail, 'roll-link')).toHaveText([
      '→ STO ZEXA 2026-12-18 52 C 1 张（自动）',
      '→ STO ZEXA 2027-01-15 52 C 1 张（自动）',
    ])
    expect(await colorOf(id(detail, 'roll-row-cash').nth(1))).toBe('red')

    await page.reload()
    await expect(page.getByRole('tab', { name: '展期链' })).toHaveAttribute('aria-selected', 'true')
    await expectChain(page, 'ZEXA', ZEXA)
    await id(page, 'strategies-tab-underlying').click()
    await expect(page).toHaveURL(/\/strategies$/)
    await expect(id(page, 'rolls-page')).toHaveCount(0)
    await expect(id(page, 'underlying-card').first()).toBeVisible()
  })

  test('AC2 提示确认：可能的展期（4）；B2 关联 B3 → QRTV 已结束 · 被指派 +80.05，提示变 3 笔；状态筛选', async ({ page }) => {
    await seedJia()
    await openRolls(page)
    await expect(id(page, 'rolls-suggestions-title')).toHaveText('可能的展期（4）')
    await expect(id(page, 'rolls-suggestion-row')).toHaveCount(4)
    const b2 = suggestion(page, T.B2)
    await expect(id(b2, 'rolls-suggestion-close')).toContainText('QRTV 2026-11-20 45 P')
    await expect(id(b2, 'rolls-suggestion-open')).toHaveCount(1)
    await expect(id(b2, 'rolls-suggestion-open')).toContainText('QRTV 2026-12-18 44 P')
    await expect(id(b2, 'rolls-suggestion-link')).toHaveText('关联所选')
    await expect(id(b2, 'rolls-suggestion-link')).toBeDisabled()
    await check(b2, 'rolls-suggestion-check', T.B3).check()
    await id(b2, 'rolls-suggestion-link').click()

    await expect(id(page, 'rolls-suggestions-title')).toHaveText('可能的展期（3）')
    await expectSymbols(page, ['ZEXA', 'QRTV'])
    await expectChain(page, 'QRTV', QRTV)
    const detail = await expand(page, 'QRTV')
    await expect(id(detail, 'roll-row')).toHaveCount(4) // without B5
    await expect(id(detail, 'roll-row').last()).toContainText('被指派')
    await expect(id(detail, 'roll-link')).toHaveText(['→ STO QRTV 2026-12-18 44 P 1 张（手动）'])

    await id(page, 'rolls-status-ENDED').click()
    await expect(page).toHaveURL(/tab=rolls&status=ENDED/)
    await expectSymbols(page, ['QRTV'])
    await id(page, 'rolls-status-IN_PROGRESS').click()
    await expectSymbols(page, ['ZEXA'])
  })

  test('AC3 候选多选：C2 勾选 C3 + C3b、C4 → C6 后 C5 仍提示 C6；C5 → C6 → +230.00 / +20.00 / +80.00，净额 −90.00、+140.00', async ({ page }) => {
    await seedJia()
    await openRolls(page)
    const c2 = suggestion(page, T.C2)
    await check(c2, 'rolls-suggestion-check', T.C3).check()
    await check(c2, 'rolls-suggestion-check', T.C3b).check()
    await id(c2, 'rolls-suggestion-link').click()
    await expect(c2).toHaveCount(0)
    for (const close of [T.C4, T.C5]) {
      const row = suggestion(page, close)
      await check(row, 'rolls-suggestion-check', T.C6).check()
      await id(row, 'rolls-suggestion-link').click()
      await expect(row).toHaveCount(0)
      if (close === T.C4) await expect(suggestion(page, T.C5)).toBeVisible()
    }
    await expect(id(page, 'rolls-suggestions-title')).toHaveText('可能的展期（1）')
    await expectSymbols(page, ['IXQZ', 'ZEXA'])
    await expectChain(page, 'IXQZ', IXQZ)
    const detail = await expand(page, 'IXQZ')
    await expect(id(detail, 'roll-row-roll-net')).toHaveText([neg('90.00'), '+140.00'])
    await expect(id(detail, 'roll-link')).toHaveCount(4)
  })

  test('不是展期：取消该行全部候选，不成链，刷新后也不再提示；全部处理完后提示区隐藏', async ({ page }) => {
    await seedJia()
    await openRolls(page)
    await id(suggestion(page, T.C2), 'rolls-suggestion-dismiss').click()
    await expect(id(page, 'rolls-suggestions-title')).toHaveText('可能的展期（3）')
    await expectSymbols(page, ['ZEXA'])
    await page.reload()
    await expect(id(page, 'rolls-suggestions-title')).toHaveText('可能的展期（3）')
    await expect(suggestion(page, T.C2)).toHaveCount(0)
    for (const close of [T.B2, T.C4, T.C5]) {
      await id(suggestion(page, close), 'rolls-suggestion-dismiss').click()
      await expect(suggestion(page, close)).toHaveCount(0)
    }
    await expect(id(page, 'rolls-suggestions')).toHaveCount(0)
  })

  test('AC7 取消关联（二次确认，先返回不变）→ +280.05 / +160.05，刷新不恢复；手动关联对话框关联回来 → 验收 1 的数字', async ({ page }) => {
    await seedJia()
    await openRolls(page)
    await unlinkInPage(page, 'ZEXA', T.Z2, T.Z3)
    await expect(id(page, 'roll-unlink-summary')).toContainText('ZEXA 2026-12-18 52 C')
    await id(page, 'roll-unlink-cancel').click()
    await expect(id(page, 'roll-unlink-summary')).toHaveCount(0)
    await expectChain(page, 'ZEXA', ZEXA)
    await unlinkInPage(page, 'ZEXA', T.Z2, T.Z3)
    await id(page, 'roll-unlink-confirm').click()
    await expectChain(page, 'ZEXA', ZEXA_CUT)
    await page.reload()
    await expectChain(page, 'ZEXA', ZEXA_CUT)
    await expect(id(page, 'rolls-suggestions-title')).toHaveText('可能的展期（4）')
    await expect(suggestion(page, T.Z2)).toHaveCount(0)

    await expect(id(page, 'rolls-manual-open')).toHaveText('手动关联')
    await id(page, 'rolls-manual-open').click()
    const closes = id(page, 'roll-manual-close-row')
    await expect
      .poll(() => closes.evaluateAll((rows) => rows.map((r) => Number(r.getAttribute('data-trade-id')))))
      .toEqual([T.C5, T.C4, T.Z2, T.C2, T.B2])
    await page.locator(`[data-testid="roll-manual-close-row"][data-trade-id="${T.Z2}"]`).click()
    const opens = id(page, 'roll-manual-opens')
    await expect(id(opens, 'roll-manual-open')).toHaveCount(2)
    await expect(id(opens, 'roll-manual-open').first()).toContainText('ZEXA 2026-12-18 52 C')
    await expect(id(opens, 'roll-manual-open-note').first()).toHaveText('以前取消过')
    await check(opens, 'roll-manual-check', T.Z3).check()
    await id(page, 'roll-manual-submit').click()
    await expect(id(page, 'roll-manual-submit')).toHaveCount(0)
    await expectChain(page, 'ZEXA', ZEXA)
    const detail = await expand(page, 'ZEXA')
    await expect(id(detail, 'roll-link').first()).toHaveText('→ STO ZEXA 2026-12-18 52 C 1 张（手动）')
  })

  test('AC4 + AC5 账户乙：QFZ 穿过合股（当前 — 无报价、拆股调整行 0.00）；ZWLK 作废行只有 1 张 +60.35；没有提示区', async ({ page }) => {
    await seedYi()
    await openRolls(page)
    await expect(id(page, 'rolls-empty')).toHaveText('还没有展期链') // account 1 has no trades
    await id(page, 'account-switcher').click()
    await id(page, 'account-option-2').click()
    await expect(id(page, 'account-current')).toHaveText('乙')
    await page.goto('/strategies?tab=rolls')
    await expectSymbols(page, ['QFZ', 'ZWLK'])
    await expectChain(page, 'QFZ', QFZ)
    await expect(id(chainRow(page, 'QFZ'), 'roll-chain-pnl-reason')).toHaveText('无报价')
    await expect(id(page, 'rolls-suggestions')).toHaveCount(0)
    const qfz = await expand(page, 'QFZ')
    await expectRows(qfz, [
      `2026-11-04 10:00 | 开仓 STO | QFZ 2026-12-18 5 C | 1 | +30.35 | ${DASH} |  | `,
      `2026-11-25 10:00 | 平仓 BTC | QFZ 2026-12-18 5 C | 1 | ${neg('20.65')} | +9.70 | 第 1 次 | +24.70`,
      `2026-11-25 10:05 | 开仓 STO | QFZ 2027-01-15 5 C | 1 | +45.35 | ${DASH} | 第 1 次 | `,
      '2026-12-07 09:30 | 拆股调整 | QFZ 2027-01-15 5 C → QFZ1 2027-01-15 5 C（合股 8 : 1） | 1 | 0.00 | 0.00 |  | ',
    ])
    await expectChain(page, 'ZWLK', ZWLK)
    const zwlk = await expand(page, 'ZWLK')
    await expect(id(zwlk, 'roll-row')).toHaveCount(4) // X1, X2, X3, expiration; not X4
    const exp = zwlk.locator('[data-testid="roll-row"][data-type="EXPIRED"]')
    await expect(id(exp, 'roll-row-type')).toHaveText('作废')
    await expect(id(exp, 'roll-row-contracts')).toHaveText('1')
    await expect(id(exp, 'roll-row-realized')).toHaveText('+60.35')
  })

  test('AC8 + 自动更新：不刷新页面，立即刷新行情后当前盈亏变化；在交易列表删除 Z4 后变 已结束 · 平仓 +54.40；删除 C6 的审计列出 2 个移除的关联', async ({ page }) => {
    await seedJia()
    await link(T.C4, T.C6)
    await link(T.C5, T.C6)
    await fixNow(page, nyInstant('2026-12-28T10:30'))
    await page.goto('/strategies?tab=rolls')
    await expectChain(page, 'ZEXA', ZEXA)
    await setQuotes(1)
    await id(page, 'nav-positions').click()
    const refreshed = page.waitForResponse((r) => r.url().includes('/api/market-data/refresh') && r.request().method() === 'POST')
    await id(page, 'market-data-refresh').click()
    expect((await refreshed).status()).toBe(200)
    await id(page, 'nav-strategies').click()
    await id(page, 'strategies-tab-rolls').click()
    await expect(id(chainRow(page, 'ZEXA'), 'roll-chain-pnl')).toHaveText('+144.75') // 54.40 + (190.35 − 100.00)

    for (const [trade, contract] of [[T.Z4, 'ZEXA 2027-01-15 52 C'], [T.C6, 'IXQZ 2027-01-15 32 C']] as const) {
      await id(page, 'nav-trades').click()
      const row = page.locator(`[data-testid="trade-row"][data-trade-id="${trade}"]`)
      await expect(row).toContainText(contract)
      await id(row, 'trade-delete').click()
      await id(page, 'trade-delete-confirm').click()
      await expect(row).toHaveCount(0)
    }
    await id(page, 'nav-strategies').click()
    await id(page, 'strategies-tab-rolls').click()
    await expectChain(page, 'ZEXA', ['已结束 · 平仓', '展期 1 次', '+54.40', '+54.40', '最终', '+54.40', '', '2026-10-20 至 2026-12-16'])
    await id(page, 'nav-audit').click()
    await expect(id(id(page, 'audit-row').first(), 'audit-cell-side-effects-line')).toHaveText([
      '移除展期关联 BTC #16 → STO #18 IXQZ 2027-01-15 32 C',
      '移除展期关联 BTC #17 → STO #18 IXQZ 2027-01-15 32 C',
    ])
  })

  test('AC10 全部账户只读：两个账户的链、账户列、数字不变；没有提示和操作按钮', async ({ page }) => {
    await seedJia()
    await link(T.B2, T.B3)
    await seedYi()
    await openRolls(page)
    await switchToAll(page)
    await page.goto('/strategies?tab=rolls')
    await expectSymbols(page, ['QFZ', 'ZEXA', 'QRTV', 'ZWLK'])
    await expect(id(page, 'roll-chain-account')).toHaveText(['乙', '甲', '甲', '乙'])
    await expect(page.getByRole('columnheader', { name: '账户', exact: true })).toBeVisible()
    await expectChain(page, 'ZEXA', ZEXA)
    await expectChain(page, 'QRTV', QRTV)
    await expectChain(page, 'QFZ', QFZ)
    await expectChain(page, 'ZWLK', ZWLK)
    const detail = await expand(page, 'ZEXA')
    await expect(id(detail, 'roll-link')).toHaveCount(2)
    for (const gone of ['roll-unlink', 'rolls-manual-open', 'rolls-suggestions']) await expect(id(page, gone)).toHaveCount(0)
  })

  test('出错提示：提示已过时（ROLL_SUGGESTION_CHANGED）显示后端文案并重新加载；链加载失败 → 重新加载可恢复', async ({ page }) => {
    await seedJia()
    await openRolls(page)
    await expect(suggestion(page, T.B2)).toBeVisible()
    await link(T.B2, T.B3) // meanwhile linked elsewhere
    await id(suggestion(page, T.B2), 'rolls-suggestion-dismiss').click()
    await expect(id(page, 'rolls-action-error')).toContainText('可能的展期已变化，请刷新后重试')
    await expect(suggestion(page, T.B2)).toHaveCount(0)
    await expectChain(page, 'QRTV', QRTV)

    const url = (u: URL): boolean => u.pathname === '/api/option-rolls/chains'
    await page.route(url, (r) =>
      r.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: '/api/option-rolls/chains',
          timestamp: '2026-12-28T15:00:00Z', details: [],
        }),
      }),
    )
    await page.reload()
    await expect(id(page, 'rolls-error')).toBeVisible()
    await expect(id(page, 'rolls-empty')).toHaveCount(0)
    await page.unroute(url)
    await id(page, 'rolls-retry').click()
    await expectChain(page, 'ZEXA', ZEXA)
  })

  test('1280px 宽：7 次展期的长链、多候选提示、手动关联对话框、全部账户列表都不横向溢出，导航项全部可见', async ({ page }) => {
    await seedJia()
    await seedLongChain()
    await seedYi()
    const shot = async (name: string): Promise<void> => {
      await test.info().attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    }
    await page.setViewportSize({ width: 1280, height: 720 })
    const navs = ['trades', 'positions', 'stocks', 'strategies', 'closed', 'pnl-analysis', 'cash', 'audit']
    const expectFits = async (): Promise<void> => {
      const overflow = await page.evaluate(() => {
        const root = document.documentElement
        const inner = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="rolls-page"] .ant-table-content'))
        return { page: root.scrollWidth - root.clientWidth, tables: inner.map((t) => t.scrollWidth - t.clientWidth) }
      })
      expect(overflow.page).toBeLessThanOrEqual(0)
      for (const t of overflow.tables) expect(t, 'table fits without a horizontal scrollbar').toBeLessThanOrEqual(1)
      for (const n of navs) await expect(id(page, `nav-${n}`)).toBeInViewport({ ratio: 1 })
    }
    await openRolls(page)
    await expect(id(suggestion(page, T.C2), 'rolls-suggestion-open')).toHaveCount(2)
    await expectSymbols(page, ['ZWLK', 'ZEXA'])
    await expect(id(chainRow(page, 'ZWLK'), 'roll-chain-roll-count')).toHaveText('展期 7 次')
    const long = await expand(page, 'ZWLK')
    await expect(id(long, 'roll-row')).toHaveCount(15)
    await expand(page, 'ZEXA')
    await page.evaluate(() => { window.scrollTo(0, 0) })
    await expectFits()
    await shot('rolls-1280')

    await id(page, 'rolls-manual-open').click()
    await page.locator(`[data-testid="roll-manual-close-row"][data-trade-id="${T.C2}"]`).click()
    await expect(id(page, 'roll-manual-open')).toHaveCount(3)
    await expect(id(page, 'roll-manual-submit')).toBeVisible()
    await page.waitForTimeout(500) // opening animation
    await shot('rolls-1280-manual')
    const modalOverflow = await page.locator('.ant-modal .ant-table-body, .ant-modal .ant-table-content').evaluateAll((ts) =>
      ts.map((t) => t.scrollWidth - t.clientWidth),
    )
    for (const o of modalOverflow) expect(o, 'manual link table fits').toBeLessThanOrEqual(1)
    await id(page, 'roll-manual-cancel').click()
    await link(T.C2, T.C3, T.C3b)
    await switchToAll(page)
    await page.goto('/strategies?tab=rolls')
    await expectSymbols(page, ['ZWLK', 'QFZ', 'ZEXA', 'ZWLK', 'IXQZ'])
    await expectFits()
    await shot('rolls-1280-all')
  })
})
