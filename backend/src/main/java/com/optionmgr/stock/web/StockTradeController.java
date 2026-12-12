package com.optionmgr.stock.web;

import com.optionmgr.account.service.AccountService;
import com.optionmgr.account.web.AccountRef;
import com.optionmgr.account.web.AccountScope;
import java.util.Map;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.error.ErrorResponse;
import com.optionmgr.stock.domain.LotSale;
import com.optionmgr.stock.domain.LotTake;
import com.optionmgr.stock.domain.StockLot;
import com.optionmgr.trade.domain.Symbols;
import com.optionmgr.stock.domain.SaleMatch;
import com.optionmgr.stock.domain.StockPosition;
import com.optionmgr.stock.domain.StockTimes;
import com.optionmgr.stock.domain.StockTradeFilter;
import com.optionmgr.stock.domain.StockTradeType;
import com.optionmgr.stock.repository.StockTradeEntity;
import com.optionmgr.stock.service.StockTradeEditService;
import com.optionmgr.stock.service.StockTradeService;
import com.optionmgr.stock.web.StockTradeDtos.CreateStockTradeRequest;
import com.optionmgr.stock.web.StockTradeDtos.EditStockTradeRequest;
import com.optionmgr.stock.web.StockTradeDtos.SoldLotResponse;
import com.optionmgr.stock.web.StockTradeDtos.StockTradePageResponse;
import com.optionmgr.stock.web.StockTradeDtos.StockTradeResponse;
import jakarta.validation.Valid;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** FEAT-011 stock trades: create (buy / sell / transfer-in), read, list, edit, delete. */
@RestController
@RequestMapping("/api/stock-trades")
public class StockTradeController {

    static final DateTimeFormatter LOCAL_SECONDS = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss");

    private final StockTradeService service;
    private final StockTradeEditService edits;
    private final AccountService accounts;

    public StockTradeController(StockTradeService service, StockTradeEditService edits, AccountService accounts) {
        this.accounts = accounts;
        this.service = service;
        this.edits = edits;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public StockTradeResponse create(AccountRef account, @Valid @RequestBody CreateStockTradeRequest req) {
        List<LotTake> lots = req.type() == StockTradeType.SELL ? req.lotTakes() : null;
        int shares = req.shares() != null ? req.shares().intValueExact()
                : lots.stream().mapToInt(LotTake::shares).sum(); // FEAT-054: specified lots, shares omitted = sum
        return toResponse(name(account), service.create(account.id(),
                new StockTradeService.CreateCommand(req.type(), req.symbol(),
                shares, req.amount(), req.tradedAtLocal(), req.tradeDate(), req.note(), lots)));
    }

    /** FEAT-054: lots open right before a new outflow (sell / call assignment / put exercise) of a symbol. */
    @GetMapping("/lot-choices")
    public StockTradeDtos.LotChoicesResponse lotChoices(AccountRef account,
                                                        @RequestParam(required = false) String symbol,
                                                        @RequestParam(required = false) String tradedAtLocal) {
        String normalized = symbol == null ? null : Symbols.normalize(symbol);
        List<ErrorResponse.FieldError> errors = new java.util.ArrayList<>();
        if (normalized == null || normalized.isEmpty()) {
            errors.add(new ErrorResponse.FieldError("symbol", "标的不能为空"));
        } else if (!normalized.matches(Symbols.NORMALIZED_PATTERN)) {
            errors.add(new ErrorResponse.FieldError("symbol", "标的只能包含字母、数字和点"));
        } else if (normalized.length() > Symbols.MAX_LENGTH) {
            errors.add(new ErrorResponse.FieldError("symbol", "标的最多 10 个字符"));
        }
        if (tradedAtLocal == null || tradedAtLocal.isBlank()) {
            errors.add(new ErrorResponse.FieldError("tradedAtLocal", StockTradeService.MISSING_TIME_MESSAGE));
        }
        if (!errors.isEmpty()) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Request validation failed", errors);
        }
        Instant at = MarketTime.toInstant(parseLocal(tradedAtLocal));
        return toChoices(service.lotChoices(account.id(), normalized, at, null));
    }

    /** FEAT-054 (Q301): lots the stored SELL {@code id} may take (edit form), at its current or the given time. */
    @GetMapping("/{id}/lot-choices")
    public StockTradeDtos.LotChoicesResponse sellLotChoices(AccountRef account, @PathVariable long id,
                                                            @RequestParam(required = false) String tradedAtLocal) {
        Instant at = tradedAtLocal == null ? null : MarketTime.toInstant(parseLocal(tradedAtLocal));
        StockTradeEntity sell = service.get(account.id(), id).trade();
        if (sell.getType() != StockTradeType.SELL) {
            throw new ApiException(ErrorCode.BUSINESS_RULE_VIOLATION, "只有股票卖出可以修改所选批次");
        }
        return toChoices(service.lotChoices(account.id(), sell.getSymbol(), at == null ? sell.getTradedAt() : at, id));
    }

    private static java.time.LocalDateTime parseLocal(String value) {
        try {
            return MarketTime.parseLocal(value);
        } catch (RuntimeException e) {
            throw new ApiException(ErrorCode.BAD_REQUEST, "Invalid parameter value", List.of(
                    new ErrorResponse.FieldError("tradedAtLocal", "must be a valid New York local date-time")));
        }
    }

