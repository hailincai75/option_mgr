/**
 * API types, written to match docs/api/api-contract.md exactly.
 * Money/price/quantity decimals are strings; Instants are ISO-8601 UTC strings ("...Z");
 * LocalDates are "YYYY-MM-DD" strings.
 */

/** ISO-8601 UTC instant, e.g. "2026-11-10T14:30:00Z" (0–9 fractional-second digits). */
export type InstantString = string

/** Contract «统一错误格式» → one item of `details`. */
export interface ApiFieldError {
  field: string
  message: string
}

/** Machine-readable error codes from the contract's «通用错误码» table. */
export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'BAD_REQUEST'
  | 'NOT_FOUND'
  | 'METHOD_NOT_ALLOWED'
  | 'CONFLICT'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'BUSINESS_RULE_VIOLATION'
  | 'INTERNAL_ERROR'
  /** FEAT-035: a write sent with `X-Account-Id: ALL`. */
  | 'ALL_ACCOUNTS_READ_ONLY'
  /** FEAT-035: a GET that does not support `X-Account-Id: ALL` yet (or ever, e.g. audit). */
  | 'ALL_ACCOUNTS_NOT_SUPPORTED'

/**
 * Contract «统一错误格式». `code` also allows feature-specific codes that the contract
 * may add per endpoint (e.g. `POSITION_INSUFFICIENT`).
 */
export interface ApiErrorResponse {
  code: ApiErrorCode | (string & {})
  message: string
  status: number
  path: string
  timestamp: InstantString
  details: ApiFieldError[]
}

/** Contract: `GET /api/health` → 200. */
export interface HealthResponse {
  /** Always "UP" when the service responds. */
  status: string
  /** Backend build version, or "dev" when build info is missing. */
  version: string
  /** Server current time. */
  time: InstantString
}

// ---------------------------------------------------------------------------
// FEAT-007 资金账户
// ---------------------------------------------------------------------------

/** Decimal money value as a JSON string with scale 2, no thousands separators, e.g. "-2500.50". */
export type MoneyString = string

/** America/New_York local date-time without zone: "YYYY-MM-DDTHH:mm" or "YYYY-MM-DDTHH:mm:ss". */
export type LocalDateTimeString = string

/** Contract: `GET /api/cash/summary` → 200. */
export interface CashSummary {
  /** FEAT-035: with `X-Account-Id: ALL`, the sum over every account. */
  totalCash: MoneyString
  frozenCash: MoneyString
  availableCash: MoneyString
  /**
   * FEAT-035: one row per account (ascending id; `ALL` → every account, single → just that one).
   * Always sent by the contract; optional for older fixtures.
   */
  accounts?: CashSummaryAccount[]
}

/** FEAT-035: `GET /api/cash/summary` → `accounts[]`. */
export interface CashSummaryAccount {
  accountId: number
  accountName: string
  totalCash: MoneyString
  frozenCash: MoneyString
  availableCash: MoneyString
}

/**
 * FEAT-035: account of a position row (always sent by the contract; optional for older fixtures).
 * FEAT-046: also on option trades, stock trades, closed records and cash ledger entries.
 */
export interface RowAccountFields {
  accountId?: number
  /** Current account name at request time. */
  accountName?: string
}

/** `POST /api/cash/transfers` → `type`. */
export type CashTransferType =
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  /** FEAT-067 费用: lowers cash like a withdrawal, but not 净投入. */
  | 'FEE'
  /** FEAT-068 股息 / 利息: raise cash like a deposit, but not 净投入. */
  | 'DIVIDEND'
  | 'INTEREST'

/** Contract: `POST /api/cash/transfers` request body. */
export interface CreateCashTransferRequest {
  type: CashTransferType
  /** > 0, at most 2 decimals. */
  amount: MoneyString
  /** New York local time; the backend converts it to UTC. */
  occurredAtLocal: LocalDateTimeString
  /** At most 500 characters; null / blank = no remark. */
  remark: string | null
  /**
   * FEAT-068: only with `DIVIDEND` (rejected with any other type), null = none. Left out in an edit
   * of a dividend, the old symbol is kept.
   */
  symbol?: string | null
}

/** Contract: `POST /api/cash/transfers` → 201. */
export interface CashTransfer {
  id: number
  type: CashTransferType
  /** FEAT-068: a dividend's symbol (optional for older responses). */
  symbol?: string | null
  amount: MoneyString
  occurredAt: InstantString
  remark: string | null
  ledgerEntryId: number
  createdAt: InstantString
}

/**
 * Ledger source type. Later features add values (e.g. option open); unknown values must be
 * displayed as-is, so the type stays open.
 */
export type CashSourceType =
  | CashTransferType
  | 'OPTION_OPEN'
  | 'OPTION_CLOSE'
  /** FEAT-012: 到期作废 of a short put (amount "0.00", frozenChange negative). */
  | 'OPTION_EXPIRE'
  /** FEAT-013: 被指派 of a short put (amount −(purchase + fee), frozenChange −released). */
  | 'OPTION_ASSIGN'
  /** FEAT-014: 行权 of a long call (−(purchase + fee)) / put (+(sale − fee)). */
  | 'OPTION_EXERCISE'
  /** FEAT-011: 股票买入 / 股票卖出 (sourceId = stock trade id; edited on the 股票 page). */
  | 'STOCK_BUY'
  | 'STOCK_SELL'
  /** FEAT-028: 零股现金 (sourceId = FRACTION_CASH stock record id; edited on the 持仓 / 股票 page). */
  | 'STOCK_FRACTION_CASH'
  | (string & {})

/** Contract: `GET /api/cash/ledger` → `items[]`. */
export interface CashLedgerEntry extends RowAccountFields {
  id: number
  occurredAt: InstantString
  sourceType: CashSourceType
  sourceId: number
  /**
   * FEAT-068: a dividend's symbol; null without one and for every other type, trades included
   * (optional for older responses).
   */
  symbol?: string | null
  /** Signed: inflow positive, outflow negative. */
  amount: MoneyString
  /** Total cash after this entry (in (occurredAt, id) order). */
  balanceAfter: MoneyString
  /**
   * Signed change of frozen cash caused by this entry (FEAT-001, compatible addition):
   * "0.00" for deposits/withdrawals/BTO, +collateral for STO put.
   */
  frozenChange: MoneyString
  /** System description, e.g. "STO 1 张 AAPL 2026-12-18 200 P"; null for deposits/withdrawals. */
  description: string | null
  remark: string | null
  /**
   * Deposit / withdrawal rows: true when CASH_TRANSFER + sourceId has audit records (shows 历史).
   * Option rows: always false.
   */
  hasAuditLog: boolean
}

/** Contract: `GET /api/cash/ledger?page=&size=` → 200. `page` starts at 1. */
export interface CashLedgerPage {
  items: CashLedgerEntry[]
  page: number
  size: number
  totalItems: number
  /** 0 when there are no entries. */
  totalPages: number
}

/** Contract: FEAT-007 feature-specific error code (HTTP 422); `message` is user-facing Chinese. */
export const CASH_INSUFFICIENT = 'CASH_INSUFFICIENT'

// ---------------------------------------------------------------------------
// FEAT-001 录入开仓期权交易
// ---------------------------------------------------------------------------

/** "YYYY-MM-DD". */
export type LocalDateString = string

export type OptionType = 'CALL' | 'PUT'

/** FEAT-001 only accepts opening actions (BTC / STC come with FEAT-004). */
export type OpeningAction = 'BTO' | 'STO'

/** Contract: `POST /api/option-trades` request body. */
export interface CreateOptionTradeRequest {
  /** Sent as typed; the backend trims and upper-cases it. */
  symbol: string
  expirationDate: LocalDateString
  /** > 0, at most 3 decimals. */
  strike: string
  optionType: OptionType
  action: OpeningAction
  /** Positive integer. */
  contracts: number
  /** Net amount incl. fees: STO = received after fees, BTO = paid incl. fees. > 0, ≤ 2 decimals. */
  netAmount: MoneyString
  /** New York local time; the backend converts it to UTC. */
  tradedAtLocal: LocalDateTimeString
  /** Positive integer; null → 100. */
  multiplier: number | null
  /** At most 500 characters; null / blank = no note. */
  note: string | null
}

/** Contract: `POST /api/option-trades` → 201 and `GET /api/option-trades/{id}` → 200. */
export interface OptionTrade extends RowAccountFields {
  id: number
  symbol: string
  expirationDate: LocalDateString
  /** Trailing zeros removed, e.g. "200", "12.5". */
  strike: string
  optionType: OptionType
  /**
   * Open string type: FEAT-004 adds BTC / STC, FEAT-012 EXP (到期作废), FEAT-013 ASG (被指派),
   * FEAT-014 EXR (行权).
   */
  action:
    | OpeningAction
    | ClosingAction
    | 'EXP'
    | 'ASG'
    | 'EXR'
    /** FEAT-062: 拆股移除 (old contract) / 拆股调整开仓 (adjusted contract), generated by a split. */
    | 'SPLIT_REMOVE'
    | 'SPLIT_OPEN'
    | (string & {})
  contracts: number
  multiplier: number
  netAmount: MoneyString
  tradedAt: InstantString
  /** Same instant as New York local "YYYY-MM-DDTHH:mm:ss". */
  tradedAtLocal: LocalDateTimeString
  /** Signed effect on total cash. */
  cashChange: MoneyString
  /** Effect on frozen cash. */
  frozenChange: MoneyString
  /** e.g. "AAPL 2026-12-18 200 P". */
  contractLabel: string
  note: string | null
  /** FEAT-012: null for an EXP record without a ledger entry (long / short call). */
  ledgerEntryId: number | null
  createdAt: InstantString
  /** FEAT-004: lots closed by this trade (FIFO order); null for opening trades. */
  coveredLots: CoveredLot[] | null
  /** FEAT-004: realized P&L of this close (profit +, loss −); null for opening trades. */
  realizedPnl: MoneyString | null
  /** True when OPTION_TRADE + id has audit records (shows 历史). */
  hasAuditLog: boolean
  /** FEAT-012: direction of the expired position (SHORT / LONG) for EXP records; null otherwise. */
  expiredDirection: PositionDirection | null
  /** FEAT-013: only ASG records (被指派); null otherwise. */
  assignment: OptionTradeAssignment | null
  /** FEAT-014: only EXR records (行权); null otherwise (optional: older fixtures). */
  exercise?: OptionTradeExercise | null
  /** FEAT-062: SPLIT_* → the split stock record id; else null (optional). */
  splitTradeId?: number | null
  /** FEAT-062: SPLIT_* → direction of the removed / carried position; else null (optional). */
  splitDirection?: PositionDirection | null
  /** FEAT-062: SPLIT_OPEN → the original opening lot; else null (optional). */
  carriedFrom?: OptionCarriedFrom | null
  /** FEAT-062: SPLIT_* and every record on an adjusted contract; else null (optional). */
  adjustedContract?: OptionTradeAdjustedContract | null
  /** FEAT-062: deliverable symbol (= symbol for normal contracts) (optional: older fixtures). */
  deliverableSymbol?: string
}

/** FEAT-062: `carriedFrom` of a SPLIT_OPEN record (the original opening trade). */
export interface OptionCarriedFrom {
  tradeId: number
  action: string
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
}

/** FEAT-062: `carriedFrom` of a lot (positions, covered lots, close lot choices). */
export interface OptionLotCarriedFrom {
  tradeId: number
  action: string
}

/** FEAT-062: `adjustedContract` of an option trade. */
export interface OptionTradeAdjustedContract {
  id: number
  symbol: string
  contractLabel: string
  originalContractLabel: string
  splitRatioLabel: string
  splitEffectiveDate: LocalDateString
}

/** FEAT-014: `exercise` of an EXR record; every value is the backend's (current replay). */
export interface OptionTradeExercise {
  /** New York date; the record time is that date 16:00 NY. */
  exerciseDate: LocalDateString
  exerciseFee: MoneyString
  /** Sum of the exercised lots' opening net amounts (positive). */
  premium: MoneyString
  shares: number
  /** Call: strike × shares, rounded up to the cent (Q96); null for a put. */
  purchaseAmount: MoneyString | null
  /** Call: purchaseAmount + premium + exerciseFee; null for a put. */
  stockCost: MoneyString | null
  /** Call: HALF_UP to 4 decimals, display only; null for a put. */
  stockCostPerShare: PriceString | null
  /** Put: strike × shares, rounded down to the cent (Q99); null for a call. */
  saleAmount: MoneyString | null
  /** Put: saleAmount − premium − exerciseFee; null for a call. */
  proceeds: MoneyString | null
  /** Put: FIFO cost of the delivered shares; null for a call. */
  soldCost: MoneyString | null
  /** Put: proceeds − soldCost (may be negative); null for a call. */
  stockRealizedPnl: MoneyString | null
  /** Put: delivered stock lots (saved choice, lot time order); null for a call. */
  soldLots: StockSoldLot[] | null
  /** FEAT-054 put: how the delivered lots were chosen; null for a call (optional: older fixtures). */
  lotMode?: StockLotMode | null
  /** The generated stock record: EXERCISE_BUY (call) or EXERCISE_SELL (put). */
  stockTradeId: number
}

