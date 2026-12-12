package com.optionmgr.trade.web;

import com.optionmgr.account.service.AccountService;
import com.optionmgr.account.web.AccountRef;
import com.optionmgr.account.web.AccountScope;
import java.util.Map;
import com.optionmgr.common.money.Money;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.stock.domain.SaleMatch;
import com.optionmgr.stock.web.StockTradeController;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.OpenTradeTerms;
import com.optionmgr.trade.domain.PositionDirection;
import com.optionmgr.trade.domain.TradeAction;
import com.optionmgr.trade.service.OptionAssignmentService;
import com.optionmgr.trade.service.OptionExerciseService;
import com.optionmgr.trade.web.OptionTradeDtos.ExerciseRequest;
import com.optionmgr.trade.web.OptionTradeDtos.ExerciseResponse;
import com.optionmgr.trade.service.OptionExpiryService;
import com.optionmgr.trade.web.OptionTradeDtos.AssignRequest;
import com.optionmgr.trade.web.OptionTradeDtos.AssignmentResponse;
import com.optionmgr.trade.web.OptionTradeDtos.ExpireRequest;
import com.optionmgr.trade.repository.OptionTradeEntity;
import com.optionmgr.trade.service.OptionTradeService;
import com.optionmgr.trade.service.OptionTradeEditService;
import com.optionmgr.trade.web.OptionTradeDtos.EditTradeRequest;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PutMapping;
import com.optionmgr.trade.web.OptionTradeDtos.OpenTradeRequest;
import com.optionmgr.trade.web.OptionTradeDtos.CloseTradeRequest;
import com.optionmgr.trade.web.OptionTradeDtos.CoveredLotResponse;
import com.optionmgr.trade.domain.CloseMatch;
import com.optionmgr.trade.domain.PositionLot;
import com.optionmgr.trade.web.OptionTradeDtos.TradePageResponse;
import com.optionmgr.trade.web.OptionTradeDtos.TradeResponse;
import com.optionmgr.trade.domain.TradeFilter;
import java.util.List;
import org.springframework.web.bind.annotation.RequestParam;
import jakarta.validation.Valid;
import java.time.format.DateTimeFormatter;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Option trade API: record an opening (FEAT-001) or closing (FEAT-004) trade, read one back, list (FEAT-002). */
@RestController
@RequestMapping("/api/option-trades")
public class OptionTradeController {

    private static final DateTimeFormatter LOCAL_SECONDS = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss");

    private final OptionTradeService service;
    private final OptionTradeEditService edits;
    private final OptionExpiryService expiries;
    private final OptionAssignmentService assignments;
    private final OptionExerciseService exercises;
    private final jakarta.validation.Validator validator;
    private final AccountService accounts;

    public OptionTradeController(OptionTradeService service, OptionTradeEditService edits,
                                 OptionExpiryService expiries, OptionAssignmentService assignments,
                                 OptionExerciseService exercises, jakarta.validation.Validator validator,
                                 AccountService accounts) {
        this.accounts = accounts;
        this.validator = validator;
        this.service = service;
        this.edits = edits;
        this.expiries = expiries;
        this.assignments = assignments;
        this.exercises = exercises;
    }

    /** FEAT-014: a long call or put is exercised (recorded at 16:00 New York of the exercise date). */
    @PostMapping("/exercises")
    @ResponseStatus(HttpStatus.CREATED)
    public TradeResponse exercise(AccountRef account, @Valid @RequestBody ExerciseRequest req) {
        ContractKey contract = new ContractKey(req.symbol(), req.expirationDate(), req.strike(), req.optionType());
        return toResponse(name(account), exercises.exercise(account.id(),
                new OptionExerciseService.ExerciseCommand(contract,
                req.contracts().intValueExact(), req.exerciseDate(), req.exerciseFee(), req.note(), req.lotTakes())));
    }

