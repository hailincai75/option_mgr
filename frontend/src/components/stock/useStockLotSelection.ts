import { useState } from 'react'
import { useAccountQuery } from '../../account/useAccountQuery'
import { getStockLotChoices, stockTradeQueryKeys } from '../../api/stockTrades'
import type { SelectedStockLot, StockLotChoicesResponse, StockLotMode } from '../../api/types'
import {
  hasInvalidLotInput,
  lotSharesTotal,
  selectedLotsFrom,
  type LotShareInputs,
} from './stockLots'

/**
 * FEAT-054: lot choices for a new outflow (stock sale / short call assignment / long put exercise)
 * of `symbol` at the New York `tradedAtLocal`; not fetched while either is null. Keeps the previous
 * list while a changed time loads.
 */
export function useNewOutflowLotChoices(symbol: string | null, tradedAtLocal: string | null) {
  return useAccountQuery<StockLotChoicesResponse>({
    queryKey: stockTradeQueryKeys.lotChoices(symbol ?? '', tradedAtLocal ?? ''),
    queryFn: ({ signal }) => getStockLotChoices(symbol ?? '', tradedAtLocal ?? '', signal),
    enabled: symbol !== null && tradedAtLocal !== null,
    keepPrevious: true,
  })
}

/**
 * FEAT-054 state of the "扣除批次" section of a new short call assignment / long put exercise:
 * choices at `tradedAtLocal` (`<date>T16:00`), the picked mode and per-lot inputs. `selectedLots`
 * is what the request carries (undefined = FIFO, field left out); `blocked` disables submit
 * (指定批次 without loaded choices, nothing filled in, or an invalid input).
 */
export function useOutflowLotSelection(symbol: string | null, tradedAtLocal: string | null) {
  const query = useNewOutflowLotChoices(symbol, tradedAtLocal)
  const [mode, setMode] = useState<StockLotMode>('FIFO')
  const [inputs, setInputs] = useState<LotShareInputs>({})
  const ready = symbol !== null && tradedAtLocal !== null
  const lots = ready ? query.data?.lots : undefined
  const chosen = selectedLotsFrom(lots ?? [], inputs)
  const specified = mode === 'SPECIFIED'
  const blocked =
    specified &&
    (lots === undefined || lotSharesTotal(chosen) === 0 || hasInvalidLotInput(lots, inputs))
  const selectedLots: SelectedStockLot[] | undefined = specified ? chosen : undefined
  const pickerProps = {
    mode,
    onModeChange: setMode,
    inputs,
    onInputChange: (tradeId: number, value: string) => {
      setInputs((current) => ({ ...current, [tradeId]: value }))
    },
    lots,
    loading: ready && query.isFetching,
    error: ready ? query.error : null,
    onRetry: () => {
      void query.refetch()
    },
  }
  return { selectedLots, blocked, pickerProps }
}
