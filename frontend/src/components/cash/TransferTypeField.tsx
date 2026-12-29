import { Form, Radio } from 'antd'
import { FEE_TYPE_HINT, TRANSFER_TYPE_LABELS, TRANSFER_TYPES } from './transferTypes'

/** 类型 of the entry form and the edit dialog; 费用 explains what belongs there (FEAT-067). */
export function TransferTypeField({ testIdPrefix }: { testIdPrefix: string }) {
  const type: unknown = Form.useWatch('type')
  return (
    <Form.Item
      label="类型"
      name="type"
      rules={[{ required: true, message: '请选择类型' }]}
      extra={
        type === 'FEE' ? <span data-testid={`${testIdPrefix}-fee-hint`}>{FEE_TYPE_HINT}</span> : undefined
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
  )
}
