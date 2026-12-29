import { Alert, Button, ConfigProvider, Layout, Menu, Spin, Typography } from 'antd'
import { lazy, Suspense } from 'react'
import { Link, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { useAccount } from './account/AccountContext'
import { ALL_ACCOUNTS_READ_ONLY_HINT } from './account/allAccountsLabels'
import { AccountProvider, type AccountsStatus } from './account/AccountProvider'
import { ApiError } from './api/client'
import { ExpirationAlertsBadge } from './components/alerts/ExpirationAlertsBadge'
import { AccountSwitcher } from './components/account/AccountSwitcher'
import { SingleAccountOnly } from './components/account/AllAccountsPlaceholder'
import { AccountsPage } from './pages/AccountsPage'
import { AuditLogPage } from './pages/AuditLogPage'
import { CashPage } from './pages/CashPage'
import { ClosedTradesPage } from './pages/ClosedTradesPage'
import { HomePage } from './pages/HomePage'
import { NotFoundPage } from './pages/NotFoundPage'
import { TradeEntryPage } from './pages/TradeEntryPage'
import { PnlSummaryPage } from './pages/PnlSummaryPage'
import { PositionsPage } from './pages/PositionsPage'
import { StockTradeEntryPage } from './pages/StockTradeEntryPage'
import { StockTradesPage } from './pages/StockTradesPage'
import { TradeListPage } from './pages/TradeListPage'
import { StrategiesPage } from './pages/StrategiesPage'

// FEAT-031: the 统计 page (and the chart library) is loaded only when opened.
const StatisticsPage = lazy(() =>
  import('./pages/StatisticsPage').then((module) => ({ default: module.StatisticsPage })),
)

// FEAT-064: lazy for the same reason (chart library).
const PerformancePage = lazy(() =>
  import('./pages/PerformancePage').then((module) => ({ default: module.PerformancePage })),
)

/** BUG-010: tighter than antd's 16 px, so every item fits beside a long account name at 1280 px. */
const NAV_THEME = { components: { Menu: { itemPaddingInline: 10 } } }

const NAV_ITEMS = [
  {
    key: '/trades',
    label: (
      <Link to="/trades" data-testid="nav-trades">
        交易
      </Link>
    ),
  },
  {
    key: '/positions',
    label: (
      <Link to="/positions" data-testid="nav-positions">
        持仓
      </Link>
    ),
  },
  {
    key: '/stocks',
    label: (
      <Link to="/stocks" data-testid="nav-stocks">
        股票
      </Link>
    ),
  },
  // FEAT-021 (Q184): 策略 page; tabs 按标的 and 展期链 (FEAT-024).
  {
    key: '/strategies',
    label: (
      <Link to="/strategies" data-testid="nav-strategies">
        策略
      </Link>
    ),
  },
  {
    key: '/closed',
    label: (
      <Link to="/closed" data-testid="nav-closed">
        已平仓
      </Link>
    ),
  },
  {
    key: '/pnl-summary',
    label: (
      <Link to="/pnl-summary" data-testid="nav-pnl-summary">
        盈亏汇总
      </Link>
    ),
  },
  // FEAT-031: 统计 charts, after 盈亏汇总.
  {
    key: '/statistics',
    label: (
      <Link to="/statistics" data-testid="nav-statistics">
        统计
      </Link>
    ),
  },
  // FEAT-064 (Q348): 账户表现, after 统计.
  {
    key: '/performance',
    label: (
      <Link to="/performance" data-testid="nav-performance">
        账户表现
      </Link>
    ),
  },
  {
    key: '/trades/new',
    label: (
      <Link to="/trades/new" data-testid="nav-open-trade">
        录入交易
      </Link>
    ),
  },
  {
    key: '/cash',
    label: (
      <Link to="/cash" data-testid="nav-cash">
        资金
      </Link>
    ),
  },
  {
    key: '/audit',
    label: (
      <Link to="/audit" data-testid="nav-audit">
        审计记录
      </Link>
    ),
  },
]

function describeError(error: Error): string {
  return error instanceof ApiError ? `${error.message} (${error.code})` : error.message
}

function AppLayout({ status }: { status: AccountsStatus }) {
  const { pathname } = useLocation()
  const { accountId, isAllAccounts } = useAccount()
  // FEAT-035 rule 5: the 录入交易 entry is hidden (not disabled) in 全部账户 mode.
  const navItems = isAllAccounts ? NAV_ITEMS.filter((item) => item.key !== '/trades/new') : NAV_ITEMS
  // Longest matching key wins, so /trades/new selects 录入交易 only, not 交易 as well.
  const selected = navItems
    .map((item) => item.key)
    .filter((key) => pathname === key || pathname.startsWith(`${key}/`))
    .sort((a, b) => b.length - a.length)
    .slice(0, 1)

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Header style={{ display: 'flex', alignItems: 'center', gap: 16, paddingInline: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Link to="/" data-testid="nav-home">
            <Typography.Title level={4} style={{ color: '#fff', margin: 0, whiteSpace: 'nowrap' }}>
              Option Manager
            </Typography.Title>
          </Link>
          <ExpirationAlertsBadge />
        </div>
        <ConfigProvider theme={NAV_THEME}>
          <Menu
            theme="dark"
            mode="horizontal"
            items={navItems}
            selectedKeys={selected}
            style={{ flex: 1, minWidth: 0 }}
          />
        </ConfigProvider>
        <AccountSwitcher />
      </Layout.Header>
      <Layout.Content style={{ padding: 24 }}>
        {status.error && (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 16 }}
            title="无法加载账户列表"
            description={<span data-testid="account-error">{describeError(status.error)}</span>}
            action={
              <Button
                size="small"
                loading={status.isFetching}
                onClick={status.retry}
                data-testid="account-retry"
              >
                重试
              </Button>
            }
          />
        )}
        {/* FEAT-035 rule 5: read-only hint at the top of every page in 全部账户 mode. */}
        {isAllAccounts && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            title={<span data-testid="all-accounts-read-only-hint">{ALL_ACCOUNTS_READ_ONLY_HINT}</span>}
            data-testid="all-accounts-banner"
          />
        )}
        {status.isPending ? (
          <div data-testid="account-loading" style={{ textAlign: 'center', padding: 48 }}>
            <Spin />
          </div>
        ) : (
          // Remount the page when the account changes (FEAT-033): open dialogs and half-filled
          // forms belong to the previous account and are discarded; URL filters are kept.
          <div key={accountId ?? 'no-account'}>
            <Outlet />
          </div>
        )}
      </Layout.Content>
    </Layout>
  )
}

