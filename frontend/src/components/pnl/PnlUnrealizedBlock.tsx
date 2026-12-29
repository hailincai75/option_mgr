import { Card, Space, Typography } from 'antd'
import { Link } from 'react-router-dom'
import type { MoneyString, PnlRealizedPlusUnrealized, PnlUnrealized } from '../../api/types'
import { decimalSign, formatLocalDateTime, formatMoney } from '../../utils/format'
import { SIGNED_MONEY_COLORS } from '../trade/tradeLabels'
import { PNL_COMBINED_RANGE_HINT, PNL_UNREALIZED_NOTE, PNL_UNREALIZED_TITLE } from './pnlUnrealized'

const PARTS = [
  { key: 'option', label: '期权' },
  { key: 'stock', label: '股票' },
  { key: 'total', label: '合计' },
] as const

function Signed({ value, testId, strong }: { value: string; testId: string; strong: boolean }) {
  return (
    <span
      data-testid={testId}
      style={{
        color: SIGNED_MONEY_COLORS[decimalSign(value)],
        fontVariantNumeric: 'tabular-nums',
        fontWeight: strong ? 600 : undefined,
        whiteSpace: 'nowrap',
      }}
    >
      {formatMoney(value, { signed: true })}
    </span>
  )
}

interface PnlUnrealizedBlockProps {
  unrealized: PnlUnrealized
  /** null while a date range is selected (Q339). */
  combined: PnlRealizedPlusUnrealized | null
  /** FEAT-067 扣除费用后合计; null while a date range is selected or without fees. */
  combinedAfterFees: MoneyString | null
}

/**
 * FEAT-063 当前未实现（按当前行情）on the 盈亏汇总 page: the backend's current unrealized totals
 * (not affected by the date range, no 市值 — Q342), the quote time (Q341), the 未计入 sentence and
 * 已实现 + 当前未实现 (only without a date range, Q339). Every number is the backend's.
 */
export function PnlUnrealizedBlock({
  unrealized,
  combined,
  combinedAfterFees,
}: PnlUnrealizedBlockProps) {
  return (
    <Card
      size="small"
      data-testid="pnl-unrealized"
      title={
        <Link to="/positions" data-testid="pnl-unrealized-title-link">
          {PNL_UNREALIZED_TITLE}
        </Link>
      }
    >
      <Space orientation="vertical" size={6} style={{ width: '100%' }}>
        <Space size={[12, 4]} wrap data-testid="pnl-unrealized-line">
          {PARTS.map((part, index) => (
            <span key={part.key} style={{ whiteSpace: 'nowrap' }}>
              {index > 0 && <span style={{ marginRight: 12 }}>｜</span>}
              {part.label} 未实现{' '}
              <Signed
                value={unrealized[part.key].unrealizedPnl}
                testId={`pnl-unrealized-${part.key}`}
                strong={false}
              />
            </span>
          ))}
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            行情{' '}
            <span data-testid="pnl-unrealized-quote-time">
              {formatLocalDateTime(unrealized.quotesLastSuccessAtLocal)}
            </span>
          </Typography.Text>
        </Space>
        {unrealized.excludedLabel !== null && (
          <Typography.Text type="secondary" data-testid="pnl-unrealized-excluded">
            {unrealized.excludedLabel}
          </Typography.Text>
        )}
        {combined === null ? (
          <Typography.Text type="secondary" data-testid="pnl-combined-range-hint">
            {PNL_COMBINED_RANGE_HINT}
          </Typography.Text>
        ) : (
          <Typography.Text strong data-testid="pnl-combined">
            已实现 + 当前未实现：
            {PARTS.map((part, index) => (
              <span key={part.key} style={{ whiteSpace: 'nowrap' }}>
                {index > 0 && <span style={{ margin: '0 8px' }}>｜</span>}
                {part.label}{' '}
                <Signed value={combined[part.key]} testId={`pnl-combined-${part.key}`} strong />
              </span>
            ))}
          </Typography.Text>
        )}
        {combinedAfterFees !== null && (
          <Typography.Text strong data-testid="pnl-combined-after-fees-line">
            扣除费用后合计{' '}
            <Signed value={combinedAfterFees} testId="pnl-combined-after-fees" strong />
          </Typography.Text>
        )}
        <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid="pnl-unrealized-note">
          {PNL_UNREALIZED_NOTE}
        </Typography.Text>
      </Space>
    </Card>
  )
}
