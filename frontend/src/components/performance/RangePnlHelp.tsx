import { theme, Tooltip } from 'antd'
import { RANGE_PNL_HELP_LABEL, rangePnlHelpLines } from './performanceLabels'

/**
 * FEAT-066: the ? next to 区间盈亏. Hover, keyboard focus and tap open it. The card around it opens
 * the breakdown on click, so clicks here (and in the tooltip, whose React events bubble through
 * the portal) stop at this span.
 */
export function RangePnlHelp({ fromDate }: { fromDate: string | null }) {
  const { token } = theme.useToken()
  return (
    <span
      onClick={(event) => {
        event.stopPropagation()
      }}
    >
      <Tooltip
        trigger={['hover', 'focus']}
        styles={{ root: { maxWidth: 'min(420px, calc(100vw - 32px))' } }}
        title={
          <div data-testid="perf-range-pnl-help-text">
            {rangePnlHelpLines(fromDate).map((line) => (
              <div key={line}>{line}</div>
            ))}
          </div>
        }
      >
        <button
          type="button"
          aria-label={RANGE_PNL_HELP_LABEL}
          data-testid="perf-range-pnl-help"
          style={{
            // Padding with the same negative margin: a larger tap target in the same space.
            padding: 8,
            margin: '-8px -4px',
            border: 0,
            background: 'transparent',
            cursor: 'help',
            lineHeight: 1,
          }}
        >
          <span
            aria-hidden="true"
            style={{
              display: 'inline-block',
              width: 16,
              height: 16,
              border: `1px solid ${token.colorTextSecondary}`,
              borderRadius: '50%',
              color: token.colorTextSecondary,
              fontSize: 11,
              lineHeight: '14px',
              textAlign: 'center',
            }}
          >
            ?
          </span>
        </button>
      </Tooltip>
    </span>
  )
}