/** FEAT-013: `assignment` of an ASG record; every value is the backend's (current replay). */
export interface OptionTradeAssignment {
  /** New York date; the record time is that date 16:00 NY. */
  assignmentDate: LocalDateString
  assignmentFee: MoneyString
  /** Sum of the assigned lots' opening net amounts. */
  premium: MoneyString
  shares: number
  /** Put: strike × shares, rounded up to the cent (Q96); null for a call (FEAT-041). */
  purchaseAmount: MoneyString | null
  /** Put: purchaseAmount − premium + assignmentFee; null for a call. */
  stockCost: MoneyString | null
  /** Put: HALF_UP to 4 decimals, display only (Q88); null for a call. */
  stockCostPerShare: PriceString | null
  /** FEAT-041 call: strike × shares, rounded down to the cent (Q99); null for a put. */
  saleAmount?: MoneyString | null
  /** FEAT-041 call: saleAmount + premium − assignmentFee (stock sale proceeds); null for a put. */
  proceeds?: MoneyString | null
  /** FEAT-041 call: FIFO cost of the delivered shares; null for a put. */
  soldCost?: MoneyString | null
  /** FEAT-041 call: proceeds − soldCost (may be negative); null for a put. */
  stockRealizedPnl?: MoneyString | null
  /** FEAT-041 call: delivered stock lots (saved choice, lot time order); null for a put. */
  soldLots?: StockSoldLot[] | null
  /** FEAT-054 call: how the delivered lots were chosen; null for a put. */
  lotMode?: StockLotMode | null
  /** The generated stock record: ASSIGN_BUY (put) or ASSIGN_SELL (call, FEAT-041). */
  stockTradeId: number
}

// ---------------------------------------------------------------------------
// FEAT-002 交易列表与筛选
// ---------------------------------------------------------------------------

/**
 * Trade actions accepted by the list filter (FEAT-012 adds EXP 到期作废, FEAT-013 ASG 被指派,
 * FEAT-014 EXR 行权).
 */
export type TradeAction =
  | 'BTO'
  | 'STO'
  | 'BTC'
  | 'STC'
  | 'EXP'
  | 'ASG'
  | 'EXR'
  /** FEAT-062. */
  | 'SPLIT_REMOVE'
  | 'SPLIT_OPEN'

/**
 * Contract: `GET /api/option-trades` query parameters. All filters optional; omitted = no filter.
 * `action` is multi-valued (sent as repeated `action=` params).
 */
export interface OptionTradeListParams {
  symbol?: string
  expirationDate?: LocalDateString
  strike?: string
  optionType?: OptionType
  action?: TradeAction[]
  /** New York date, inclusive. */
  startDate?: LocalDateString
  /** New York date, inclusive. */
  endDate?: LocalDateString
  /** From 1. */
  page: number
  /** 1–100. */
  size: number
}

/** Contract: `GET /api/option-trades` → 200. Items have the same shape as `GET /api/option-trades/{id}`. */
export interface OptionTradePage {
  items: OptionTrade[]
  page: number
  size: number
  totalItems: number
  /** 0 when nothing matches. */
  totalPages: number
}

// ---------------------------------------------------------------------------
// FEAT-003 期权持仓汇总
// ---------------------------------------------------------------------------

/** SHORT (built by STO) / LONG (built by BTO). Open type for safety: unknown values shown as-is. */
export type PositionDirection = 'SHORT' | 'LONG' | (string & {})

/** ACTIVE (dte > 0) / EXPIRES_TODAY (dte = 0) / EXPIRED (dte < 0). */
export type ExpirationStatus = 'ACTIVE' | 'EXPIRES_TODAY' | 'EXPIRED' | (string & {})

/**
 * Contract: `GET /api/option-positions` → `positions[].lots[]` (FIFO order).
 * FEAT-048: also the lot's `marketValue` / `unrealizedPnl` / `unrealizedPnlPercent` /
 * `unrealizedStatus` / `unrealizedLabel` (same formats as the row; status and label = the row's).
 */
export interface OptionPositionLot extends UnrealizedFields {
  tradeId: number
  action: string
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  originalContracts: number
  remainingContracts: number
  /** Signed by cash direction (short +, long −). */
  originalNetAmount: MoneyString
  remainingNetAmount: MoneyString
  originalFrozen: MoneyString
  remainingFrozen: MoneyString
  note: string | null
  /** FEAT-039: short-call lots only (null otherwise). */
  coverage?: CoverageStatus | null
  /** FEAT-039: remainingContracts × multiplier for short-call lots; null otherwise. */
  requiredShares?: number | null
  /** FEAT-039: LEGACY lots only — first instant the invariant fails, and shares held then. */
  shortfallAt?: InstantString | null
  shortfallAtLocal?: LocalDateTimeString | null
  shortfallHeldShares?: number | null
  /**
   * FEAT-051 (rule 3): the lot the 平仓 dialog preselects (the earliest lot → true, others false).
   * Optional: older fixtures (the dialog then falls back to the first lot).
   */
  closeDefault?: boolean
  /** FEAT-062: SPLIT_OPEN lots → the original opening trade; else null (optional). */
  carriedFrom?: OptionLotCarriedFrom | null
}

/** FEAT-039: coverage status of an STO call lot. */
export type CoverageStatus = 'CHECKED' | 'LEGACY' | (string & {})

/** Contract: `GET /api/option-positions` → `positions[]`. Every value is display-ready. */
export interface OptionPosition extends UnrealizedFields, RowAccountFields {
  /** FEAT-004: action that closes this position (short → BTC, long → STC). */
  closeAction: ClosingAction
  /**
   * FEAT-004: contract counts that can be closed now (cumulative whole earliest lots), ascending.
   * FEAT-051: no longer used by the 平仓 dialog (it picks lots from `lots[]`).
   */
  allowedCloseContracts: number[]
  /** FEAT-012: now < expiration date 16:00 New York; the 平仓 button is shown only when true. */
  closable: boolean
  /** FEAT-012: 到期待确认 (16:00 ≤ now < 17:30 on the expiration date); no buttons. */
  expiryPending: boolean
  /** FEAT-012: now ≥ expiration date 17:30 New York; the 作废 button is shown only when true. */
  expirable: boolean
  /** FEAT-012: contracts held at 16:00 on the expiration date; sent as-is as the expire `contracts`. */
  expiryContracts: number
  /** FEAT-012: when the expiry would be recorded (expiration date 16:00 NY), UTC. */
  expiryAt: InstantString
  /** FEAT-012: same instant as New York local "YYYY-MM-DDTHH:mm:ss". */
  expiryAtLocal: LocalDateTimeString
  /** FEAT-013: short put (any time, incl. 到期待确认); the 被指派 button is shown only when true. */
  assignable: boolean
  /** FEAT-013: whole earliest-lot choices, ascending; [] when not assignable. */
  assignChoices: AssignChoice[]
  /** FEAT-013: latest selectable assignment date (NY); null when not assignable. */
  assignmentDateMax: LocalDateString | null
  /** FEAT-013: default assignment date (NY); null when not assignable. */
  assignmentDateDefault: LocalDateString | null
  symbol: string
  expirationDate: LocalDateString
  /** Trailing zeros removed; usable as-is as the FEAT-002 `strike` filter. */
  strike: string
  optionType: OptionType
  contractLabel: string
  direction: PositionDirection
  contracts: number
  multiplier: number
  /** Signed: short +, long −. */
  openingNetTotal: MoneyString
  /** HALF_UP to the cent, display only. */
  averageNetPerContract: MoneyString
  frozenCash: MoneyString
  dte: number
  expirationStatus: ExpirationStatus
  /** N in "已过期 N 天"; 0 when not expired. */
  daysPastExpiration: number
  /**
   * FEAT-009 (Q125): trading days in (asOfDate, expirationDate]; 0 on the expiry day, null once
   * expired (shown as "—"). Optional: older fixtures.
   */
  remainingTradingDays?: number | null
  lotCount: number
  lots: OptionPositionLot[]
  /**
   * FEAT-014: long position (call or put) at any time; the 行权 button is shown only when true.
   * Optional: older fixtures.
   */
  exercisable?: boolean
  /** FEAT-014: whole earliest-lot choices, ascending; [] when not exercisable. */
  exerciseChoices?: AssignChoice[]
  /** FEAT-014: latest selectable exercise date (NY); null when not exercisable. */
  exerciseDateMax?: LocalDateString | null
  /** FEAT-014: default exercise date (NY); null when not exercisable. */
  exerciseDateDefault?: LocalDateString | null
  /** FEAT-014: long call rows → current available cash (display only); null otherwise. */
  availableCash?: MoneyString | null
  /**
   * FEAT-041: short call rows → current shares of the underlying held (may be 0). FEAT-014: also
   * long put rows. null otherwise — so a non-null value does NOT mean "short call row".
   */
  underlyingShares?: number | null
  /** FEAT-039 (short call rows; null otherwise): shares needed by CHECKED lots (0 when none). */
  coveredShares?: number | null
  /** FEAT-039: remaining contracts of LEGACY lots (0 when none). */
  uncoveredContracts?: number | null
  /** FEAT-039: shares needed by LEGACY lots. */
  uncoveredShares?: number | null
  /**
   * FEAT-039: current available shares of the underlying (may be 0) on short call rows; FEAT-014:
   * also on long put rows (the other coverage fields stay null there).
   */
  availableShares?: number | null
  /** FEAT-039: earliest shortfall instant among LEGACY lots; null when none. */
  uncoveredShortfallAt?: InstantString | null
  /** FEAT-039: same instant as New York local "YYYY-MM-DDTHH:mm:ss". */
  uncoveredShortfallAtLocal?: LocalDateTimeString | null
  /** FEAT-039: shares held at that instant. */
  uncoveredShortfallHeldShares?: number | null
  /**
   * FEAT-042: the expiration date is an active ad-hoc closure (affected position); the 临时休市
   * tag is shown beside the expiration date when true. Optional: older fixtures.
   */
  expiresOnAdhocClosure?: boolean
  /** FEAT-042: that closure's `eventName` (tag tooltip) when `expiresOnAdhocClosure`; else null. */
  adhocClosureEventName?: string | null
  /**
   * FEAT-043: the 调整到期日 button is shown only when true (ad-hoc closure expiry, contract not
   * settled, not adjusted before). Optional: older fixtures.
   */
  expirationAdjustable?: boolean
  /** FEAT-043: records the adjustment will change (opens + closes); 0 when not adjustable. */
  expirationAdjustmentRecordCount?: number
  /** FEAT-043: default new expiration date (trading day before the closure); null when not adjustable. */
  defaultNewExpirationDate?: LocalDateString | null
  /** FEAT-043: earliest selectable new expiration date (inclusive); null when not adjustable. */
  newExpirationDateMin?: LocalDateString | null
  /** FEAT-043: latest selectable new expiration date (inclusive); null when not adjustable. */
  newExpirationDateMax?: LocalDateString | null
  /**
   * FEAT-016: quote of the underlying (shared across accounts). Never null in the contract;
   * optional here for older fixtures (missing → shown as 无报价).
   */
  underlyingQuote?: UnderlyingQuote
  /** FEAT-016: quote of this contract (shared across accounts). Optional: older fixtures. */
  optionQuote?: OptionQuote
  /**
   * FEAT-018: IV / Greeks of this row. Never null in the contract; optional here for older
   * fixtures / responses (missing → the five Greeks columns show "—").
   */
  greeks?: OptionGreeks
  /** FEAT-062 (all optional: older fixtures): an adjusted contract after a split. */
  adjusted?: boolean
  adjustedContractId?: number | null
  /** FEAT-062: deliverable symbol (= symbol for normal contracts); FEAT-021 groups by it. */
  deliverableSymbol?: string
  deliverableSharesPerContract?: number
  /** null for normal contracts and while 未定. */
  deliverableCashPerContract?: MoneyString | null
  deliverableCashPending?: boolean
  /** e.g. "调整后（每张 12 股 + 现金）"; null for normal contracts. */
  adjustmentLabel?: string | null
  splitTradeId?: number | null
  splitRatioLabel?: string | null
  splitEffectiveDate?: LocalDateString | null
  /** QUOTE / MANUAL_MARK / DELIVERABLE; null when unrealizedStatus ≠ OK. */
  valuationSource?: OptionValuationSource | null
  /** "按交割物估值" / "按交割物估值、交割现金未定" / "手动 mark"; always null for normal contracts. */
  valuationLabel?: string | null
  /** DELIVERABLE only: value per contract (HALF_UP 2, ≥ 0); else null. */
  deliverableValuePerContract?: MoneyString | null
}

/** FEAT-062: where a position's market value comes from. */
export type OptionValuationSource = 'QUOTE' | 'MANUAL_MARK' | 'DELIVERABLE' | (string & {})

/** FEAT-018 per-row Greeks status (decision order: EXPIRED_PENDING, NO_QUOTE, OK). */
export type GreeksStatus =
  | 'OK'
  | 'NO_QUOTE'
  | 'EXPIRED_PENDING'
  /** FEAT-062 (Q338): adjusted contracts (label "—"). */
  | 'NOT_APPLICABLE'

