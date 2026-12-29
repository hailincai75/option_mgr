import { Col, Row, Space } from 'antd'
import type { StatisticsResponse } from '../../api/types'
import { ChartCard, type ChartQueryState } from '../statistics/ChartCard'
import { EndingsChart, MonthlyPremiumChart, WinLossChart } from '../statistics/StatisticsCharts'
import { CHART_NOTES, CHART_TITLES } from '../statistics/statisticsLabels'

const ERROR_TITLE = '无法加载交易分析'

/** FEAT-069 交易分析 tab (FEAT-031 charts B, D, E): one request, so they fail and retry together. */
export function TradesTab({ query }: { query: ChartQueryState<StatisticsResponse> }) {
  const shared = { errorTitle: ERROR_TITLE, query }
  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }} data-testid="statistics-page">
      <ChartCard testId="stats-win-loss" title={CHART_TITLES.winLoss} note={CHART_NOTES.winLoss} {...shared}>
        {(data) => <WinLossChart data={data.winLoss} />}
      </ChartCard>
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={12}>
          <ChartCard
            testId="stats-monthly-premium"
            title={CHART_TITLES.monthlyPremium}
            note={CHART_NOTES.monthlyPremium}
            {...shared}
          >
            {(data) => <MonthlyPremiumChart data={data.monthlyPremium} />}
          </ChartCard>
        </Col>
        <Col xs={24} xl={12}>
          <ChartCard testId="stats-endings" title={CHART_TITLES.endings} note={CHART_NOTES.endings} {...shared}>
            {(data) => <EndingsChart data={data.endings} />}
          </ChartCard>
        </Col>
      </Row>
    </Space>
  )
}
