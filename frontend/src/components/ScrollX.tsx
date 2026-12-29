import type { ReactNode } from 'react'

/**
 * Narrow screens scroll the table, not the page. Not antd's `scroll.x`: it repeats the column
 * titles (and their test ids) in a hidden measuring row.
 */
export function ScrollX({ children }: { children: ReactNode }) {
  return <div style={{ overflowX: 'auto', overflowY: 'hidden', whiteSpace: 'nowrap' }}>{children}</div>
}