/**
 * Contract: `positions[].greeks` of `GET /api/option-positions` (FEAT-018). Every value is the
 * backend's; the frontend only formats. All value fields are null unless `status = OK`; a single
 * null field (none given / not computable) only affects that field (Q172).
 */
export interface OptionGreeks {
  status: GreeksStatus
  /** `无报价` / `已到期，待处理`; null when OK. Shown verbatim in all five columns. */
  label: string | null
  /**
   * FEAT-052: source of the quote the Greeks belong to — `YAHOO` (computed by the backend with
   * Black-Scholes) / `CBOE` (CBOE values); null when never quoted. Display only, never branched on.
   */
  source: QuoteSource | (string & {}) | null
  /** IV percent already ×100, scale 2, no "%" ("35.12"). */
  ivPercent: string | null
  /** Per-contract value (long view, not flipped), scale 4 ("-0.3021"). */
  deltaPerContract: string | null
  /** Position value (per contract × contracts × multiplier × direction), scale 2, no "+" ("30.21"). */
  deltaPosition: string | null
  gammaPerContract: string | null
  gammaPosition: string | null
  thetaPerContract: string | null
  thetaPosition: string | null
  vegaPerContract: string | null
  vegaPosition: string | null
  /** Quote time the Greeks belong to; null when never quoted. */
  quoteTime: InstantString | null
  quoteTimeLocal: LocalDateTimeString | null
  /**
   * When the mark is manual, the backend's note chosen by source (shown verbatim): Yahoo
   * `Greeks 按 Yahoo 报价计算（MM-DD HH:mm），未随手动 Mark 调整`, CBOE
   * `Greeks 按 CBOE 报价（MM-DD HH:mm），未随手动 Mark 调整`; else null.
   */
  manualMarkNote: string | null
}

/** Contract: `GET /api/option-positions` → 200. */
export interface OptionPositionsResponse {
  /** "Today" in New York, "YYYY-MM-DD". */
  asOfDate: LocalDateString
  positionCount: number
  frozenTotal: MoneyString
  positions: OptionPosition[]
}

// ---------------------------------------------------------------------------
// FEAT-004 录入平仓交易
// ---------------------------------------------------------------------------

export type ClosingAction = 'BTC' | 'STC'

/** Contract: trade representation `coveredLots[]` (lots closed by a BTC / STC). */
export interface CoveredLot {
  tradeId: number
  action: string
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  contracts: number
  /** Opening net amount, signed by cash direction (STO +, BTO −). */
  netAmount: MoneyString
  /** Frozen cash of the lot (released by BTC of a short put); "0.00" if none. */
  frozen: MoneyString
  /** FEAT-062: SPLIT_OPEN lots → the original opening trade; else null (optional). */
  carriedFrom?: OptionLotCarriedFrom | null
}

/**
 * Contract: `POST /api/option-trades/closes` request body (no multiplier: taken from the position).
 * FEAT-051: with `lotTradeIds` (chosen-lots mode, the positions-page dialog) `contracts` may be
 * omitted (= sum of the chosen lots); without it (FIFO mode, 录入交易 page, Q257) `contracts` is
 * required.
 */
export interface CreateCloseTradeRequest {
  symbol: string
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  action: ClosingAction
  contracts?: number
  /** FEAT-051: opening trade ids of the lots to close (order irrelevant, at least one). */
  lotTradeIds?: number[] | null
  /** BTC = paid incl. fees, STC = received after fees. > 0, ≤ 2 decimals. */
  netAmount: MoneyString
  tradedAtLocal: LocalDateTimeString
  note: string | null
}

// ---------------------------------------------------------------------------
// FEAT-012 到期作废
// ---------------------------------------------------------------------------

/**
 * Contract: `POST /api/option-trades/expirations` request body; 201 returns the EXP record
 * (`OptionTrade`). `contracts` is the position's `expiryContracts` passed back unchanged (it only
 * detects a position change while the dialog is open; not a user input).
 */
export interface CreateExpirationRequest {
  symbol: string
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  contracts: number
}

// ---------------------------------------------------------------------------
// FEAT-015 到期批量作废
// ---------------------------------------------------------------------------

/**
 * Contract: `POST /api/option-trades/expirations/batch` request body. Each item is exactly a
 * FEAT-012 expire request (`contracts` = the position's `expiryContracts`, passed back unchanged).
 */
export interface CreateExpirationBatchRequest {
  items: CreateExpirationRequest[]
}

/** Contract: `POST /api/option-trades/expirations/batch` → 201. */
export interface ExpirationBatchResponse {
  count: number
  /** Sum of `expirations[].realizedPnl`, scale 2. */
  realizedPnlTotal: MoneyString
  /** Sum of `expirations[].frozenChange`, scale 2, ≤ 0. */
  frozenChangeTotal: MoneyString
  /**
   * One EXP record per item, in processing order (same representation as the FEAT-012 201
   * response). Match to rows by contract, never by index.
   */
  expirations: OptionTrade[]
}

/** FEAT-015 failure codes (FEAT-012 checks 2–5); other values are shown as-is. */
export type ExpirationFailureCode =
  | 'EXPIRY_TOO_EARLY'
  | 'NO_POSITION_TO_EXPIRE'
  | 'POSITION_CHANGED'
  | 'EXPIRY_BLOCKED_BY_LATE_TRADE'
  | (string & {})

/** Contract: 422 `BATCH_EXPIRATION_REJECTED` → `failures[]` (extension of the unified error). */
export interface ExpirationBatchFailure {
  /** Index of the item in the request `items` (0-based). */
  index: number
  /** Normalized contract (symbol upper-case, strike without trailing zeros). */
  symbol: string
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  contractLabel: string
  code: ExpirationFailureCode
  /** Same text as the single expire would return; shown verbatim beside the row. */
  message: string
}

/** Contract: the 422 `BATCH_EXPIRATION_REJECTED` body (unified error + `failures`). */
export interface ExpirationBatchRejectedResponse extends ApiErrorResponse {
  failures: ExpirationBatchFailure[]
}

// ---------------------------------------------------------------------------
// FEAT-013 卖出 put 被指派
// ---------------------------------------------------------------------------

/** Contract: `positions[].assignChoices[]`. */
export interface AssignChoice {
  contracts: number
  /** contracts × multiplier. */
  shares: number
}

/**
 * Contract: `POST /api/option-trades/assignments` request body; 201 returns the ASG record
 * (`OptionTrade` with `assignment`).
 */
export interface CreateAssignmentRequest {
  symbol: string
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  /** One of the position's `assignChoices[].contracts`. */
  contracts: number
  /** New York date; recorded at that date 16:00 NY. */
  assignmentDate: LocalDateString
  /** null / empty = "0.00"; ≥ 0, ≤ 2 decimals. */
  assignmentFee: MoneyString | null
  /** FEAT-054: short call only; left out = FIFO. Sum must be contracts × multiplier. */
  selectedLots?: SelectedStockLot[]
  /** At most 500 characters; null / blank = no note. */
  note: string | null
}

/** FEAT-013 error codes (HTTP 422; `message` is user-facing Chinese). */
export const ASSIGNMENT_DATE_INVALID = 'ASSIGNMENT_DATE_INVALID'
export const ASSIGNMENT_NOT_EDITABLE = 'ASSIGNMENT_NOT_EDITABLE'
export const STOCK_TRADE_FROM_ASSIGNMENT = 'STOCK_TRADE_FROM_ASSIGNMENT'
// ---------------------------------------------------------------------------
// FEAT-014 主动行权
// ---------------------------------------------------------------------------

/**
 * Contract: `POST /api/option-trades/exercises` request body; 201 returns the EXR record
 * (`OptionTrade` with `exercise`).
 */
export interface CreateExerciseRequest {
  symbol: string
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  /** One of the position's `exerciseChoices[].contracts`. */
  contracts: number
  /** New York date; recorded at that date 16:00 NY. */
  exerciseDate: LocalDateString
  /** null / empty = "0.00"; ≥ 0, ≤ 2 decimals. */
  exerciseFee: MoneyString | null
  /** FEAT-054: long put only; left out = FIFO. Sum must be contracts × multiplier. */
  selectedLots?: SelectedStockLot[]
  /** At most 500 characters; null / blank = no note. */
  note: string | null
}

/** FEAT-014 error codes (HTTP 422; `message` is user-facing Chinese, shown verbatim). */
export const EXERCISE_SHORT_POSITION = 'EXERCISE_SHORT_POSITION'
export const EXERCISE_DATE_INVALID = 'EXERCISE_DATE_INVALID'
export const NO_POSITION_TO_EXERCISE = 'NO_POSITION_TO_EXERCISE'
export const EXERCISE_PROCEEDS_NOT_POSITIVE = 'EXERCISE_PROCEEDS_NOT_POSITIVE'
export const EXERCISE_NOT_EDITABLE = 'EXERCISE_NOT_EDITABLE'
export const STOCK_TRADE_FROM_EXERCISE = 'STOCK_TRADE_FROM_EXERCISE'

/**
 * FEAT-041 error code (HTTP 422; shown verbatim). FEAT-041 also returns SHARES_INSUFFICIENT
 * (declared with FEAT-011) for a call assignment without enough shares.
 */
export const ASSIGNMENT_PROCEEDS_NOT_POSITIVE = 'ASSIGNMENT_PROCEEDS_NOT_POSITIVE'
/**
 * FEAT-039 error code (HTTP 422, `details` []): covered-call coverage check (E1 / E2 / E3) on
 * option / stock trade create, edit, delete and assignments. `message` is shown verbatim.
 */
export const COVERAGE_INSUFFICIENT = 'COVERAGE_INSUFFICIENT'

// ---------------------------------------------------------------------------
// FEAT-005 修改 / 删除与审计
// ---------------------------------------------------------------------------

/**
 * Contract: `PUT /api/option-trades/{id}` request body — full replacement of the editable fields
 * (omitting / null `note` clears it). `multiplier` only for opens (null = unchanged); omit for closes.
 */
export interface UpdateOptionTradeRequest {
  /** Required for opens; FEAT-051: omitted for closes (= sum of the chosen lots). */
  contracts?: number
  netAmount: MoneyString
  tradedAtLocal: LocalDateTimeString
  multiplier?: number | null
  note: string | null
  /** FEAT-051 (closes only): the new chosen lots (whole replacement); omitted / null = unchanged. */
  lotTradeIds?: number[] | null
}

/**
 * FEAT-051: `GET /api/option-trades/{id}/close-lot-choices` → `lots[]`. Same fields as
 * `coveredLots[]` plus `selected` (one of the close's current chosen lots). No unrealized P&L.
 */
export interface CloseLotChoice extends CoveredLot {
  selected: boolean
}

/** FEAT-051: `GET /api/option-trades/{id}/close-lot-choices[?tradedAtLocal=]` → 200. */
export interface CloseLotChoicesResponse {
  closeTradeId: number
  /** The instant the choices were computed for (the query param or the close's current time). */
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  /** Ascending by opening (time, id). */
  lots: CloseLotChoice[]
}

/** FEAT-051 error code (HTTP 422; `message` is user-facing Chinese, shown verbatim). */
export const CLOSE_LOTS_INVALID = 'CLOSE_LOTS_INVALID'

/** Contract: `PUT /api/cash/transfers/{id}` request body (same as create). */
export type UpdateCashTransferRequest = CreateCashTransferRequest

export type AuditObjectType =
  | 'OPTION_TRADE'
  | 'CASH_TRANSFER'
  | 'ACCOUNT'
  | 'STOCK_TRADE'
  /** FEAT-062: 每张交割现金 changes of an adjusted contract. */
  | 'ADJUSTED_CONTRACT'
/** FEAT-043 adds `ADJUST_EXPIRATION` (调整到期日). */
export type AuditOperation =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'ADJUST_EXPIRATION'
  | (string & {})

/** FEAT-051: one entry of a close snapshot's `selectedLots` (opening time order). */
export interface AuditSelectedLot {
  tradeId: number
  action: string
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  contracts: number
}

/**
 * FEAT-054: one entry of a stock sale snapshot's `selectedLots` (also the flat `selectedLots` of a
 * deleted call ASG / put EXR), lot time order; no cost.
 */
export interface AuditStockSelectedLot {
  tradeId: number
  type: StockRecordType | (string & {})
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  tradeDate: LocalDateString | null
  shares: number
}

/** FEAT-062: `before.options[]` of a split's DELETE audit (affected options). */
export interface AuditSplitOption {
  contractLabel: string
  direction: string
  contracts: number
  newContractLabel: string
  deliverableSharesPerContract: number
  deliverableCashPerContract: MoneyString | null
}

/**
 * A value of an audit snapshot; FEAT-051 adds the `selectedLots` array on close snapshots,
 * FEAT-054 the stock-lot `selectedLots` (with `lotMode`) on stock sale / call ASG / put EXR ones.
 */
