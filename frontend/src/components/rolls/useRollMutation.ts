import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ApiError } from '../../api/client'
import { optionRollQueryKeys } from '../../api/optionRolls'
import { rollActionError, type RollActionError } from './rollLabels'

/**
 * A roll link write. Only `option-rolls` data changes (contract), so only that prefix reloads —
 * also after a 4xx, which usually means the page was out of date.
 */
export function useRollMutation<V>(
  mutationFn: (variables: V) => Promise<unknown>,
  onDone: (variables: V) => void,
) {
  const queryClient = useQueryClient()
  const [error, setError] = useState<RollActionError | null>(null)
  const reload = () => queryClient.invalidateQueries({ queryKey: optionRollQueryKeys.all })
  const mutation = useMutation({
    mutationFn,
    onMutate: () => {
      setError(null)
    },
    onSuccess: async (_result, variables) => {
      await reload()
      onDone(variables)
    },
    onError: async (failure) => {
      setError(rollActionError(failure))
      if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500) {
        await reload()
      }
    },
  })
  return {
    run: mutation.mutate,
    pending: mutation.isPending,
    variables: mutation.variables,
    error,
    clearError: () => {
      setError(null)
    },
  }
}