    /** FEAT-013 / FEAT-041: a short put or call is assigned (recorded at 16:00 New York of the assignment date). */
    @PostMapping("/assignments")
    @ResponseStatus(HttpStatus.CREATED)
    public TradeResponse assign(AccountRef account, @Valid @RequestBody AssignRequest req) {
        ContractKey contract = new ContractKey(req.symbol(), req.expirationDate(), req.strike(), req.optionType());
        return toResponse(name(account), assignments.assign(account.id(),
                new OptionAssignmentService.AssignCommand(contract,
                req.contracts().intValueExact(), req.assignmentDate(), req.assignmentFee(), req.note(),
                req.lotTakes())));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public TradeResponse open(AccountRef account, @Valid @RequestBody OpenTradeRequest req) {
        ContractKey contract = new ContractKey(req.symbol(), req.expirationDate(), req.strike(), req.optionType());
        int multiplier = req.multiplier() == null
                ? OpenTradeTerms.DEFAULT_MULTIPLIER
                : req.multiplier().intValueExact();
        return toResponse(name(account), service.open(account.id(),
                new OptionTradeService.OpenCommand(contract, req.action(),
                req.contracts().intValueExact(), multiplier, req.netAmount(), req.tradedAtLocal(), req.note())));
    }

    /** FEAT-004: record a closing trade (BTC / STC). */
    @PostMapping("/closes")
    @ResponseStatus(HttpStatus.CREATED)
    public TradeResponse close(AccountRef account, @Valid @RequestBody CloseTradeRequest req) {
        ContractKey contract = new ContractKey(req.symbol(), req.expirationDate(), req.strike(), req.optionType());
        return toResponse(name(account), service.close(account.id(),
                new OptionTradeService.CloseCommand(contract, req.action(),
                req.contracts() == null ? null : req.contracts().intValueExact(), req.netAmount(), req.tradedAtLocal(),
                req.note(), req.lotTradeIds())));
    }

    /** FEAT-012: expire the whole position of a contract at its expiration cutoff (16:00 New York). */
    @PostMapping("/expirations")
    @ResponseStatus(HttpStatus.CREATED)
    public TradeResponse expire(AccountRef account, @Valid @RequestBody ExpireRequest req) {
        ContractKey contract = new ContractKey(req.symbol(), req.expirationDate(), req.strike(), req.optionType());
        return toResponse(name(account), expiries.expire(account.id(),
                new OptionExpiryService.ExpireCommand(contract, req.contracts().intValueExact())));
    }

    /**
     * FEAT-015: expire several positions all-or-nothing (Q116). The items are validated by
     * {@link BatchExpireValidation}; a rejected batch is rendered by {@link BatchExpirationErrorHandler}.
     */
    @PostMapping("/expirations/batch")
    @ResponseStatus(HttpStatus.CREATED)
    public OptionTradeDtos.BatchExpireResponse expireBatch(AccountRef account,
                                                           @RequestBody OptionTradeDtos.BatchExpireRequest req) {
        List<ContractKey> contracts = BatchExpireValidation.validate(validator, req);
        List<OptionExpiryService.ExpireCommand> cmds = new java.util.ArrayList<>();
        for (int i = 0; i < contracts.size(); i++) {
            cmds.add(new OptionExpiryService.ExpireCommand(contracts.get(i),
                    req.items().get(i).contracts().intValueExact()));
        }
        OptionExpiryService.BatchResult result = expiries.expireAll(account.id(), cmds);
        String name = name(account);
        return new OptionTradeDtos.BatchExpireResponse(result.expirations().size(), result.realizedPnlTotal(),
                result.frozenChangeTotal(), result.expirations().stream().map(v -> toResponse(name, v)).toList());
    }

    /** FEAT-002 trade list; all filters optional, see TradeListQuery. */
    @GetMapping
    public TradePageResponse list(
            AccountScope scope,
            @RequestParam(required = false) String symbol,
            @RequestParam(required = false) String expirationDate,
            @RequestParam(required = false) String strike,
            @RequestParam(required = false) String optionType,
            @RequestParam(name = "action", required = false) List<String> actions,
            @RequestParam(required = false) String startDate,
            @RequestParam(required = false) String endDate,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int size) {
        TradeFilter filter = TradeListQuery.parse(symbol, expirationDate, strike, optionType, actions, startDate,
                endDate, page, size);
        // FEAT-046: one query over the scope's accounts (database pagination of the merged list)
        OptionTradeService.TradePage p = service.list(scope.ids(), filter, page, size);
        Map<Long, String> names = scope.names();
        return new TradePageResponse(
                p.items().stream().map(v -> toResponse(names.get(v.trade().getAccountId()), v)).toList(),
                p.page(), p.size(), p.totalItems(), p.totalPages());
    }

    /** FEAT-046: the current name of the request's account (every trade response carries it). */
    private String name(AccountRef account) {
        return accounts.get(account.id()).getName();
    }

    /** FEAT-005: edit the editable fields of a trade. */
    @PutMapping("/{id}")
    public TradeResponse update(AccountRef account, @PathVariable long id, @Valid @RequestBody EditTradeRequest req) {
        return toResponse(name(account), edits.update(account.id(), id,
                new OptionTradeEditService.EditCommand(req.contracts() == null ? null : req.contracts().intValueExact(),
                req.netAmount(), req.tradedAtLocal(),
                req.multiplier() == null ? null : req.multiplier().intValueExact(), req.note(), req.lotTradeIds())));
    }

    /** FEAT-005: delete a trade and its ledger entry. */
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(AccountRef account, @PathVariable long id) {
        edits.delete(account.id(), id);
    }

    /** FEAT-051 (Q256): the lots the close may select (edit form), at its current or the given time. */
    @GetMapping("/{id}/close-lot-choices")
    public OptionTradeDtos.CloseLotChoicesResponse closeLotChoices(
            AccountRef account, @PathVariable long id,
            @RequestParam(required = false) String tradedAtLocal) {
        java.time.LocalDateTime at = null;
        if (tradedAtLocal != null) {
            try {
                at = MarketTime.parseLocal(tradedAtLocal);
            } catch (RuntimeException e) {
                throw new com.optionmgr.common.error.ApiException(com.optionmgr.common.error.ErrorCode.BAD_REQUEST,
                        "Invalid parameter value", List.of(new com.optionmgr.common.error.ErrorResponse.FieldError(
                        "tradedAtLocal", "must be a valid New York local date-time")));
            }
        }
        OptionTradeService.LotChoices c = service.closeLotChoices(account.id(), id, at);
        return new OptionTradeDtos.CloseLotChoicesResponse(c.closeTradeId(), c.tradedAt(),
                LOCAL_SECONDS.format(MarketTime.toLocal(c.tradedAt())),
                c.lots().stream().map(l -> new OptionTradeDtos.CloseLotChoice(l.tradeId(), l.displayAction(),
                        l.openedAt(), LOCAL_SECONDS.format(MarketTime.toLocal(l.openedAt())), l.remainingContracts(),
                        l.remainingNetAmount(), l.remainingFrozen(), c.selected().contains(l.tradeId()),
                        OptionTradeDtos.CarriedLotRef.of(l))).toList());
    }

    @GetMapping("/{id}")
    public TradeResponse get(AccountRef account, @PathVariable long id) {
        return toResponse(name(account), service.get(account.id(), id));
    }

    public static TradeResponse toResponse(String accountName, OptionTradeService.TradeView view) {
        OptionTradeEntity t = view.trade();
        ContractKey contract = t.contract();
        PositionDirection expiredDirection = t.getAction() == TradeAction.EXP
                ? view.closeMatch().map(m -> PositionDirection.openedBy(m.coveredLots().get(0).action())).orElse(null)
                : null;
        return new TradeResponse(t.getAccountId(), accountName, t.getId(), t.getSymbol(), t.getExpirationDate(),
                ContractKey.strikeText(t.getStrike()), t.getOptionType(), t.getAction(), t.getContracts(),
                t.getMultiplier(), Money.of(t.getNetAmount()), t.getTradedAt(),
                LOCAL_SECONDS.format(MarketTime.toLocal(t.getTradedAt())), view.cashChange(), view.frozenChange(),
                contract.label(), t.getNote(), view.ledgerEntryId(), t.getCreatedAt(),
                view.closeMatch().map(m -> m.coveredLots().stream().map(OptionTradeController::toCovered).toList())
                        .orElse(null),
                view.closeMatch().map(CloseMatch::realizedPnl).orElse(null), t.hasAuditLog(), expiredDirection,
                t.getAction() == TradeAction.ASG ? assignment(view) : null,
                t.getAction() == TradeAction.EXR ? exercise(view) : null,
                t.getSplitTradeId(), t.getSplitDirection(),
                t.getAction() == TradeAction.SPLIT_OPEN ? new OptionTradeDtos.CarriedFromResponse(
                        t.getCarriedFromTradeId(), t.replayAction(), t.getCarriedOpenedAt(),
                        LOCAL_SECONDS.format(MarketTime.toLocal(t.getCarriedOpenedAt()))) : null,
                OptionTradeDtos.AdjustedContractRef.of(view.adjustedContract()), view.deliverableSymbol());
    }

    /** FEAT-014: figures of an EXR record (premium positive), null for every other record. */
    static ExerciseResponse exercise(OptionTradeService.TradeView view) {
        java.time.LocalDate date = MarketTime.toLocal(view.trade().getTradedAt()).toLocalDate();
        Long stockTradeId = view.assignedLot() == null ? null : view.assignedLot().getId();
        java.math.BigDecimal fee = Money.of(view.trade().getAssignmentFee());
        ExerciseResponse call = view.buyLeg().map(a -> new ExerciseResponse(date, fee, a.premium().negate(),
                a.shares(), a.purchaseAmount(), a.stockCost(), a.stockCostPerShare(), null, null, null, null, null, null,
                stockTradeId)).orElse(null);
        if (call != null) {
            return call;
        }
        SaleMatch sale = view.assignedSale();
        return view.sellLeg().map(a -> new ExerciseResponse(date, fee, a.premium().negate(), a.shares(), null,
                null, null, a.saleAmount(), a.proceeds(), sale == null ? null : sale.soldCost(),
                sale == null ? null : sale.realizedPnl(),
                sale == null ? null : sale.mode(),
                sale == null ? null : sale.lots().stream().map(StockTradeController::toSoldLot).toList(),
                stockTradeId)).orElse(null);
    }

    /** FEAT-013 / FEAT-041: figures of an ASG record, null for every other record. */
    static AssignmentResponse assignment(OptionTradeService.TradeView view) {
        java.time.LocalDate date = MarketTime.toLocal(view.trade().getTradedAt()).toLocalDate();
        Long stockTradeId = view.assignedLot() == null ? null : view.assignedLot().getId();
        AssignmentResponse put = view.buyLeg().map(a -> new AssignmentResponse(date,
                Money.of(view.trade().getAssignmentFee()), a.premium(), a.shares(), a.purchaseAmount(), a.stockCost(),
                a.stockCostPerShare(), null, null, null, null, null, null, stockTradeId)).orElse(null);
        if (put != null) {
            return put;
        }
        SaleMatch sale = view.assignedSale();
        return view.sellLeg().map(a -> new AssignmentResponse(date,
                Money.of(view.trade().getAssignmentFee()), a.premium(), a.shares(), null, null, null,
                a.saleAmount(), a.proceeds(), sale == null ? null : sale.soldCost(),
                sale == null ? null : sale.realizedPnl(),
                sale == null ? null : sale.mode(),
                sale == null ? null : sale.lots().stream().map(StockTradeController::toSoldLot).toList(),
                stockTradeId)).orElse(null);
    }

    private static CoveredLotResponse toCovered(PositionLot l) {
        return CoveredLotResponse.of(l);
    }
}
