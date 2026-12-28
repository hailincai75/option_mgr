import { apiRequest } from './client'
import type {
  RollChainsResponse,
  RollChainStatusFilter,
  RollClosesResponse,
  RollLinksResponse,
  RollOpensResponse,
  RollPairsRequest,
  RollSuggestionsResponse,
} from './types'

/**
 * FEAT-024 展期链. All four GETs share the `option-rolls` prefix: linking / unlinking / dismissing
 * invalidates only this prefix; `refreshAfterChange` and `refreshQuotes` invalidate it too.
 */
export const optionRollQueryKeys = {
  all: ['option-rolls'] as const,
  chains: (status: RollChainStatusFilter) => ['option-rolls', 'chains', status] as const,
  suggestions: ['option-rolls', 'suggestions'] as const,
  closes: ['option-rolls', 'closes'] as const,
  opens: (closeTradeId: number | null) => ['option-rolls', 'opens', closeTradeId] as const,
}

/** `GET /api/option-rolls/chains` → 200 (also with `X-Account-Id: ALL`). */
export function getRollChains(
  status: RollChainStatusFilter,
  signal?: AbortSignal,
): Promise<RollChainsResponse> {
  const query = status === 'ALL' ? '' : `?status=${status}`
  return apiRequest<RollChainsResponse>(`/api/option-rolls/chains${query}`, { signal })
}

/** `GET /api/option-rolls/suggestions` → 200 (single account only, like the two below). */
export function getRollSuggestions(signal?: AbortSignal): Promise<RollSuggestionsResponse> {
  return apiRequest<RollSuggestionsResponse>('/api/option-rolls/suggestions', { signal })
}

/** `GET /api/option-rolls/closes` → 200. */
export function getRollCloses(signal?: AbortSignal): Promise<RollClosesResponse> {
  return apiRequest<RollClosesResponse>('/api/option-rolls/closes', { signal })
}

/** `GET /api/option-rolls/closes/{closeTradeId}/opens` → 200. */
export function getRollOpens(
  closeTradeId: number,
  signal?: AbortSignal,
): Promise<RollOpensResponse> {
  return apiRequest<RollOpensResponse>(
    `/api/option-rolls/closes/${String(closeTradeId)}/opens`,
    { signal },
  )
}

/** `POST /api/option-rolls/links` → 200; adds to the close's links, all or nothing. */
export function linkRoll(request: RollPairsRequest): Promise<RollLinksResponse> {
  return apiRequest<RollLinksResponse>('/api/option-rolls/links', { method: 'POST', body: request })
}

/** `DELETE /api/option-rolls/links/{closeTradeId}/{openTradeId}` → 204. */
export async function unlinkRoll(closeTradeId: number, openTradeId: number): Promise<void> {
  await apiRequest<null>(
    `/api/option-rolls/links/${String(closeTradeId)}/${String(openTradeId)}`,
    { method: 'DELETE' },
  )
}

/** `POST /api/option-rolls/dismissals` → 204 (不是展期). */
export async function dismissRoll(request: RollPairsRequest): Promise<void> {
  await apiRequest<null>('/api/option-rolls/dismissals', { method: 'POST', body: request })
}