    private static StockTradeDtos.LotChoicesResponse toChoices(StockTradeService.LotChoices c) {
        List<StockTradeDtos.LotChoiceResponse> lots = new java.util.ArrayList<>();
        for (int i = 0; i < c.lots().size(); i++) {
            StockLot l = c.lots().get(i);
            lots.add(new StockTradeDtos.LotChoiceResponse(l.sourceId(), l.type(), l.tradedAt(), local(l.tradedAt()),
                    transferDate(l.type(), l.tradedAt()), l.remainingShares(), l.remainingCost(),
                    l.costPerShare(), i == 0, c.selected().get(l.sourceId())));
        }
        return new StockTradeDtos.LotChoicesResponse(c.symbol(), c.sellTradeId(), c.mode(), c.tradedAt(),
                local(c.tradedAt()), lots);
    }

    @GetMapping
    public StockTradePageResponse list(
            AccountScope scope,
            @RequestParam(required = false) String symbol,
            @RequestParam(name = "type", required = false) List<String> types,
            @RequestParam(required = false) String startDate,
            @RequestParam(required = false) String endDate,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int size) {
        StockTradeFilter filter = StockTradeListQuery.parse(symbol, types, startDate, endDate, page, size);
        // FEAT-046: one query over the scope's accounts (database pagination of the merged list)
        StockTradeService.StockTradePage p = service.list(scope.ids(), filter, page, size);
        Map<Long, String> names = scope.names();
        return new StockTradePageResponse(
                p.items().stream().map(v -> toResponse(names.get(v.trade().getAccountId()), v)).toList(),
                p.page(), p.size(), p.totalItems(), p.totalPages());
    }

    /** FEAT-046: the current name of the request's account (every record response carries it). */
    private String name(AccountRef account) {
        return accounts.get(account.id()).getName();
    }

    @GetMapping("/{id}")
    public StockTradeResponse get(AccountRef account, @PathVariable long id) {
        return toResponse(name(account), service.get(account.id(), id));
    }

    @PutMapping("/{id}")
    public StockTradeResponse update(AccountRef account, @PathVariable long id,
                                     @Valid @RequestBody EditStockTradeRequest req) {
        return toResponse(name(account), edits.update(account.id(), id, new StockTradeEditService.EditCommand(
                req.shares() == null ? null : req.shares().intValueExact(), req.amount(), req.tradedAtLocal(),
                req.tradeDate(), req.note(),
                req.symbol(), req.type(), req.lotMode(), req.lotTakes())));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(AccountRef account, @PathVariable long id) {
        edits.delete(account.id(), id);
    }

    static String local(Instant instant) {
        return LOCAL_SECONDS.format(MarketTime.toLocal(instant));
    }

    static LocalDate transferDate(StockTradeType type, Instant tradedAt) {
        return type == StockTradeType.TRANSFER_IN ? StockTimes.marketDate(tradedAt) : null;
    }

    static StockTradeResponse toResponse(String accountName, StockTradeService.StockTradeView view) {
        StockTradeEntity t = view.trade();
        SaleMatch sale = view.sale().orElse(null);
        StockTradeType type = t.getType();
        if (type.isFromSplit()) {
            // FEAT-028: SPLIT / FRACTION_CASH
            boolean split = type == StockTradeType.SPLIT;
            java.util.Optional<com.optionmgr.stock.domain.FractionalShares> f =
                    StockSplitDtos.fractionShares(view.split());
            return new StockTradeResponse(t.getAccountId(), accountName, t.getId(), type, t.getSymbol(), null,
                    split ? null : f.map(com.optionmgr.stock.domain.FractionalShares::display).orElse(null),
                    split ? null : t.getAmount(), view.cashChange(),
                    split ? null : f.map(x -> x.perShare(t.getAmount())).orElse(null),
                    t.getTradedAt(), local(t.getTradedAt()), StockTimes.marketDate(t.getTradedAt()), t.getNote(),
                    view.ledgerEntryId(), t.getCreatedAt(), t.hasAuditLog(),
                    sale == null ? null : sale.soldCost(), sale == null ? null : sale.realizedPnl(), null, null,
                    null, null, split ? null : t.getSplitTradeId(), false, false,
                    split ? view.split().map(o -> StockSplitDtos.detail(o, view.fractionCash(), false, view.options())).orElse(null)
                            : null);
        }
        return new StockTradeResponse(t.getAccountId(), accountName, t.getId(), type, t.getSymbol(),
                t.getShares(), null, t.getAmount(),
                view.cashChange(), StockPosition.perShare(t.getAmount(), t.getShares()), t.getTradedAt(),
                local(t.getTradedAt()), transferDate(type, t.getTradedAt()), t.getNote(), view.ledgerEntryId(),
                t.getCreatedAt(), t.hasAuditLog(),
                sale == null ? null : sale.soldCost(),
                sale == null ? null : sale.realizedPnl(),
                sale == null ? null : sale.mode(),
                sale == null ? null : sale.lots().stream().map(StockTradeController::toSoldLot).toList(),
                type.isFromExercise() ? null : t.getOptionTradeId(),
                type.isFromExercise() ? t.getOptionTradeId() : null,
                null, !type.isGenerated(), !type.isGenerated(), null);
    }

    /** One sold lot part (also used for a call assignment's delivered shares, FEAT-041). */
    public static SoldLotResponse toSoldLot(LotSale l) {
        return new SoldLotResponse(l.sourceId(), l.sourceType(), l.tradedAt(), local(l.tradedAt()),
                transferDate(l.sourceType(), l.tradedAt()), l.shares(), l.cost());
    }
}
