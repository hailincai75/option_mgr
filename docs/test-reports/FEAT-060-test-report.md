# FEAT-060 测试报告

- **测试日期:** 2026-12-08
- **结论:** Verified（验收 10 是人工验收，待用户）
- **后端集成测试:** 不涉及。本需求只改 `mcp/`，没有新增后端接口。全量 `gradlew.bat build` 已跑，见下。
- **E2E 测试:** `e2e/tests/feat-060-mcp-stock-split.spec.ts`，9 个测试。每个测试用真实的 MCP server（`mcp/dist/index.js`，stdio）和官方 SDK 客户端，连本 worker 的 e2e 后端，端口 18080+。
- **MCP 单元测试（dev 编写）:** `mcp/test/splits.test.ts`、`mcp/test/tools.test.ts`

## 运行结果
- **mcp：** `npm run typecheck && npm test` 通过，7 个文件、321 个测试。
- **后端：** `gradlew.bat build` 成功，172 个测试类、1,891 个测试，0 失败。
- **前端：** `npm run lint && npm run typecheck && npm test` 通过，Vitest 65 个文件、927 个测试。
- **E2E：** 73 个全部通过。
  - feat-060：9 个
  - feat-053：12 个
  - feat-055：19 个
  - feat-057：9 个
  - feat-058：24 个

## 验收标准结果
| # | 验收标准 | MCP 单元测试 | E2E 测试（真实后端） | 备注 |
|---|---------|---------|---------|------|
| 1 | 试算：124 → 15、零股 0.5000、成本 39.13，T1 90 → 11、T2 34 → 4，与网页试算一致，不产生记录 | Pass（preview 的转发和原样返回） | Pass（AC1） | MCP 返回与网页读的 `/api/stock-splits/preview` 完全相同；前后快照相同 |
| 2 | 记录合股：15 股、1132.87；T1、T2 带调整信息；待入账零股 0.5000 / 39.13；现金 4,848.00；与网页录入相同 | Pass | Pass（AC2；网页对照 S） | 网页对照：分别在网页和 MCP 上记 8 : 1 并入账零股，两边的全量快照完全相同 |
| 3 | 零股入账 46.00（12-10）→ 已实现 6.87、现金变化 46.00，零股消失，现金 4,894.00；再记一次被拒"该零股已经入账"，不产生记录 | Pass | Pass（AC3） | |
| 4 | 带期权的合股：试算列出 ZEXA 5C；带 ZEXA1 记录 → 移除已实现 0.00、结转 13.80；ZEXA1 5C 的 `averageNetPerContract` 13.80、每张交割 12 股、交割现金未定；ZEXA 12 股、覆盖 12；设交割现金 22.50 → 不再标未定 | Pass | Pass（AC4；网页对照 P） | 移除的已实现 0.00 按契约"已确认做法 2"，从 SPLIT_REMOVE 记录 #2 核对；`symbol: "zexa"` 也能查到 ZEXA1（"已确认做法 1"） |
| 5 | 后端拒绝原样返回（生效日 12-09、缺 `adjustedOptions`、新代码为 ZEXA、到账日 12-06），不产生记录 | Pass（422 / 400 原样返回） | Pass（AC5） | R1 按 FEAT-028 契约是字段 400（VALIDATION_ERROR），不是 422 |
| 6 | 防重复：同比例另一生效日 → `DUPLICATE_SUSPECTED`（带 id 4 和生效日 12-07），不写入；`allowDuplicate` → 15 → 1 股 + 零股 0.8750；1 : 2 不算重复 | Pass（含翻页查重） | Pass（AC6） | |
| 7 | 超时或 500：三个写工具都失败并给出规则 4 的提示，只发一次写入；查重超时或 500 → 不写入；后端没运行 → 4 个新工具都返回 Q286 提示 | Pass（"no clear result"；查重分支，含 4xx 时继续写入） | — | 按契约由单元测试覆盖（模拟 HTTP）；三条提示原文与 dev 告知的一致 |
| 8 | 参数被拒且不发请求：`amount` 为数字、`ratioOld` 为字符串、`ratio`、拆股带 `amount`、零股带 `allowDuplicate`、`cashPerContract` 为数字 | Pass（input schema 共 12 项） | — | 另外覆盖：`cashPerContract` 为 null、行权价为数字、`accountId` 为 ALL |
| 9 | 共 18 个工具，原有 14 个参数不变；4 个新工具的说明含适用的规则 5 各点，且短于 2048 字符；`list_stock_positions` 说明含规则 6 的一句 | Pass（tools/list） | Pass（AC9 简测；feat-053 / 055 / 057 / 058 的工具名单） | |
| 10 | 人工验收：重建 MCP、重启会话后的对话行为 | — | — | **待用户** |

## 额外边界测试
| 场景 | 结果 | 备注 |
|------|------|------|
| `list_option_positions` 的 symbol 过滤也匹配交割标的 | Pass | E2E 与单元测试 |
| 查重被后端以 4xx 拒绝时跳过查重，由写接口报错 | Pass | 单元测试 |
| 交割现金：合约不存在（ADJUSTED_CONTRACT_NOT_FOUND）时原样返回 | Pass | 单元测试 |

## 对已有测试的修改（QA 自己的测试）
- **工具名单：**
  - `feat-053-mcp`、`feat-055-mcp-stock`、`feat-057-mcp-period-pnl`：完整工具名单加上 4 个新工具。
  - `feat-058-mcp-option-events`：同样加上 4 个新工具，工具数 14 改为 18。
- **批次字段：** `feat-055-mcp-stock` 断言 MCP 批次的字段集合必须完全一致，按 Q327 加上 `splitAdjustments`。

## 受影响 spec 的选取
- **选中：** 用 grep 在 `e2e/tests/` 中查 `toHaveLength(14)`、完整工具名单的 `toEqual`、`Object.keys(l)`，命中 feat-053、055、057、058。
- **不选：** feat-056 只断言 `refresh_quotes` 的参数，没有断言工具名单。

## 发现的 Bug
- 无

## 疑问 / 需求不清楚的地方
- 无。契约末尾的 5 个暂定做法已经确认。