export type AuditSnapshotValue =
  | string
  | number
  | null
  | AuditSelectedLot[]
  | AuditStockSelectedLot[]
  | AuditSplitOption[]

/** A full snapshot of the object (trade or transfer fields, see contract); display only. */
export type AuditSnapshot = Record<string, AuditSnapshotValue>

export interface AuditFieldChange {
  field: string
  label: string
  before: string
  after: string
  /** e.g. "净额：360.00 → 365.00" — displayed as-is. */
  text: string
}

export interface AuditSideEffect {
  tradeId: number
  action: string
  contractLabel: string
  field: string
  before: string
  after: string
  /** e.g. "交易 #3 BTC 冻结变动 −24.70 → −24.69" — displayed as-is. */
  text: string
}

/** Contract: `GET /api/audit-log` → `items[]`. */
export interface AuditRecord {
  id: number
  operatedAt: InstantString
  operation: AuditOperation
  objectType: AuditObjectType | (string & {})
  objectId: number
  summary: string
  /** null for CREATE (FEAT-033 account creation). */
  before: AuditSnapshot | null
  /** null for DELETE. */
  after: AuditSnapshot | null
  changes: AuditFieldChange[]
  sideEffects: AuditSideEffect[]
  /** FEAT-043: set on `ADJUST_EXPIRATION` records, null otherwise. Optional: older fixtures. */
  expirationAdjustment?: AuditExpirationAdjustment | null
}

/** Contract: `GET /api/audit-log?objectType=&objectId=&page=&size=` → 200. */
export interface AuditLogPage {
  items: AuditRecord[]
  page: number
  size: number
  totalItems: number
  totalPages: number
}

export interface AuditLogParams {
  objectType?: AuditObjectType
  objectId?: number
  page: number
  size: number
}

// ---------------------------------------------------------------------------
// FEAT-006 已平仓记录 / 已实现盈亏
// ---------------------------------------------------------------------------

/**
 * FEAT-040: record type of a closed-trades row. Option trade ids and stock record ids are separate
 * sequences, so a row is identified by `type` + `id` (row keys, 历史 links).
 */
export type ClosedRecordType = 'OPTION' | 'STOCK'

/** Fields shared by both row types of `GET /api/closed-trades` → `items[]`. */
interface ClosedRecordBase extends RowAccountFields {
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  symbol: string
  /** Signed by cash direction (stock rows: −sold cost). */
  openingNetTotal: MoneyString
  /** Signed by cash direction (stock rows: +proceeds). */
  closeNetAmount: MoneyString
  realizedPnl: MoneyString
  note: string | null
  /** True when the closing trade / sell record itself has audit records (shows 历史). */
  hasAuditLog: boolean
}

/** Contract: `GET /api/closed-trades` → `items[]` with `type: "OPTION"` (FEAT-006 / FEAT-012). */
export interface ClosedOptionRecord extends ClosedRecordBase {
  type: 'OPTION'
  /** Closing trade id (audit filter: OPTION_TRADE + id). */
  id: number
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  contractLabel: string
  /**
   * FEAT-012 adds EXP (到期作废: close net "0.00", recorded at the expiration date 16:00 NY);
   * FEAT-013 adds ASG (被指派: realized P&L always "0.00", the premium goes into the stock cost);
   * FEAT-014 adds EXR (行权: realized P&L always "0.00").
   */
  action: ClosingAction | 'EXP' | 'ASG' | 'EXR' | (string & {})
  /** Direction of the closed position: BTC → SHORT, STC → LONG, EXP → the expired position's. */
  closedDirection: PositionDirection
  contracts: number
  multiplier: number
  shares: null
  /** HALF_UP to the cent, display only. */
  openingNetPerContract: MoneyString
  costPerShare: null
  /** HALF_UP to the cent, display only. */
  closeNetPerContract: MoneyString
  pricePerShare: null
  coveredLots: CoveredLot[]
  soldLots: null
  /** FEAT-013: only ASG rows; null otherwise. */
  assignment: ClosedAssignment | null
  /** FEAT-014: only EXR rows; null otherwise (optional: older fixtures). */
  exercise?: ClosedExercise | null
  /** FEAT-014: always null on option rows. */
  exerciseTradeId?: null
  /** FEAT-062: deliverable symbol (= symbol for normal contracts) (optional). */
  deliverableSymbol?: string
}

/** FEAT-014: `exercise` of an EXR closed row (small text 得到 / 交出 N 股，成本 / 实收, FEAT-061). */
export interface ClosedExercise {
  shares: number
  /** Call: stock cost; null for a put. */
  stockCost: MoneyString | null
  /** Put: stock sale proceeds; null for a call. */
  proceeds: MoneyString | null
  /** The generated EXERCISE_BUY (call) / EXERCISE_SELL (put) stock record. */
  stockTradeId: number
}

/** FEAT-013: `assignment` of an ASG closed row (small text 得到 / 交出 N 股，成本 / 实收, FEAT-061). */
export interface ClosedAssignment {
  shares: number
  /** Put: stock cost; null for a call (FEAT-041). */
  stockCost: MoneyString | null
  /** FEAT-041 call: stock sale proceeds (行权价 × 股数 − 指派费, FEAT-061); null for a put. */
  proceeds?: MoneyString | null
  /** The generated ASSIGN_BUY (put) / ASSIGN_SELL (call) stock record. */
  stockTradeId: number
}

/** Contract (FEAT-040): `GET /api/closed-trades` → `items[].soldLots[]` (FIFO, earliest first). */
export interface ClosedSoldLot {
  /** Source stock record id (BUY or TRANSFER_IN). */
  tradeId: number
  type: StockRecordType | (string & {})
  tradedAt: InstantString
  /** TRANSFER_IN: that date 00:00 New York. */
  tradedAtLocal: LocalDateTimeString
  /** Only TRANSFER_IN lots. */
  tradeDate: LocalDateString | null
  shares: number
  /** Signed by cash direction (negative = −cost of this part), scale 2. */
  netAmount: MoneyString
}

/** Contract (FEAT-040): `GET /api/closed-trades` → `items[]` with `type: "STOCK"` (a stock sale). */
export interface ClosedStockRecord extends ClosedRecordBase {
  type: 'STOCK'
  /** Stock record id (audit filter: STOCK_TRADE + id). */
  id: number
  expirationDate: null
  strike: null
  optionType: null
  contractLabel: null
  /**
   * FEAT-041 adds ASSIGN_SELL (指派卖出), FEAT-014 EXERCISE_SELL (行权卖出, from a put exercise),
   * FEAT-028 FRACTION_CASH (零股现金: `shares` and `soldLots` null, `fractionalShares` set).
   */
  action: 'SELL' | 'ASSIGN_SELL' | 'EXERCISE_SELL' | 'FRACTION_CASH'
  closedDirection: null
  contracts: null
  multiplier: null
  /** Shares sold; null on FRACTION_CASH rows (FEAT-028). */
  shares: number | null
  /** FEAT-028: FRACTION_CASH rows → the fractional shares, 4 decimals; else null (optional). */
  fractionalShares?: string | null
  /** FEAT-028: FRACTION_CASH rows → the split record id; else null (optional). */
  splitTradeId?: number | null
  openingNetPerContract: null
  /** Sold cost ÷ shares, HALF_UP to 4 decimals, positive, display only (Q88). */
  costPerShare: PriceString
  closeNetPerContract: null
  /** Proceeds ÷ shares, HALF_UP to 4 decimals, positive, display only. */
  pricePerShare: PriceString
  coveredLots: null
  /** null on FRACTION_CASH rows (FEAT-028). */
  soldLots: ClosedSoldLot[] | null
  /** FEAT-054: how the sold lots were chosen (optional: older fixtures). */
  lotMode?: StockLotMode | null
  assignment: null
  /** FEAT-041: ASSIGN_SELL rows → the ASG record that generated it (来自被指派 #N); else null. */
  assignmentTradeId?: number | null
  /** FEAT-014: always null on stock rows. */
  exercise?: null
  /** FEAT-014: EXERCISE_SELL rows → the EXR record that generated it (来自行权 #N); else null. */
  exerciseTradeId?: number | null
}

/** Contract: `GET /api/closed-trades` → `items[]`. Every amount is signed by cash direction. */
export type ClosedTrade = ClosedOptionRecord | ClosedStockRecord

/**
 * Contract: `GET /api/closed-trades` query parameters = the trade list's (FEAT-002) plus the
 * FEAT-040 record `type` (omitted = both).
 */
export interface ClosedTradeListParams extends OptionTradeListParams {
  type?: ClosedRecordType
}

/** Contract: `GET /api/closed-trades` → 200. Totals cover ALL filtered results (Q46). */
export interface ClosedTradePage {
  items: ClosedTrade[]
  page: number
  size: number
  totalItems: number
  totalPages: number
  filteredCount: number
  filteredRealizedPnlTotal: MoneyString
}

// ---------------------------------------------------------------------------
// FEAT-008 首页概览 / 盈亏分析（FEAT-069）
// ---------------------------------------------------------------------------

/** FEAT-008 / FEAT-040: realized P&L figures include stock sales. */
export interface RealizedPnlFigure {
  closedCount: number
  /** Signed, scale 2. */
  total: MoneyString
}

/** Contract: `GET /api/dashboard` → 200. Every number is the backend's. */
export interface Dashboard {
  /** Today in New York, "YYYY-MM-DD". */
  asOfDate: LocalDateString
  /** Current New York month, "YYYY-MM". */
  currentMonth: string
  cash: CashSummary
  realizedPnl: RealizedPnlFigure
  currentMonthRealizedPnl: RealizedPnlFigure
  /**
   * FEAT-067: account fees, already negative and not part of the realized figures; null = never
   * any (optional for older responses). `currentMonth` is "0.00" when only this month has none.
   */
  accountFees?: { total: MoneyString; currentMonth: MoneyString } | null
  /** FEAT-068: positive, otherwise like `accountFees`. */
  dividends?: { total: MoneyString; currentMonth: MoneyString } | null
  interest?: { total: MoneyString; currentMonth: MoneyString } | null
  positions: {
    positionCount: number
    frozenTotal: MoneyString
    /** 0 ≤ DTE ≤ 7. */
    expiringWithin7DaysCount: number
    /** DTE < 0. */
    expiredUnprocessedCount: number
  }
  /** FEAT-040 (Q89): symbols with shares held > 0 (= `GET /api/stock-positions` positionCount). */
  stockPositions: {
    positionCount: number
  }
}

/** FEAT-040 (Q91): one record type's part of a P&L figure; 0 records = 0 / "0.00" (never null). */
export interface PnlBreakdown {
  closedCount: number
  realizedPnl: MoneyString
}

export interface PnlSymbolRow {
  symbol: string
  /** FEAT-040: options + stocks. */
  closedCount: number
  realizedPnl: MoneyString
  option: PnlBreakdown
  stock: PnlBreakdown
}

/** FEAT-070: a row of the 按标的 table. */
export interface PnlSymbolTableRow extends Omit<PnlSymbolRow, 'symbol'> {
  /** Null: the dividends without a symbol (at most one such row, the last). */
  symbol: string | null
  /** In the range, not part of `realizedPnl`; null = none. */
  dividends: MoneyString | null
}

export interface PnlMonthRow {
  /** "YYYY-MM" (New York month). */
  month: string
  closedCount: number
  realizedPnl: MoneyString
  option: PnlBreakdown
  stock: PnlBreakdown
}

/** FEAT-069: time range of `pnl-summary`, `account-value-history` and `statistics`. */
export type ReportRange =
  | 'LAST_1_MONTH'
  | 'LAST_3_MONTHS'
  | 'THIS_YEAR'
  | 'LAST_12_MONTHS'
  /** All time (not 全部账户). */
  | 'ALL'
  | 'CUSTOM'

export interface ReportRangeParams {
  range: ReportRange
  /** Only with `CUSTOM`, which needs at least one of the two. */
  startDate?: LocalDateString
  endDate?: LocalDateString
}

/** FEAT-069: the dates a range stands for; the same in all three responses. */
export interface ReportPeriod {
  /** Today in New York. */
  asOfDate: LocalDateString
  range: ReportRange
  /** Null: no record (up to `endDate`). */
  startDate: LocalDateString | null
  endDate: LocalDateString
}

/** FEAT-069: one row of 累计盈亏的组成. */
export interface PnlAllTimeRow {
  realizedPnl: MoneyString
  unrealizedPnl: MoneyString
  pnl: MoneyString
}

/** FEAT-069: all-time figures, whatever the range. All sums are the backend's. */
export interface PnlAllTime {
  option: PnlAllTimeRow
  stock: PnlAllTimeRow
  /** FEAT-068: null = never any (optional for older responses). */
  dividends?: MoneyString | null
  interest?: MoneyString | null
  /** `pnl` includes dividends and interest. Null without any fee, like `accountFees`. */
  beforeFees: PnlAllTimeRow | null
  /** Already negative. */
  accountFees: MoneyString | null
  /** `pnl` = 累计盈亏, with dividends, interest and fees; the other two are without. */
  total: PnlAllTimeRow
}