export function App() {
  return (
    <AccountProvider>
      {(status) => (
        <Routes>
          <Route element={<AppLayout status={status} />}>
            <Route index element={<HomePage />} />
            {/* FEAT-035 rule 7 (Q225): placeholder in 全部账户 mode for the audit page; rule 5 for
                entry pages. FEAT-046: trades, stocks and closed show merged lists; FEAT-047: the
                strategy page shows one card per account + symbol (and every account's chains, FEAT-024). */}
            <Route path="trades" element={<TradeListPage />} />
            <Route path="positions" element={<PositionsPage />} />
            <Route path="stocks" element={<StockTradesPage />} />
            <Route
              path="stocks/new"
              element={
                <SingleAccountOnly kind="entry">
                  <StockTradeEntryPage />
                </SingleAccountOnly>
              }
            />
            <Route path="strategies" element={<StrategiesPage />} />
            <Route path="closed" element={<ClosedTradesPage />} />
            <Route path="pnl-summary" element={<PnlSummaryPage />} />
            {/* FEAT-031 (Q272): the page itself shows the account buttons in 全部账户 mode. */}
            <Route
              path="statistics"
              element={
                <Suspense
                  fallback={
                    <div data-testid="statistics-page-loading" style={{ textAlign: 'center', padding: 48 }}>
                      <Spin />
                    </div>
                  }
                >
                  <StatisticsPage />
                </Suspense>
              }
            />
            <Route
              path="performance"
              element={
                <Suspense
                  fallback={
                    <div data-testid="performance-page-loading" style={{ textAlign: 'center', padding: 48 }}>
                      <Spin />
                    </div>
                  }
                >
                  <PerformancePage />
                </Suspense>
              }
            />
            <Route
              path="trades/new"
              element={
                <SingleAccountOnly kind="entry">
                  <TradeEntryPage />
                </SingleAccountOnly>
              }
            />
            <Route path="cash" element={<CashPage />} />
            <Route
              path="audit"
              element={
                <SingleAccountOnly>
                  <AuditLogPage />
                </SingleAccountOnly>
              }
            />
            <Route path="accounts" element={<AccountsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      )}
    </AccountProvider>
  )
}
