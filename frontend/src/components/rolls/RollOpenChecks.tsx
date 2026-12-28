import { Checkbox, Space, Typography } from 'antd'
import type { RollOpenChoice, RollTradeSummary } from '../../api/types'
import { linkSourceLabel, tradeSummaryText } from './rollLabels'

interface RollOpenChecksProps {
  opens: readonly (RollTradeSummary & Partial<Pick<RollOpenChoice, 'link' | 'dismissed'>>)[]
  selected: readonly number[]
  onChange: (selected: number[]) => void
  disabled?: boolean
  /** `rolls-suggestion` or `roll-manual`: `{prefix}-check`, `{prefix}-open`, `{prefix}-open-note`. */
  testIdPrefix: string
}

function noteText({ link, dismissed }: Partial<Pick<RollOpenChoice, 'link' | 'dismissed'>>) {
  if (link != null) return `已关联（${linkSourceLabel(link)}）`
  return dismissed === true ? '以前取消过' : null
}

/** Opens to link, multiple choice. Already linked ones are checked and cannot be changed here. */
export function RollOpenChecks({
  opens,
  selected,
  onChange,
  disabled = false,
  testIdPrefix,
}: RollOpenChecksProps) {
  return (
    <Space orientation="vertical" size={4}>
      {opens.map((open) => {
        const linked = open.link != null
        const note = noteText(open)
        return (
          <Checkbox
            key={open.tradeId}
            checked={linked || selected.includes(open.tradeId)}
            disabled={disabled || linked}
            onChange={(event) => {
              onChange(
                event.target.checked
                  ? [...selected, open.tradeId]
                  : selected.filter((id) => id !== open.tradeId),
              )
            }}
            data-testid={`${testIdPrefix}-check`}
            data-open-trade-id={open.tradeId}
          >
            <span data-testid={`${testIdPrefix}-open`} data-open-trade-id={open.tradeId}>
              {tradeSummaryText(open)}
            </span>
            {note !== null && (
              <>
                {' '}
                <Typography.Text type="secondary" data-testid={`${testIdPrefix}-open-note`}>
                  {note}
                </Typography.Text>
              </>
            )}
          </Checkbox>
        )
      })}
    </Space>
  )
}