/** Contract: `GET /api/pnl-summary?range=&startDate=&endDate=` → 200. Totals row = the response totals. */
export interface PnlSummary {
  /** The dates used to filter, null = no limit; for the links to 已平仓. Shown dates: `period`. */
  startDate: LocalDateString | null
  endDate: LocalDateString | null
  /** FEAT-040: options + stocks. */
  closedCount: number
  realizedPnlTotal: MoneyString
  /** FEAT-040 (Q91): option part of the totals. */
  option: PnlBreakdown
  /** FEAT-040 (Q91): stock part of the totals. */
  stock: PnlBreakdown
  /** Alphabetical. */
  bySymbol: PnlSymbolRow[]
  /** Newest month first; months without closes omitted. */
  byMonth: PnlMonthRow[]
  /** FEAT-063: current unrealized snapshot, not affected by the range. */
  unrealized: PnlUnrealized
  /** FEAT-067: fees in the range, already negative, not part of any other total; null = none. */
  accountFees: MoneyString | null
  /** FEAT-068: in the range, like `accountFees` but positive (optional for older responses). */
  dividends?: MoneyString | null
  interest?: MoneyString | null
  // FEAT-069
  period: ReportPeriod
  allTime: PnlAllTime
  /** Every month of the range, empty ones too; oldest first. */
  monthSeries: PnlMonthRow[]
  /** The rows of `bySymbol`, highest P&L first. */
  symbolRanking: PnlSymbolRow[]
  /**
   * FEAT-070: `symbolRanking` with dividends, then the symbols with dividends only, then the ones
   * without a symbol. In display order; optional for older responses.
   */
  symbolTable?: PnlSymbolTableRow[]
}

/** FEAT-063: `pnl-summary.unrealized` = the FEAT-017 unrealized-summary + quote time (Q341). */
export interface PnlUnrealized extends UnrealizedSummaryResponse {
  /** Latest successful quote fetch (system-wide); null = never → `—`. */
  quotesLastSuccessAt: InstantString | null
  quotesLastSuccessAtLocal: LocalDateTimeString | null
}

// ---------------------------------------------------------------------------
// FEAT-033 多账户
// ---------------------------------------------------------------------------

/** Contract: `GET /api/accounts` → items (ascending id). Not an account number (Q51). */
export interface Account {
  id: number
  name: string
  brokerNote: string | null
  createdAt: InstantString
}

/** Contract: `POST /api/accounts` / `PUT /api/accounts/{id}` body (PUT replaces both fields). */
export interface SaveAccountRequest {
  name: string
  brokerNote: string | null
}

// ---------------------------------------------------------------------------
// FEAT-011 股票交易与股票持仓
// ---------------------------------------------------------------------------

/** BUY 买入 / SELL 卖出 / TRANSFER_IN 转入（期初持仓） — the types that can be entered. */
export type StockTradeType = 'BUY' | 'SELL' | 'TRANSFER_IN'

/**
 * Every stock record type: the entered ones plus the generated ones — FEAT-013 ASSIGN_BUY (指派买入),
 * FEAT-041 ASSIGN_SELL (指派卖出), FEAT-014 EXERCISE_BUY (行权买入) / EXERCISE_SELL (行权卖出).
 */
export type StockRecordType =
  | StockTradeType
  | 'ASSIGN_BUY'
  | 'ASSIGN_SELL'
  | 'EXERCISE_BUY'
  | 'EXERCISE_SELL'
  /** FEAT-028: 拆股 / 合股 (recorded on the 持仓 page; `split` holds the detail). */
  | 'SPLIT'
  /** FEAT-028: 零股现金 (cash for a split's fractional share; `splitTradeId` = the split). */
  | 'FRACTION_CASH'

/** Decimal with scale 4 as a string, display only (e.g. "7.5033"). */
export type PriceString = string

/** Contract: stock trade representation → `soldLots[]` (FIFO order). */
export interface StockSoldLot {
  /** Source record id (a BUY or TRANSFER_IN stock trade). */
  tradeId: number
  type: StockRecordType | (string & {})
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  /** Only for TRANSFER_IN lots. */
  tradeDate: LocalDateString | null
  /** Shares taken from this lot. */
  shares: number
  /** Cost of this part, scale 2. */
  cost: MoneyString
}

/** Contract: stock trade representation (POST / GET / PUT responses, list items). */
export interface StockTrade extends RowAccountFields {
  id: number
  type: StockRecordType | (string & {})
  symbol: string
  /** FEAT-028: null for SPLIT / FRACTION_CASH. */
  shares: number | null
  /**
   * Positive: paid (BUY), received (SELL / FRACTION_CASH) or total cost (TRANSFER_IN);
   * FEAT-028: null for SPLIT.
   */
  amount: MoneyString | null
  /** Signed effect on total cash; "0.00" for TRANSFER_IN / SPLIT. */
  cashChange: MoneyString
  /** amount ÷ shares, HALF_UP to 4 decimals (display only); FEAT-028: null for SPLIT. */
  pricePerShare: PriceString | null
  tradedAt: InstantString
  /** New York local "YYYY-MM-DDTHH:mm:ss" (TRANSFER_IN: "…T00:00:00"). */
  tradedAtLocal: LocalDateTimeString
  /** Only TRANSFER_IN: New York date. */
  tradeDate: LocalDateString | null
  note: string | null
  /** null for TRANSFER_IN. */
  ledgerEntryId: number | null
  createdAt: InstantString
  /** True once the record has been edited (shows 历史). */
  hasAuditLog: boolean
  /** Only SELL / ASSIGN_SELL (FEAT-041) / EXERCISE_SELL (FEAT-014). */
  soldCost: MoneyString | null
  /** Only SELL / ASSIGN_SELL: amount − soldCost (profit +, loss −). */
  realizedPnl: MoneyString | null
  /** Only SELL / ASSIGN_SELL / EXERCISE_SELL: the saved lots (lot time order). */
  soldLots: StockSoldLot[] | null
  /**
   * FEAT-054: SELL / ASSIGN_SELL / EXERCISE_SELL → FIFO or SPECIFIED; other types null
   * (optional: older fixtures).
   */
  lotMode?: StockLotMode | null
  /** FEAT-013 / FEAT-041: ASSIGN_BUY / ASSIGN_SELL → the ASG record that generated it; else null. */
  assignmentTradeId: number | null
  /**
   * FEAT-014: EXERCISE_BUY / EXERCISE_SELL → the EXR record that generated it; else null
   * (optional: older fixtures).
   */
  exerciseTradeId?: number | null
  /** FEAT-013 / FEAT-014: false for generated records (no 修改). */
  editable: boolean
  /** FEAT-013 / FEAT-014: false for generated records (no 删除). */
  deletable: boolean
  /** FEAT-028: FRACTION_CASH → the fractional shares (4 decimals); else null (optional). */
  fractionalShares?: string | null
  /** FEAT-028: FRACTION_CASH → its split record id; else null (optional). */
  splitTradeId?: number | null
  /** FEAT-028: SPLIT → the split detail (current state); else null (optional). */
  split?: StockSplitDetail | null
}

// ---------------------------------------------------------------------------
// FEAT-028 股票拆股 / 合股
// ---------------------------------------------------------------------------

/** `REVERSE_SPLIT` 合股 (new < old) / `SPLIT` 拆股. */
export type StockSplitKind = 'SPLIT' | 'REVERSE_SPLIT'

/** Source lot reference (same fields as FEAT-054 lot choices). */
export interface StockSplitLotRef {
  tradeId: number
  type: StockRecordType | (string & {})
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  /** Only TRANSFER_IN lots. */
  tradeDate: LocalDateString | null
}

/** `PENDING` 待现金入账 / `SETTLED` 已入账; null in a preview. */
export type StockSplitFractionStatus = 'PENDING' | 'SETTLED'

/** Contract: split detail → `fraction` (null when there is no fractional share). */
export interface StockSplitFraction {
  /** HALF_UP 4 decimals, display only (e.g. "0.5000"). */
  fractionalShares: string
  cost: MoneyString
  sourceLot: StockSplitLotRef
  status: StockSplitFractionStatus | (string & {}) | null
  cashTradeId: number | null
  cashAmount: MoneyString | null
  receivedDate: LocalDateString | null
  realizedPnl: MoneyString | null
}

/** Contract: split detail → `lots[]` (FIFO; includes lots that become 0 shares). */
export interface StockSplitLot extends StockSplitLotRef {
  sharesBefore: number
  costBefore: MoneyString
  sharesAfter: number
  costAfter: MoneyString
  /** null when sharesAfter is 0. */
  costPerShareAfter: PriceString | null
  fractionSource: boolean
}

/** Contract: split detail object (preview response, `split` of a SPLIT stock record). */
export interface StockSplitDetail {
  kind: StockSplitKind | (string & {})
  ratioOld: number
  ratioNew: number
  /** "合股 8 : 1" / "拆股 1 : 2", shown verbatim. */
  ratioLabel: string
  effectiveDate: LocalDateString
  effectiveAt: InstantString
  effectiveAtLocal: LocalDateTimeString
  sharesBefore: number
  sharesAfter: number
  costBefore: MoneyString
  costAfter: MoneyString
  /** null when sharesAfter is 0. */
  averageCostAfter: PriceString | null
  fraction: StockSplitFraction | null
  lots: StockSplitLot[]
  /** FEAT-062: affected option positions (expiration → strike → CALL first); [] when none. */
  options?: StockSplitOption[]
}

/** FEAT-062: `options[].lots[]` of a split detail (remaining lots at the split time, FIFO). */
export interface StockSplitOptionLot {
  tradeId: number
  action: string
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  contracts: number
  /** Remaining opening net amount, positive. */
  netAmount: MoneyString
  frozen: MoneyString
  /** Saved: the SPLIT_OPEN id; preview: null. */
  adjustedTradeId: number | null
}

/** FEAT-062: one affected option position of a split (preview or saved). */
export interface StockSplitOption {
  symbol: string
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  contractLabel: string
  direction: PositionDirection
  contracts: number
  multiplier: number
  /** Signed by cash direction (short +, long −). */
  openingNetTotal: MoneyString
  /** openingNetTotal ÷ contracts (2 decimals, same sign); optional for older responses. */
  averageNetPerContract?: MoneyString
  frozenCash: MoneyString
  lots: StockSplitOptionLot[]
  newSymbol: string | null
  newSymbolDefault: string | null
  /** Preview only: the problem of `newSymbol` (shown verbatim); null when fine. */
  newSymbolProblem: string | null
  newContractLabel: string | null
  deliverableSymbol: string
  deliverableSharesPerContract: number
  deliverableCashPerContract: MoneyString | null
  /** Short calls: deliverable shares × contracts; else null. */
  coveredShares: number | null
  adjustedContractId: number | null
  removeTradeId: number | null
}

/** FEAT-062: `optionAdjustments[]` of a split preview / save request. */
export interface StockSplitOptionAdjustment {
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  newSymbol: string
}

/** FEAT-062: `PUT /api/adjusted-contracts/deliverable-cash` request (null = clear, 未定). */
export interface DeliverableCashRequest {
  symbol: string
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  deliverableCashPerContract: MoneyString | null
}

/** FEAT-062: adjusted contract object (`PUT /api/adjusted-contracts/deliverable-cash` → 200). */
export interface AdjustedContract extends RowAccountFields {
  id: number
  symbol: string
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  contractLabel: string
  multiplier: number
  originalContractLabel: string
  splitTradeId: number
  splitRatioLabel: string
  splitEffectiveDate: LocalDateString
  deliverableSymbol: string
  deliverableSharesPerContract: number
  deliverableCashPerContract: MoneyString | null
  deliverableCashPending: boolean
  adjustmentLabel: string
  hasAuditLog: boolean
}

/** Contract: `POST /api/stock-splits/preview` → 200. */
export interface StockSplitPreview extends StockSplitDetail {
  symbol: string
}

/** Contract: `POST /api/stock-splits` and `/preview` request body (`note` ignored by preview). */
export interface StockSplitRequest {
  symbol: string
  effectiveDate: LocalDateString
  ratioOld: number
  ratioNew: number
  note: string | null
  /** FEAT-062: one per affected option position (required for each when saving). */
  optionAdjustments?: StockSplitOptionAdjustment[]
}

/** Contract: `PUT /api/stock-splits/{id}` (note only; null clears it). */
export interface UpdateStockSplitRequest {
  note: string | null
}

/** Contract: `POST` / `PUT /api/stock-splits/{id}/fraction-cash` request body. */
export interface FractionCashRequest {
  /** ≥ 0.00, ≤ 2 decimals. */
  amount: MoneyString
  receivedDate: LocalDateString
  note: string | null
}

/** Contract: `GET /api/stock-positions` → `positions[].pendingFractions[]`. */
export interface StockPendingFraction {
  splitTradeId: number
  effectiveDate: LocalDateString
  ratioOld: number
  ratioNew: number
  ratioLabel: string
  fractionalShares: string
  cost: MoneyString
  sourceLot: StockSplitLotRef
}

