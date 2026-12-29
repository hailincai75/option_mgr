import { expect, type Page } from '@playwright/test'

/**
 * FEAT-069 盈亏分析 page (`/pnl-analysis`): 总览 / 已实现 / 交易分析 with one shared time range. The old addresses
 * /performance, /pnl-summary and /statistics redirect to the tab that took over their content.
 */
export type AnalysisTab = 'overview' | 'realized' | 'trades'

/** Content of each tab (the test ids of the three former pages). */
export const TAB_CONTENT: Record<AnalysisTab, string> = {
  overview: 'performance-page', realized: 'pnl-page', trades: 'statistics-page',
}

/** Clicks a tab of the open page. */
export async function gotoTab(page: Page, tab: AnalysisTab): Promise<void> {
  await page.getByTestId(`pnl-tab-${tab}`).click()
  await expect(page.getByTestId(TAB_CONTENT[tab])).toBeVisible()
}

/** Menu entry 盈亏分析 (总览, 全部), then `tab`. */
export async function navAnalysis(page: Page, tab: AnalysisTab): Promise<void> {
  await page.getByTestId('nav-pnl-analysis').click()
  await expect(page).toHaveURL(/\/pnl-analysis/)
  await gotoTab(page, tab)
}

/** 自定义 with these dates ('' = left open), then 查询. */
export async function pickCustomRange(page: Page, start: string, end: string): Promise<void> {
  await page.getByTestId('perf-range-CUSTOM').click()
  await page.getByTestId('perf-start-date').fill(start)
  await page.getByTestId('perf-end-date').fill(end)
  await page.getByTestId('perf-custom-submit').click()
}
