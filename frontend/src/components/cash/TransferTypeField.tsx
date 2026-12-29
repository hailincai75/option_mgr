import { Form, Input, Radio } from 'antd'
import type { CashTransferType } from '../../api/types'
import { toRule } from '../trade/tradeFormSupport'
import { validateDividendSymbol } from './cashTransferValidation'
import {
  DIVIDEND_TYPE_HINT,
  FEE_TYPE_HINT,
  INTEREST_TYPE_HINT,
  TRANSFER_TYPE_LABELS,
  TRANSFER_TYPES,
} from './transferTypes'

const TYPE_HINTS: Partial<Record<CashTransferType, string>> = {
  DIVIDEND: DIVIDEND_TYPE_HINT,
  INTEREST: INTEREST_TYPE_HINT,
  FEE: FEE_TYPE_HINT,
}

/**
 * 类型 of the entry form and the edit dialog, with a hint for 股息, 利息 (FEAT-068) and 费用
 * (FEAT-067), and 标的（选填） while 股息 is selected.
 */
export function TransferTypeField({ testIdPrefix }: { testIdPrefix: string }) {
  const type = Form.useWatch('type') as CashTransferType | undefined
  const hint = type === undefined ? undefined : TYPE_HINTS[type]
  return (
    <>
      <Form.Item
        label="类型"
        name="type"
        rules={[{ required: true, message: '请选择类型' }]}
        extra={
          type !== undefined && hint !== undefined ? (
            <span data-testid={`${testIdPrefix}-${type.toLowerCase()}-hint`}>{hint}</span>
          ) : undefined
        }
      >
        <Radio.Group data-testid={`${testIdPrefix}-type`}>
          {TRANSFER_TYPES.map((value) => (
            <Radio key={value} value={value} data-testid={`${testIdPrefix}-type-${value.toLowerCase()}`}>
              {TRANSFER_TYPE_LABELS[value]}
            </Radio>
          ))}
        </Radio.Group>
      </Form.Item>
      {type === 'DIVIDEND' && (
        <Form.Item label="标的（选填）" name="symbol" rules={[toRule(validateDividendSymbol)]}>
          <Input placeholder="例如 IXQZ、BRK.B" autoComplete="off" data-testid={`${testIdPrefix}-symbol`} />
        </Form.Item>
      )}
    </>
  )
}