/** Contract: `GET /api/stock-positions` → `positions[].lots[].splitAdjustments[]`. */
export interface StockLotSplitAdjustment {
  splitTradeId: number
  effectiveDate: LocalDateString
  ratioOld: number
  ratioNew: number
  ratioLabel: string
  sharesBefore: number
  sharesAfter: number
  costBefore: MoneyString
  costAfter: MoneyString
}

/**
 * Contract: `POST /api/stock-trades` request body. BUY / SELL send `tradedAtLocal`,
 * TRANSFER_IN sends `tradeDate`.
 */
export interface CreateStockTradeRequest {
  type: StockTradeType
  /** Sent as typed; the backend trims and upper-cases it. */
  symbol: string
  /** Integer 1–10,000,000. FEAT-054: left out when SELL sends `selectedLots` (= their sum). */
  shares?: number
  /** > 0, ≤ 2 decimals. */
  amount: MoneyString
  tradedAtLocal?: LocalDateTimeString
  tradeDate?: LocalDateString
  /** FEAT-054: SELL only; left out = FIFO. */
  selectedLots?: SelectedStockLot[]
  note: string | null
}

/**
 * Contract: `PUT /api/stock-trades/{id}` request body. Symbol and type are not editable and are
 * not sent. Time field by the record's type; null note clears it.
 */
export interface UpdateStockTradeRequest {
  /** FEAT-054: left out for a SELL in SPECIFIED mode (= sum of `selectedLots`). */
  shares?: number
  amount: MoneyString
  tradedAtLocal?: LocalDateTimeString
  tradeDate?: LocalDateString
  /** FEAT-054 (Q301): SELL only; the edit dialog always sends it for a sale. */
  lotMode?: StockLotMode
  /** FEAT-054: SPECIFIED only (FIFO must not send it). */
  selectedLots?: SelectedStockLot[]
  note: string | null
}

/** Contract: `GET /api/stock-trades` query parameters (all filters optional). */
export interface StockTradeListParams {
  symbol?: string
  /** Multi-valued, sent as repeated `type=`. */
  type?: StockRecordType[]
  /** New York date, inclusive. */
  startDate?: LocalDateString
  /** New York date, inclusive. */
  endDate?: LocalDateString
  page: number
  size: number
}

/** Contract: `GET /api/stock-trades` → 200. */
export interface StockTradePage {
  items: StockTrade[]
  page: number
  size: number
  totalItems: number
  totalPages: number
}

/**
 * Contract: `GET /api/stock-positions` → `positions[].lots[]` (FIFO order).
 * FEAT-048 (Q237): the same five unrealized fields as the row (status and label = the row's).
 */
export interface StockPositionLot extends UnrealizedFields {
  tradeId: number
  type: StockRecordType | (string & {})
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  tradeDate: LocalDateString | null
  originalShares: number
  remainingShares: number
  originalCost: MoneyString
  remainingCost: MoneyString
  /** FEAT-059: remainingCost ÷ remainingShares, HALF_UP 4 decimals, display only (Q88). */
  costPerShare: PriceString
  note: string | null
  /** FEAT-028: the splits this lot went through, effective date ascending (optional). */
  splitAdjustments?: StockLotSplitAdjustment[]
}

/** Contract: `GET /api/stock-positions` → `positions[]`. */
export interface StockPosition extends UnrealizedFields, RowAccountFields {
  symbol: string
  shares: number
  /** FEAT-039: shares currently covering CHECKED short calls (optional: older fixtures). */
  coveredShares?: number
  /** FEAT-039: shares − coveredShares (≥ 0). */
  availableShares?: number
  totalCost: MoneyString
  /**
   * totalCost ÷ shares, HALF_UP to 4 decimals (display only); FEAT-028: null when shares is 0
   * (a row with only pending fractional shares).
   */
  averageCost: PriceString | null
  lotCount: number
  lots: StockPositionLot[]
  /** FEAT-028: sum of pending fractional shares, 4 decimals; null when none (optional). */
  pendingFractionalShares?: string | null
  /** FEAT-028: one per pending fraction, effective date ascending; [] when none (optional). */
  pendingFractions?: StockPendingFraction[]
  /** FEAT-016: 现价 of the symbol. Never null in the contract; optional for older fixtures. */
  quote?: UnderlyingQuote
}

/** Contract: `GET /api/stock-positions` → 200 (positions by symbol ascending). */
export interface StockPositionsResponse {
  positionCount: number
  positions: StockPosition[]
}

/** FEAT-011 error codes (HTTP 422; `message` is user-facing Chinese). */
export const SHARES_INSUFFICIENT = 'SHARES_INSUFFICIENT'
export const STOCK_TRADE_IDENTITY_NOT_EDITABLE = 'STOCK_TRADE_IDENTITY_NOT_EDITABLE'

/** FEAT-009: `WEEKEND` (Sat / Sun) or `HOLIDAY` (weekday full-day market closure). */
export type NonTradingDayType = 'WEEKEND' | 'HOLIDAY'

/** FEAT-009: where a HOLIDAY comes from; null for WEEKEND. */
export type NonTradingDaySource = 'FINNHUB' | 'RULES'

export interface NonTradingDay {
  date: LocalDateString
  type: NonTradingDayType | (string & {})
  /** Display only (Finnhub eventName / Jollyday name / 星期六 / 星期日); never branched on. */
  name: string
  source: NonTradingDaySource | (string & {}) | null
}

/** Contract: `GET /api/trading-calendar/non-trading-days?from=&to=` → 200. */
export interface NonTradingDaysResponse {
  from: LocalDateString
  to: LocalDateString
  /** Ascending by date, at most one per date; [] when none. */
  days: NonTradingDay[]
}

export type TradingCalendarFetchResult =
  | 'SUCCESS'
  | 'NO_KEY'
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'INVALID_RESPONSE'

/** Contract: `GET /api/trading-calendar/status` → 200. */
export interface TradingCalendarStatus {
  /** The page shows the warning only when true. */
  stale: boolean
  /** Complete user-facing text when stale (shown verbatim); null otherwise. */
  warning: string | null
  lastAttemptAt: InstantString | null
  lastAttemptResult: TradingCalendarFetchResult | (string & {}) | null
  lastFailureDetail: string | null
  lastSuccessAt: InstantString | null
  lastSuccessAtLocal: LocalDateTimeString | null
  coveredYears: number[]
}

/** FEAT-009 error code (HTTP 422 on BTO / STO; `message` is user-facing Chinese, shown verbatim). */
export const EXPIRATION_NOT_TRADING_DAY = 'EXPIRATION_NOT_TRADING_DAY'

// ---------------------------------------------------------------------------
// FEAT-042 临时休市提醒
// ---------------------------------------------------------------------------

/** Contract: `GET /api/adhoc-closure-alerts` → `alerts[]` (one per active ad-hoc closure date). */
export interface AdhocClosureAlert {
  /** Ad-hoc closure date "YYYY-MM-DD". */
  date: LocalDateString
  /** Finnhub `eventName`, as-is. */
  eventName: string
  /** Affected positions of the current account (≥ 1). */
  affectedPositionCount: number
  /** Complete line to show verbatim (without the trailing 去调整 link). */
  message: string
  /**
   * FEAT-035 (Q221): affected positions per account (count ≥ 1, ascending id). `ALL` → every
   * affected account; single account → just that one. Optional for older fixtures.
   */
  byAccount?: AdhocClosureAccountCount[]
}

/** FEAT-035: `GET /api/adhoc-closure-alerts` → `alerts[].byAccount[]`. */
export interface AdhocClosureAccountCount {
  accountId: number
  accountName: string
  affectedPositionCount: number
}

/** Contract: `GET /api/adhoc-closure-alerts` → 200 (current account; `[]` when none, Q129). */
export interface AdhocClosureAlertsResponse {
  /** Ascending by date; only dates with affected positions. */
  alerts: AdhocClosureAlert[]
}

// ---------------------------------------------------------------------------
// FEAT-043 调整到期日
// ---------------------------------------------------------------------------

/** Contract: `POST /api/option-trades/expiration-adjustments` request body (current account). */
export interface CreateExpirationAdjustmentRequest {
  /** Current contract, passed as-is from the position row. */
  symbol: string
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
  newExpirationDate: LocalDateString
  /** ≤ 500 characters; null / blank = no note. */
  note: string | null
}

/** Contract: `POST /api/option-trades/expiration-adjustments` → 200. */
export interface ExpirationAdjustmentResponse {
  auditId: number
  symbol: string
  strike: string
  optionType: OptionType
  oldExpirationDate: LocalDateString
  newExpirationDate: LocalDateString
  /** New contract label. */
  contractLabel: string
  /** Changed record ids, ascending. */
  tradeIds: number[]
  /** The new contract's position; null when it is fully closed. */
  position: OptionPosition | null
}

/** Contract: audit `items[].expirationAdjustment` on `ADJUST_EXPIRATION` records. */
export interface AuditExpirationAdjustment {
  symbol: string
  strike: string
  optionType: OptionType
  oldExpirationDate: LocalDateString
  newExpirationDate: LocalDateString
  adhocClosureEventName: string
  tradeIds: number[]
  note: string | null
}

// ---------------------------------------------------------------------------
// FEAT-016 自动行情（只读）
// ---------------------------------------------------------------------------

/** FEAT-016 / FEAT-052: where an automatic underlying price came from. */
export type UnderlyingQuoteSource = 'YAHOO' | 'CBOE' | 'FINNHUB'

/** FEAT-052 (Q261): option data source — of a stored contract quote / Greeks, or the configured one. */
export type QuoteSource = 'YAHOO' | 'CBOE'

/**
 * Contract: 标的行情对象 — `positions[].underlyingQuote` (option positions), `positions[].quote`
 * (stock positions) and the `PUT /api/market-data/overrides/underlyings/{symbol}` response.
 * Prices are display-ready strings (≥ 2 decimals); the frontend never computes or rounds them.
 */
export interface UnderlyingQuote {
  symbol: string
  /** Display price: the manual override when set, else `automaticPrice`; null → 无报价. */
  price: PriceString | null
  automaticPrice: PriceString | null
  source: UnderlyingQuoteSource | (string & {}) | null
  quoteTime: InstantString | null
  quoteTimeLocal: LocalDateTimeString | null
  manual: boolean
  manualEnteredAt: InstantString | null
  manualEnteredAtLocal: LocalDateTimeString | null
  /** Latest fetch of this symbol got no price (Yahoo / CBOE and Finnhub both failed). */
  fetchFailed: boolean
  lastSuccessAt: InstantString | null
  lastSuccessAtLocal: LocalDateTimeString | null
  /** Row label when `fetchFailed` (shown verbatim); null otherwise. */
  staleLabel: string | null
}

/** FEAT-016 (Q143). */
export type ContractQuoteStatus = 'QUOTED' | 'MISSING_FROM_SOURCE' | 'NEVER_QUOTED'

/**
 * FEAT-016 (Q139) / FEAT-052 (Q271): basis of `automaticMark` — `MID` (bid / ask midpoint),
 * `THEO` (CBOE theo), `LAST` (Yahoo last price; the contract never had a valid bid / ask).
 */
export type MarkBasis = 'MID' | 'THEO' | 'LAST'

/**
 * Contract: `positions[].optionQuote` of `GET /api/option-positions` and the
 * `PUT /api/market-data/overrides/options` response.
 */
export interface OptionQuote {
  bid: PriceString | null
  ask: PriceString | null
  /** Display mark: manual override when set, else `automaticMark`; null → 无报价. */
  mark: PriceString | null
  automaticMark: PriceString | null
  markBasis: MarkBasis | (string & {}) | null
  /** Source of the stored contract quote (`YAHOO` / `CBOE`); null when never quoted. */
  source: QuoteSource | (string & {}) | null
  quoteTime: InstantString | null
  quoteTimeLocal: LocalDateTimeString | null
  contractStatus: ContractQuoteStatus | (string & {})
  /** `数据源已无该合约（最后报价：…）` when MISSING_FROM_SOURCE (shown verbatim); null otherwise. */
  contractStatusLabel: string | null
  manual: boolean
  manualEnteredAt: InstantString | null
  manualEnteredAtLocal: LocalDateTimeString | null
  /** Latest fetch of the underlying's option chain failed. */
  fetchFailed: boolean
  lastSuccessAt: InstantString | null
  lastSuccessAtLocal: LocalDateTimeString | null
  /** Row label when `fetchFailed` (shown verbatim); null otherwise. */
  staleLabel: string | null
}

/** Contract: `GET /api/market-data/status` → 200 (one for the whole system). */
export interface MarketDataStatus {
  /** The top warning is shown only when true. */
  stale: boolean
  /** Complete warning text when stale (shown verbatim); null otherwise. */
  warning: string | null
  lastSuccessAt: InstantString | null
  lastSuccessAtLocal: LocalDateTimeString | null
  lastAttemptAt: InstantString | null
  lastAttemptAtLocal: LocalDateTimeString | null
  lastRefreshAt: InstantString | null
  lastRefreshAtLocal: LocalDateTimeString | null
  /** `lastRefreshAt + 60 s`; null when never refreshed. */
  refreshAvailableAt: InstantString | null
  /** The 立即刷新 button is disabled when false. */
  refreshAllowed: boolean
  trackedSymbolCount: number
  /** FEAT-052: configured option data source; picks the Greeks note text (Yahoo / CBOE). */
  optionSource: QuoteSource | (string & {})
  /**
   * FEAT-052: risk-free rate of computed Greeks, percent number without "%", ≥ 2 decimals
   * ("4.00", "0.00", "4.125"); shown verbatim in the Greeks note. The current configuration.
   */
  riskFreeRatePercent: string
}

