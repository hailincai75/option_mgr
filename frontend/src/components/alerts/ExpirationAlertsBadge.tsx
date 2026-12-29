import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { ALERTS_FAILED, useExpirationAlerts } from './useExpirationAlerts'

const STYLE: CSSProperties = {
  minWidth: 20,
  height: 20,
  padding: '0 6px',
  borderRadius: 10,
  boxSizing: 'border-box',
  color: '#fff',
  fontSize: 12,
  fontWeight: 600,
  lineHeight: '20px',
  textAlign: 'center',
  whiteSpace: 'nowrap',
}

/** FEAT-065 (Q356): number of 需关注 rows beside the title on every page; `!` when unknown. */
export function ExpirationAlertsBadge() {
  const { data, error } = useExpirationAlerts()
  const failed = error !== null
  if (!failed && (data === undefined || data.attentionCount === 0)) return null
  const text = failed ? '!' : String(data.attentionCount)
  const hint = failed ? ALERTS_FAILED : `到期与指派提醒：需关注 ${text} 个`
  return (
    <Link
      to="/"
      title={hint}
      aria-label={hint}
      data-testid="nav-alerts-badge"
      data-state={failed ? 'error' : 'count'}
      style={{ ...STYLE, background: failed ? '#ad4e00' : '#cf1322' }}
    >
      {text}
    </Link>
  )
}
