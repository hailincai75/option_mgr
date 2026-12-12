import { apiRequest } from './client'
import type {
  FractionCashRequest,
  StockSplitPreview,
  StockSplitRequest,
  StockTrade,
  UpdateStockSplitRequest,
} from './types'

/**
 * FEAT-028 股票拆股 / 合股. Every write goes through `refreshAfterChange` (stock trades and
 * positions, cash, closed trades, P&L, dashboard, audit, …), so no query keys of its own: a split
 * and its 零股现金 are stock records and show up in `stockTradeQueryKeys` / `stockPositionQueryKeys`.
 */

/** `POST /api/stock-splits/preview` → 200 (试算, nothing saved; same rejections as saving). */
export function previewStockSplit(request: StockSplitRequest): Promise<StockSplitPreview> {
  return apiRequest<StockSplitPreview>('/api/stock-splits/preview', {
    method: 'POST',
    body: request,
  })
}

/** `POST /api/stock-splits` → 201: the SPLIT stock record (with `split`). */
export function createStockSplit(request: StockSplitRequest): Promise<StockTrade> {
  return apiRequest<StockTrade>('/api/stock-splits', { method: 'POST', body: request })
}

/** `PUT /api/stock-splits/{id}` → 200 (note only, rule 11). */
export function updateStockSplitNote(
  id: number,
  request: UpdateStockSplitRequest,
): Promise<StockTrade> {
  return apiRequest<StockTrade>(`/api/stock-splits/${String(id)}`, {
    method: 'PUT',
    body: request,
  })
}

/** `DELETE /api/stock-splits/{id}` → 204 (only the latest split of the symbol, rule 12). */
export async function deleteStockSplit(id: number): Promise<void> {
  await apiRequest<null>(`/api/stock-splits/${String(id)}`, { method: 'DELETE' })
}

/** `POST /api/stock-splits/{id}/fraction-cash` → 201: the FRACTION_CASH stock record. */
export function createFractionCash(
  splitId: number,
  request: FractionCashRequest,
): Promise<StockTrade> {
  return apiRequest<StockTrade>(`/api/stock-splits/${String(splitId)}/fraction-cash`, {
    method: 'POST',
    body: request,
  })
}

/** `PUT /api/stock-splits/{id}/fraction-cash` → 200 (amount, date, note; whole replacement). */
export function updateFractionCash(
  splitId: number,
  request: FractionCashRequest,
): Promise<StockTrade> {
  return apiRequest<StockTrade>(`/api/stock-splits/${String(splitId)}/fraction-cash`, {
    method: 'PUT',
    body: request,
  })
}

/** `DELETE /api/stock-splits/{id}/fraction-cash` → 204 (the fraction goes back to 待入账). */
export async function deleteFractionCash(splitId: number): Promise<void> {
  await apiRequest<null>(`/api/stock-splits/${String(splitId)}/fraction-cash`, {
    method: 'DELETE',
  })
}