export type MarketDataSymbolResult = 'SUCCESS' | 'FALLBACK' | 'FAILED'

/** Contract: `POST /api/market-data/refresh` → `results[]` (hint / troubleshooting only). */
export interface MarketDataRefreshResult {
  symbol: string
  result: MarketDataSymbolResult | (string & {})
  /** FEAT-052: data source used in this run (`YAHOO` / `CBOE`). */
  optionSource: QuoteSource | (string & {})
  /**
   * FEAT-052: `SUCCESS` / `NETWORK_ERROR` / `HTTP_ERROR` / `INVALID_RESPONSE` / `HANDSHAKE_FAILED`;
   * null under the CBOE data source.
   */
  yahooResult: string | null
  /** CBOE result; null under the Yahoo data source (FEAT-052). */
  cboeResult: string | null
  finnhubResult: string | null
  underlyingPriceSource: UnderlyingQuoteSource | (string & {}) | null
  failureDetail: string | null
}

/** Contract: `POST /api/market-data/refresh` → 200. */
export interface MarketDataRefreshResponse {
  /** false: within the 60 s cooldown, nothing was fetched. */
  performed: boolean
  reason: 'COOLDOWN' | (string & {}) | null
  results: MarketDataRefreshResult[]
  status: MarketDataStatus
}

/** Contract: `PUT /api/market-data/overrides/underlyings/{symbol}` request body. */
export interface UnderlyingOverrideRequest {
  price: PriceString
}

/** Identifies a contract for `/api/market-data/overrides/options`. */
export interface OptionContractKey {
  symbol: string
  expirationDate: LocalDateString
  strike: string
  optionType: OptionType
}

/** Contract: `PUT /api/market-data/overrides/options` request body. */
export interface OptionOverrideRequest extends OptionContractKey {
  mark: PriceString
}

/** FEAT-016 (422): no account holds the symbol / contract; `message` is Chinese, shown verbatim. */
export const QUOTE_TARGET_NOT_HELD = 'QUOTE_TARGET_NOT_HELD'

// ---------------------------------------------------------------------------
// FEAT-017 未实现盈亏与市值（只读，后端实时计算）

/** FEAT-017 per-row status (`EXPIRED_PENDING` is option-only). */
export type UnrealizedStatus = 'OK' | 'NO_QUOTE' | 'EXPIRED_PENDING'

/**
 * FEAT-017 fields on `positions[]` of `GET /api/option-positions` and `GET /api/stock-positions`.
 * Optional here for older fixtures / responses (missing → shown as "—").
 */
export interface UnrealizedFields {
  /** Scale-2 money; options signed (long +, short −), stocks non-negative. null unless OK. */
  marketValue?: MoneyString | null
  /** Scale-2 money, signed. null unless OK. */
  unrealizedPnl?: MoneyString | null
  /** Percent already ×100, signed without "+" / "%" ("-5.31", "22.80"); null when not OK or denominator 0.00. */
  unrealizedPnlPercent?: string | null
  unrealizedStatus?: UnrealizedStatus
  /** `无报价` / `已到期，待处理` — shown verbatim; null when OK. */
  unrealizedLabel?: string | null
}

/** One group (`option` / `stock` / `total`) of `GET /api/positions/unrealized-summary`. */
export interface UnrealizedSummaryGroup {
  /** Sum of OK rows' market values, scale 2 ("0.00" when none); options signed. */
  marketValue: MoneyString
  /** Sum of OK rows' unrealized P&L, scale 2. */
  unrealizedPnl: MoneyString
  includedCount: number
  noQuoteCount: number
  expiredPendingCount: number
}

/** Contract: `GET /api/positions/unrealized-summary` → 200 (current account, never filtered). */
export interface UnrealizedSummaryResponse {
  asOfDate: LocalDateString
  option: UnrealizedSummaryGroup
  stock: UnrealizedSummaryGroup
  total: UnrealizedSummaryGroup
  /** Whole sentence from the backend (e.g. `1 个持仓无报价，未计入`); null when none excluded. */
  excludedLabel: string | null
}

/** FEAT-019: how a group's Delta dollar exposure came out (first match wins). */
export type GreeksExposureStatus = 'OK' | 'NO_UNDERLYING_PRICE' | 'NO_DELTA'

/** One symbol of `GET /api/positions/greeks-summary` (scale-2 strings, no "+" on positives). */
export interface GreeksSummaryGroup {
  symbol: string
  /** Sum of the included option rows' position values; null when no row contributes. */
  optionDelta: MoneyString | null
  /** Shares × 1; "0.00" without stock, never null. */
  stockDelta: MoneyString
  /** optionDelta + stockDelta; null when no option delta and no stock. */
  netDelta: MoneyString | null
  gamma: MoneyString | null
  theta: MoneyString | null
  vega: MoneyString | null
  /** Displayed underlying price (FEAT-016 price format); null = no price. */
  underlyingPrice: string | null
  underlyingPriceManual: boolean
  /** `无标的价` when `underlyingPrice` is null. */
  underlyingPriceLabel: string | null
  /** null unless `exposureStatus = OK`. */
  dollarExposure: MoneyString | null
  exposureStatus: GreeksExposureStatus
  /** `无标的价` for NO_UNDERLYING_PRICE; null otherwise. */
  exposureLabel: string | null
  /** `按手动标的价` when OK with a manual price. */
  manualPriceNote: string | null
  optionRowCount: number
  includedCount: number
  noQuoteCount: number
  expiredPendingCount: number
  /** FEAT-062: adjusted contracts (no Greeks, not counted; `excludedLabel` says so). */
  adjustedCount?: number
  deltaMissingCount: number
  gammaMissingCount: number
  thetaMissingCount: number
  vegaMissingCount: number
  /** Whole sentence (e.g. `1 个持仓无报价，未计入`); null when none excluded. */
  excludedLabel: string | null
  /** Whole sentence (e.g. `Gamma、Vega：1 个持仓缺值，未计入`); null when none missing. */
  missingLabel: string | null
}

/** Whole-account totals of `GET /api/positions/greeks-summary` (never null; "0.00" when empty). */
export interface GreeksSummaryPortfolio {
  dollarExposure: MoneyString
  theta: MoneyString
  vega: MoneyString
  noQuoteCount: number
  expiredPendingCount: number
  /** FEAT-062: adjusted contracts (no Greeks, not counted; `excludedLabel` says so). */
  adjustedCount?: number
  noUnderlyingPriceCount: number
  deltaMissingCount: number
  thetaMissingCount: number
  vegaMissingCount: number
  excludedLabel: string | null
  /** `N 个标的无标的价，美元敞口未计入`; null when 0. */
  noUnderlyingPriceLabel: string | null
  missingLabel: string | null
}

/** Contract: `GET /api/positions/greeks-summary` → 200 (current account, never filtered). */
export interface GreeksSummaryResponse {
  asOfDate: LocalDateString
  /** One per symbol with option or stock positions, sorted by symbol; [] when none. */
  groups: GreeksSummaryGroup[]
  portfolio: GreeksSummaryPortfolio
}

/**
 * FEAT-023: one symbol's realized P&L for all time — the same row as `GET /api/pnl-summary`
 * (no dates) `bySymbol[]` without `symbol`. Never null; no records → 0 / "0.00".
 */
export type UnderlyingRealized = Omit<PnlSymbolRow, 'symbol'>

/**
 * One card of `GET /api/positions/underlying-summary` (scale-2 strings, no "+" on positives).
 * FEAT-047: `accountId` / `accountName` = the group's account (present for a single account too);
 * in 全部账户 mode there is one group per account + symbol.
 */
export interface UnderlyingSummaryGroup extends RowAccountFields {
  symbol: string
  realized: UnderlyingRealized
  /** Sum of this symbol's OK rows' market values, signed; null when no row is included. */
  marketValue: MoneyString | null
  /** Sum of this symbol's OK rows' unrealized P&L; null when no row is included. */
  unrealizedPnl: MoneyString | null
  /** FEAT-070: all-time dividends of the group's account; null = none (optional for older responses). */
  dividends?: MoneyString | null
  /** realized + (unrealized ?? 0) + (dividends ?? 0); never null. */
  totalPnl: MoneyString
  /** Sum of the option rows' `openingNetTotal` (short +, long −); null without option positions. */
  netPremium: MoneyString | null
  optionPositionCount: number
  hasStockPosition: boolean
  includedCount: number
  noQuoteCount: number
  expiredPendingCount: number
  /** Whole sentence from the backend (e.g. `1 个持仓无报价，未计入`); null when none excluded. */
  excludedLabel: string | null
}

/** Contract: `GET /api/positions/underlying-summary` → 200 (ascending by symbol, then accountId). */
export interface UnderlyingSummaryResponse {
  asOfDate: LocalDateString
  groups: UnderlyingSummaryGroup[]
}

// ---------------------------------------------------------------------------
// FEAT-031 统计图表（第一批）
// ---------------------------------------------------------------------------

/** 图 B month (Q280). `paid` is positive (money paid out). */
export interface StatisticsPremiumMonth {
  month: string
  tradeCount: number
  received: MoneyString
  paid: MoneyString
  net: MoneyString
}

export interface StatisticsMonthlyPremium {
  tradeCount: number
  received: MoneyString
  paid: MoneyString
  net: MoneyString
  months: StatisticsPremiumMonth[]
}

export type StatisticsExcludedReason = 'ASSIGNMENT' | 'EXERCISE'

export interface StatisticsHistogramBin {
  /** Integer strings, `[lower, upper)`. */
  lower: string
  upper: string
  count: number
}

/** 图 D (Q275–Q278); `null` values are shown as `—`. */
export interface StatisticsWinLoss {
  includedCount: number
  excludedCount: number
  excluded: { reason: StatisticsExcludedReason; count: number }[]
  winCount: number
  lossCount: number
  breakevenCount: number
  /** Scale 1, e.g. "75.0". */
  winRatePercent: string | null
  averageWin: MoneyString | null
  averageLoss: MoneyString | null
  /** Scale 2, e.g. "1.13". */
  winLossRatio: string | null
  largestWin: MoneyString | null
  largestLoss: MoneyString | null
  histogram: {
    binWidth: string | null
    bins: StatisticsHistogramBin[]
  }
}

export type StatisticsEndingType = 'CLOSE' | 'EXPIRE' | 'ASSIGN' | 'EXERCISE'

export interface StatisticsEnding {
  type: StatisticsEndingType
  contracts: number
  count: number
  /** Scale 1; null when `totalContracts` = 0. */
  percent: string | null
}

/** 图 E (Q281): always 4 items in fixed order. */
export interface StatisticsEndings {
  totalContracts: number
  totalCount: number
  byType: StatisticsEnding[]
}

/**
 * Contract: `GET /api/statistics?range=&startDate=&endDate=` → 200. Only what 交易分析 uses: the
 * realized P&L by month and symbol (`monthlyRealized`, `bySymbol`) comes from `PnlSummary`.
 */
export interface StatisticsResponse {
  /** FEAT-069; absent from an older backend. */
  period?: ReportPeriod
  monthlyPremium: StatisticsMonthlyPremium
  winLoss: StatisticsWinLoss
  endings: StatisticsEndings
}

export interface StatisticsWeekGroup {
  positionCount: number
  contracts: number
  frozen: MoneyString
}

export interface StatisticsExpirationWeek extends StatisticsWeekGroup {
  /** Monday. */
  weekStart: LocalDateString
  /** Sunday. */
  weekEnd: LocalDateString
}

/** Contract: `GET /api/statistics/expiration-weeks` → 200 (chart F, Q282 / Q283). */
export interface StatisticsExpirationWeeksResponse {
  asOfDate: LocalDateString
  positionCount: number
  contracts: number
  frozenTotal: MoneyString
  /** Shown first; null when none. */
  expiredUnprocessed: StatisticsWeekGroup | null
  /** Weeks with positions, ascending by `weekStart`. */
  weeks: StatisticsExpirationWeek[]
}

// ---------------------------------------------------------------------------
// FEAT-054 股票按批次选择
// ---------------------------------------------------------------------------

/** How a stock outflow (sell / call assignment / put exercise) chose its lots (页面 FIFO / 指定). */
export type StockLotMode = 'FIFO' | 'SPECIFIED'

/** Request `selectedLots[]` item: a lot (its stock record id) and the shares taken from it. */
export interface SelectedStockLot {
  tradeId: number
  /** Integer 1–10,000,000. */
  shares: number
}

