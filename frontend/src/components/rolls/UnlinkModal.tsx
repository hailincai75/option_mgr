import { App, Button, Modal, Space, Typography } from 'antd'
import { unlinkRoll } from '../../api/optionRolls'
import type { RollChainRow, RollLink } from '../../api/types'
import { RollActionErrorAlert } from './RollActionErrorAlert'
import { linkText, tradeText, UNLINK_WARNING } from './rollLabels'
import { useRollMutation } from './useRollMutation'

export interface UnlinkTarget {
  close: RollChainRow
  link: RollLink
}

/** 取消关联 confirmation. Lives above the chain list: the chain may disappear when it reloads. */
export function UnlinkModal({ target, onDone }: { target: UnlinkTarget; onDone: () => void }) {
  const { message } = App.useApp()
  const { close, link } = target
  const action = useRollMutation(
    () => unlinkRoll(close.tradeId, link.tradeId),
    () => {
      void message.success('已取消关联')
      onDone()
    },
  )
  return (
    <Modal open title="取消关联" onCancel={onDone} footer={null} data-testid="roll-unlink-modal">
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text strong data-testid="roll-unlink-summary">
          {`${tradeText(close)} ${linkText(link)}`}
        </Typography.Text>
        <Typography.Text type="secondary" data-testid="roll-unlink-warning">
          {UNLINK_WARNING}
        </Typography.Text>
        <RollActionErrorAlert error={action.error} testId="roll-unlink-error" />
        <Space>
          <Button
            danger
            type="primary"
            loading={action.pending}
            onClick={() => {
              action.run(undefined)
            }}
            data-testid="roll-unlink-confirm"
          >
            确认取消关联
          </Button>
          <Button onClick={onDone} data-testid="roll-unlink-cancel">
            返回
          </Button>
        </Space>
      </Space>
    </Modal>
  )
}
