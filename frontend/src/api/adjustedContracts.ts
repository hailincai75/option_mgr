import { apiRequest } from './client'
import type { AdjustedContract, DeliverableCashRequest } from './types'

/**
 * FEAT-062 调整后合约. `PUT /api/adjusted-contracts/deliverable-cash` → 200: sets, changes or
 * clears (`null`, back to 未定) the 每张交割现金 of the adjusted contract given by 代码 + 到期日 +
 * 行权价 + 类型. Callers refresh with `refreshAfterChange` (positions, audit, …).
 */
export function setDeliverableCash(request: DeliverableCashRequest): Promise<AdjustedContract> {
  return apiRequest<AdjustedContract>('/api/adjusted-contracts/deliverable-cash', {
    method: 'PUT',
    body: request,
  })
}