/** Contract: `GET /api/stock-trades/lot-choices` / `/{id}/lot-choices` → `lots[]` (FIFO order). */
export interface StockLotChoice {
  tradeId: number
  type: StockRecordType | (string & {})
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  /** Only TRANSFER_IN lots (page shows the date only). */
  tradeDate: LocalDateString | null
  remainingShares: number
  /** Scale 2. */
  remainingCost: MoneyString
  /** remainingCost ÷ remainingShares, HALF_UP 4 decimals, display only (Q88). */
  costPerShare: PriceString
  /** The earliest lot (页面"FIFO 默认"). */
  fifoDefault: boolean
  /** Only `/{id}/lot-choices`: shares the edited sale currently takes from this lot; else null. */
  selectedShares: number | null
}

/** Contract: `GET /api/stock-trades/lot-choices` and `/{id}/lot-choices` → 200. */
export interface StockLotChoicesResponse {
  symbol: string
  /** Only `/{id}/lot-choices`. */
  sellTradeId: number | null
  /** Only `/{id}/lot-choices`: the sale's saved mode. */
  lotMode: StockLotMode | null
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  lots: StockLotChoice[]
}

/** FEAT-054 error code (HTTP 422; `message` is user-facing Chinese, shown verbatim). */
export const STOCK_LOTS_INVALID = 'STOCK_LOTS_INVALID'

// ---------------------------------------------------------------------------
// FEAT-064 账户总值历史曲线
// ---------------------------------------------------------------------------

export type AccountValueStatus = 'OK' | 'ESTIMATED' | 'GAP'

export type AccountValueReasonCode =
  | 'ESTIMATED_PRICE'
  | 'NO_CLOSE_RECORD'
  | 'NO_PRICE'
  | 'EXPIRED_UNPROCESSED'

export interface AccountValueHolding {
  type: 'OPTION' | 'STOCK'
  symbol: string
  /** Null for stocks, like `strike` and `optionType`. */
  expirationDate: LocalDateString | null
  strike: PriceString | null
  optionType: 'CALL' | 'PUT' | null
  /** e.g. `ZEXA 2027-01-15 55C`, shown verbatim. */
  label: string
}

/** Why a day is estimated or has no total. */
export interface AccountValueReason {
  code: AccountValueReasonCode
  accountId: number
  accountName: string
  /** Null for `NO_CLOSE_RECORD`. */
  holding: AccountValueHolding | null
  /** Only `ESTIMATED_PRICE`: date of the earlier close price used. */
  priceDate: LocalDateString | null
  /** Chinese text without the account name, shown verbatim. */
  message: string
}

/** One trading day. On a `GAP` only `cash` and `netInvested` have values. */
export interface AccountValuePoint {
  date: LocalDateString
  status: AccountValueStatus
  totalValue: MoneyString | null
  cash: MoneyString
  stockMarketValue: MoneyString | null
  optionMarketValue: MoneyString | null
  netInvested: MoneyString
  cumulativePnl: MoneyString | null
  /** Empty for `OK`. */
  reasons: AccountValueReason[]
}

export interface AccountValueLatest {
  date: LocalDateString
  status: AccountValueStatus
  totalValue: MoneyString
  netInvested: MoneyString
  cumulativePnl: MoneyString
}

/** Figures of the selected range; a "valued" day is `OK` or `ESTIMATED`. */
export interface AccountValueSummary {
  valuedCount: number
  estimatedCount: number
  gapCount: number
  /** Last valued day of the range. */
  latest: AccountValueLatest | null
  /** Null with fewer than 2 valued days, like its two dates. */
  rangePnl: MoneyString | null
  rangePnlFromDate: LocalDateString | null
  rangePnlToDate: LocalDateString | null
  /** FEAT-066; null together with `rangePnl`. */
  breakdown: RangePnlBreakdown | null
}

export interface RangePnlChange {
  totalValue: MoneyString
  netInvested: MoneyString
  cumulativePnl: MoneyString
}

/** 股票, 期权 or 合计: `unrealizedPnlChange` is from `unrealizedPnlFrom` to `unrealizedPnlTo`. */
export interface RangePnlSource {
  realizedPnl: MoneyString
  unrealizedPnlChange: MoneyString
  unrealizedPnlFrom: MoneyString
  unrealizedPnlTo: MoneyString
  pnl: MoneyString
}

/** FEAT-066 (docs/api/FEAT-066.md): how `rangePnl` is made up. All sums are the backend's. */
export interface RangePnlBreakdown {
  /** First and last valued day of the range; never a `GAP`. */
  from: AccountValueLatest
  to: AccountValueLatest
  change: RangePnlChange
  stock: RangePnlSource
  option: RangePnlSource
  /** `pnl` = `rangePnl`, so it also covers the two amounts below; the other fields do not. */
  total: RangePnlSource
  /** Null when zero: the row is not shown. */
  pendingFraction: MoneyString | null
  /**
   * FEAT-067: account fees in the range, already negative; null = none (optional for older
   * responses). Included in `total.pnl`.
   */
  accountFees?: MoneyString | null
  /** FEAT-068: like `accountFees`, but positive. */
  dividends?: MoneyString | null
  interest?: MoneyString | null
  unclassified: MoneyString | null
}

/** Contract: `GET /api/account-value-history` → 200. */
export interface AccountValueHistoryResponse {
  /** FEAT-069; absent from an older backend. */
  period?: ReportPeriod
  /** Over the whole history, whatever the range; null = no day ever had a total. */
  firstValuedDate: LocalDateString | null
  lastValuedDate: LocalDateString | null
  summary: AccountValueSummary
  /** Ascending by date, trading days only. */
  points: AccountValuePoint[]
}

// --- FEAT-024 展期链 (docs/api/FEAT-024.md) ---

export type RollChainStatus = 'IN_PROGRESS' | 'ENDED'
export type RollChainStatusFilter = 'ALL' | RollChainStatus
export type RollLinkSource = 'AUTO' | 'MANUAL'
export type RollRowType =
  | 'OPEN'
  | 'CLOSE'
  | 'SPLIT_ADJUSTMENT'
  | 'EXPIRED'
  | 'ASSIGNED'
  | 'EXERCISED'

/** The other end of a link: an open on a close row, a close on an open row. */
export interface RollLink {
  tradeId: number
  action: TradeAction
  contractLabel: string
  contracts: number
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  source: RollLinkSource
}

/** One detail row; `tradeId` is unique within the chain. */
export interface RollChainRow {
  tradeId: number
  type: RollRowType
  typeLabel: string
  action: TradeAction
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  symbol: string
  expirationDate: LocalDateString
  strike: PriceString
  optionType: OptionType
  contractLabel: string
  /** Only on `SPLIT_ADJUSTMENT`, like `splitRatio`. */
  adjustedContractLabel: string | null
  splitRatio: string | null
  contracts: number
  cashChange: MoneyString
  /** Null on `OPEN` rows. */
  realizedPnl: MoneyString | null
  /** Same number and net amount on every row of a roll; null on rows without a link. */
  rollNumber: number | null
  rollNetAmount: MoneyString | null
  links: RollLink[]
}

/** A contract still open in the chain (only this chain's lots). */
export interface RollOpenContract {
  symbol: string
  expirationDate: LocalDateString
  strike: PriceString
  optionType: OptionType
  contractLabel: string
  adjustmentLabel: string | null
  direction: PositionDirection
  contracts: number
  unrealizedPnl: MoneyString | null
  unrealizedStatus: UnrealizedStatus
  unrealizedLabel: string | null
}

export interface RollChain {
  /** `R` + smallest opening trade id; unique across accounts, for keys only. */
  chainId: string
  accountId: number
  accountName: string
  symbol: string
  optionType: OptionType
  direction: PositionDirection
  status: RollChainStatus
  endReason: 'CLOSED' | 'EXPIRED' | 'ASSIGNED' | 'EXERCISED' | null
  statusLabel: string
  rollCount: number
  cumulativeNet: MoneyString
  realizedPnl: MoneyString
  /** Only while `IN_PROGRESS` and when it can be computed. */
  currentPnl: MoneyString | null
  currentPnlStatus: UnrealizedStatus | null
  currentPnlLabel: string | null
  /** Only when `ENDED`. */
  finalPnl: MoneyString | null
  openContracts: RollOpenContract[]
  startedAt: InstantString
  startDate: LocalDateString
  endedAt: InstantString | null
  endDate: LocalDateString | null
  rows: RollChainRow[]
}

/** Contract: `GET /api/option-rolls/chains` → 200. */
export interface RollChainsResponse {
  asOfDate: LocalDateString
  chains: RollChain[]
}

export interface RollTradeSummary {
  tradeId: number
  action: TradeAction
  tradedAt: InstantString
  tradedAtLocal: LocalDateTimeString
  symbol: string
  expirationDate: LocalDateString
  strike: PriceString
  optionType: OptionType
  contractLabel: string
  contracts: number
  cashChange: MoneyString
}

export interface RollSuggestion {
  close: RollTradeSummary
  candidates: RollTradeSummary[]
}

/** Contract: `GET /api/option-rolls/suggestions` → 200. */
export interface RollSuggestionsResponse {
  count: number
  items: RollSuggestion[]
}

export interface RollCloseChoice extends RollTradeSummary {
  links: RollLink[]
}

/** Contract: `GET /api/option-rolls/closes` → 200. */
export interface RollClosesResponse {
  closes: RollCloseChoice[]
}

export interface RollOpenChoice extends RollTradeSummary {
  /** Existing link with this close; null = none. */
  link: RollLinkSource | null
  /** The pair was cancelled before; it can still be linked again. */
  dismissed: boolean
}

/** Contract: `GET /api/option-rolls/closes/{closeTradeId}/opens` → 200. */
export interface RollOpensResponse {
  closeTradeId: number
  opens: RollOpenChoice[]
}

/** Body of `POST /api/option-rolls/links` and `POST /api/option-rolls/dismissals`. */
export interface RollPairsRequest {
  closeTradeId: number
  openTradeIds: number[]
}

/** Contract: `POST /api/option-rolls/links` → 200, every link of the close after saving. */
export interface RollLinksResponse {
  closeTradeId: number
  links: RollLink[]
}

// --- FEAT-065 到期 / 指派提醒 (docs/api/FEAT-065.md) ---

export type ExpirationAlertGroup = 'ATTENTION' | 'UPCOMING'
export type ExpirationAlertPhase =
  | 'UPCOMING'
  | 'TODAY'
  | 'TODAY_PENDING'
  | 'TODAY_EXPIRABLE'
  | 'EXPIRED'

/** `code` for styling / tests, `label` shown as is. */
export interface ExpirationAlertLabel {
  code: string
  label: string
}

export interface ExpirationAlertQuote {
  symbol: string
  price: PriceString
  source: string
  quoteTime: InstantString
  quoteTimeLocal: LocalDateTimeString
  stale: boolean
  label: string
}

export interface ExpirationAlertSettlement {
  type: 'ASSIGNMENT' | 'EXERCISE'
  stockSide: 'BUY' | 'DELIVER'
  cashToPay: MoneyString | null
  shares: number
  label: string
  note: string | null
}

/** One open contract of one account. */
export interface ExpirationAlertRow {
  accountId: number
  accountName: string
  symbol: string
  expirationDate: LocalDateString
  strike: PriceString
  optionType: OptionType
  contractLabel: string
  direction: PositionDirection
  contracts: number
  multiplier: number
  group: ExpirationAlertGroup
  far: boolean
  reasons: ExpirationAlertLabel[]
  dte: number
  daysPastExpiration: number
  remainingTradingDays: number | null
  phase: ExpirationAlertPhase
  statusLabel: string
  /** Positions page filter to open; null = no filter. */
  expiryFilter: 'expired' | 'today' | '7' | null
  moneyness: 'ITM' | 'ATM' | 'OTM' | null
  moneynessLabel: string | null
  difference: MoneyString | null
  differencePercent: MoneyString | null
  differenceBasis: 'PER_SHARE' | 'PER_CONTRACT' | null
  nearStrike: boolean
  quote: ExpirationAlertQuote | null
  settlement: ExpirationAlertSettlement | null
  coveredShares: number | null
  uncoveredContracts: number | null
  uncoveredShares: number | null
  availableShares: number | null
  uncoveredShortfallAt: InstantString | null
  uncoveredShortfallAtLocal: LocalDateTimeString | null
  uncoveredShortfallHeldShares: number | null
  adjusted: boolean
  adjustmentLabel: string | null
  deliverableSymbol: string
  deliverableSharesPerContract: number
  deliverableCashPerContract: MoneyString | null
  deliverableCashPending: boolean
  expiresOnAdhocClosure: boolean
  adhocClosureEventName: string | null
  earlyCloseTime: string | null
  tags: ExpirationAlertLabel[]
}

/** Contract: `GET /api/expiration-alerts` → 200. */
export interface ExpirationAlertsResponse {
  asOf: InstantString
  asOfLocal: LocalDateTimeString
  asOfDate: LocalDateString
  /** Also the header badge. */
  attentionCount: number
  upcomingCount: number
  totalCount: number
  attention: ExpirationAlertRow[]
  upcoming: ExpirationAlertRow[]
  unjudged: {
    total: number
    noQuoteCount: number
    quoteStaleCount: number
    cashPendingCount: number
    label: string | null
  }
}
