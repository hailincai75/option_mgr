import { Column } from '@ant-design/plots'
import { Space, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { StatisticsExpirationWeeksResponse, StatisticsWeekGroup } from '../../api/types'
import { formatMoney } from '../../utils/format'
import { ScrollX } from '../ScrollX'
import { Cell, PlainMoney } from '../statistics/chartCells'
import { ChartErrorBoundary } from '../statistics/ChartErrorBoundary'
import { CHART_HEIGHT, LINE_COLOR, LOSS_COLOR, rowTestId, type TooltipItem } from '../statistics/chartStyle'
import { plotNumber } from '../statistics/statisticsLabels'
import { EXPIRED_UNPROCESSED_LABEL, weekLabel } from './expirationWeeks'

interface WeekRow extends StatisticsWeekGroup {
  /** `expired` or the week's Monday. */
  key: string
  label: string
}

interface WeekDatum {
  label: string
  frozen: number
  frozenText: string
  positionCount: number
  contracts: number
  color: string
}

export function ExpirationWeeksChart({ data }: { data: StatisticsExpirationWeeksResponse }) {
  const prefix = 'stats-expiration-weeks'
  // Q282: 已过期未处理 first, then the weeks in the backend's order.
  const rows: WeekRow[] = [
    ...(data.expiredUnprocessed === null
      ? []
      : [{ ...data.expiredUnprocessed, key: 'expired', label: EXPIRED_UNPROCESSED_LABEL }]),
    ...data.weeks.map((week) => ({
      positionCount: week.positionCount,
      contracts: week.contracts,
      frozen: week.frozen,
      key: week.weekStart,
      label: weekLabel(week.weekStart, week.weekEnd),
    })),
  ]
  const bars: WeekDatum[] = rows.map((row) => ({
    label: row.label,
    frozen: plotNumber(row.frozen),
    frozenText: formatMoney(row.frozen),
    positionCount: row.positionCount,
    contracts: row.contracts,
    color: row.key === 'expired' ? LOSS_COLOR : LINE_COLOR,
  }))
  const columns: ColumnsType<WeekRow> = [
    { title: '到期周（美东）', key: 'label', render: (_v: unknown, row) => <Cell testId="stats-week-label">{row.label}</Cell> },
    { title: '持仓数', key: 'positions', align: 'right', render: (_v: unknown, row) => <Cell testId="stats-week-positions">{row.positionCount}</Cell> },
    { title: '张数', key: 'contracts', align: 'right', render: (_v: unknown, row) => <Cell testId="stats-week-contracts">{row.contracts}</Cell> },
    { title: '冻结现金', key: 'frozen', align: 'right', render: (_v: unknown, row) => <PlainMoney value={row.frozen} testId="stats-week-frozen" /> },
  ]
  return (
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
      <ChartErrorBoundary testId={prefix}>
        <Column
          data={bars}
          xField="label"
          yField="frozen"
          height={CHART_HEIGHT}
          style={{ fill: (d: WeekDatum) => d.color }}
          axis={{ x: { title: false }, y: { title: false } }}
          tooltip={{
            items: [
              (d: WeekDatum): TooltipItem => ({ name: '冻结现金', value: d.frozenText }),
              (d: WeekDatum): TooltipItem => ({ name: '持仓数', value: String(d.positionCount) }),
              (d: WeekDatum): TooltipItem => ({ name: '张数', value: String(d.contracts) }),
            ],
          }}
        />
      </ChartErrorBoundary>
      <ScrollX>
        <Table<WeekRow>
          rowKey="key"
          size="small"
          columns={columns}
          dataSource={rows}
          pagination={false}
          onRow={(row) => rowTestId(`stats-week-row-${row.key}`)}
          data-testid={`${prefix}-table`}
          summary={() => (
            <Table.Summary.Row data-testid={`${prefix}-total-row`}>
              <Table.Summary.Cell index={0}>
                <strong>合计</strong>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={1} align="right">
                <strong data-testid={`${prefix}-total-positions`}>{data.positionCount}</strong>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={2} align="right">
                <strong data-testid={`${prefix}-total-contracts`}>{data.contracts}</strong>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={3} align="right">
                <strong>
                  <PlainMoney value={data.frozenTotal} testId={`${prefix}-total-frozen`} />
                </strong>
              </Table.Summary.Cell>
            </Table.Summary.Row>
          )}
        />
      </ScrollX>
    </Space>
  )
}
