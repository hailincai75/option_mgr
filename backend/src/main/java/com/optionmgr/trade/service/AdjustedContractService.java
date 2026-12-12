package com.optionmgr.trade.service;

import com.optionmgr.audit.domain.AuditObjectType;
import com.optionmgr.audit.domain.AuditOperation;
import com.optionmgr.audit.domain.FieldChanges;
import com.optionmgr.audit.service.AuditService;
import com.optionmgr.cash.service.CashLedgerService;
import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.money.Money;
import com.optionmgr.stock.domain.SplitMessages;
import com.optionmgr.stock.repository.StockTradeEntity;
import com.optionmgr.stock.repository.StockTradeRepository;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.repository.OptionContractAdjustmentEntity;
import com.optionmgr.trade.repository.OptionContractAdjustmentRepository;
import java.math.BigDecimal;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-062: reads of adjusted contracts (by key, by account), the rejections of writes they do not support, and the
 * deliverable cash edit (rule 4, audited).
 */
@Service
public class AdjustedContractService {

    private final OptionContractAdjustmentRepository adjustments;
    private final StockTradeRepository stockTrades;
    private final CashLedgerService ledger;
    private final AuditService audit;

    public AdjustedContractService(OptionContractAdjustmentRepository adjustments, StockTradeRepository stockTrades,
                                   CashLedgerService ledger, AuditService audit) {
        this.adjustments = adjustments;
        this.stockTrades = stockTrades;
        this.ledger = ledger;
        this.audit = audit;
    }

    /** An adjusted contract and whether its deliverable cash has an audit record. */
    public record AdjustedView(AdjustedContract contract, boolean hasAuditLog) {
    }

    /** The adjusted contract with this key in the account, if any. */
    @Transactional(readOnly = true)
    public Optional<AdjustedContract> find(long accountId, ContractKey contract) {
        return entity(accountId, contract).map(this::toDomain);
    }

    /** Every adjusted contract of the account by its key. */
    @Transactional(readOnly = true)
    public Map<ContractKey, AdjustedContract> byAccount(long accountId) {
        return index(adjustments.findByAccountIdOrderByIdAsc(accountId));
    }

    /** Every adjusted contract of the accounts by (account id, key). */
    @Transactional(readOnly = true)
    public Map<Long, Map<ContractKey, AdjustedContract>> byAccounts(Collection<Long> accountIds) {
        Map<Long, Map<ContractKey, AdjustedContract>> out = new HashMap<>();
        List<OptionContractAdjustmentEntity> all = adjustments.findByAccountIdInOrderByIdAsc(accountIds);
        Map<Long, StockTradeEntity> splits = splits(all);
        for (OptionContractAdjustmentEntity e : all) {
            out.computeIfAbsent(e.getAccountId(), k -> new LinkedHashMap<>())
                    .put(e.contract(), toDomain(e, splits.get(e.getSplitTradeId())));
        }
        return out;
    }

    /** The adjusted contracts of a split (creation order). */
    @Transactional(readOnly = true)
    public List<AdjustedContract> ofSplit(long splitTradeId) {
        List<OptionContractAdjustmentEntity> all = adjustments.findBySplitTradeIdOrderByIdAsc(splitTradeId);
        Map<Long, StockTradeEntity> splits = splits(all);
        return all.stream().map(e -> toDomain(e, splits.get(e.getSplitTradeId()))).toList();
    }

    /** The symbol whose shares a contract delivers: an adjusted contract's deliverable, else its own symbol. */
    public String deliverableSymbol(long accountId, ContractKey contract) {
        return entity(accountId, contract).map(OptionContractAdjustmentEntity::getDeliverableSymbol)
                .orElse(contract.symbol());
    }

    /** @throws ApiException OPTION_ADJUSTED_CONTRACT_OPEN for a new open on an adjusted contract */
    public void rejectOpen(long accountId, ContractKey contract) {
        if (entity(accountId, contract).isPresent()) {
            throw new ApiException(ErrorCode.OPTION_ADJUSTED_CONTRACT_OPEN,
                    SplitMessages.adjustedContractOpen(contract.shortLabel()));
        }
    }

    /** @throws ApiException OPTION_ADJUSTED_NOT_DELIVERABLE for an assignment / exercise of an adjusted contract */
    public void rejectDelivery(long accountId, ContractKey contract) {
        if (entity(accountId, contract).isPresent()) {
            throw new ApiException(ErrorCode.OPTION_ADJUSTED_NOT_DELIVERABLE,
                    SplitMessages.adjustedNotDeliverable(contract.symbol()));
        }
    }

    /** @throws ApiException OPTION_ADJUSTED_NOT_DELIVERABLE for an expiration adjustment of an adjusted contract */
    public void rejectExpirationAdjustment(long accountId, ContractKey contract) {
        if (entity(accountId, contract).isPresent()) {
            throw new ApiException(ErrorCode.OPTION_ADJUSTED_NOT_DELIVERABLE,
                    SplitMessages.adjustedNotAdjustable(contract.symbol()));
        }
    }

    /**
     * Rule 4: sets / changes / clears (null) the deliverable cash per contract. Same value: nothing written;
     * otherwise saved with an UPDATE audit record.
     */
    @Transactional
    public AdjustedView updateDeliverableCash(long accountId, ContractKey contract, BigDecimal cash) {
        ledger.lockAccount(accountId);
        OptionContractAdjustmentEntity e = entity(accountId, contract).orElseThrow(() -> new ApiException(
                ErrorCode.ADJUSTED_CONTRACT_NOT_FOUND, SplitMessages.adjustedContractNotFound(contract.shortLabel())));
        BigDecimal value = cash == null ? null : Money.of(cash);
        BigDecimal old = e.getDeliverableCashPerContract();
        boolean same = old == null ? value == null : value != null && old.compareTo(value) == 0;
        if (!same) {
            AdjustedContract before = toDomain(e);
            e.changeDeliverableCash(value);
            e.markAudited();
            adjustments.flush();
            AdjustedContract after = toDomain(e);
            audit.record(new AuditService.NewAuditRecord(accountId, AuditOperation.UPDATE,
                    AuditObjectType.ADJUSTED_CONTRACT, e.getId(),
                    "调整后合约 " + after.contract().shortLabel() + "（" + after.splitRatio() + "）",
                    snapshot(before), snapshot(after),
                    new FieldChanges().compare("deliverableCashPerContract", "每张交割现金", cashText(old),
                            cashText(value)).list(), List.of()));
        }
        return new AdjustedView(toDomain(e), e.hasAuditLog());
    }

    private static String cashText(BigDecimal cash) {
        return cash == null ? null : Money.display(cash);
    }

    private static Map<String, Object> snapshot(AdjustedContract a) {
        Map<String, Object> m = new LinkedHashMap<>();
        ContractKey c = a.contract();
        m.put("id", a.id());
        m.put("symbol", c.symbol());
        m.put("expirationDate", c.expirationDate().toString());
        m.put("strike", ContractKey.strikeText(c.strike()));
        m.put("optionType", c.optionType());
        m.put("contractLabel", c.label());
        m.put("deliverableSymbol", a.deliverableSymbol());
        m.put("deliverableSharesPerContract", a.deliverableSharesPerContract());
        m.put("deliverableCashPerContract", a.deliverableCashPerContract() == null ? null
                : Money.of(a.deliverableCashPerContract()));
        return m;
    }

    private Optional<OptionContractAdjustmentEntity> entity(long accountId, ContractKey c) {
        return adjustments.findByAccountIdAndNewSymbolAndExpirationDateAndStrikeAndOptionType(accountId, c.symbol(),
                c.expirationDate(), c.strike(), c.optionType());
    }

    private Map<ContractKey, AdjustedContract> index(List<OptionContractAdjustmentEntity> all) {
        Map<Long, StockTradeEntity> splits = splits(all);
        Map<ContractKey, AdjustedContract> out = new LinkedHashMap<>();
        all.forEach(e -> out.put(e.contract(), toDomain(e, splits.get(e.getSplitTradeId()))));
        return out;
    }

    private Map<Long, StockTradeEntity> splits(List<OptionContractAdjustmentEntity> all) {
        Map<Long, StockTradeEntity> out = new HashMap<>();
        if (!all.isEmpty()) {
            stockTrades.findAllById(all.stream().map(OptionContractAdjustmentEntity::getSplitTradeId).distinct()
                    .toList()).forEach(s -> out.put(s.getId(), s));
        }
        return out;
    }

    private AdjustedContract toDomain(OptionContractAdjustmentEntity e) {
        return toDomain(e, stockTrades.findById(e.getSplitTradeId()).orElseThrow());
    }

    static AdjustedContract toDomain(OptionContractAdjustmentEntity e, StockTradeEntity split) {
        Objects.requireNonNull(split, "split of adjusted contract " + e.getId());
        return new AdjustedContract(e.getId(), e.getAccountId(), e.getSplitTradeId(), split.getTradedAt(),
                split.splitRatio().label(), e.original(), e.getNewSymbol(), e.getMultiplier(),
                e.getDeliverableSymbol(), e.getDeliverableSharesPerContract(), e.getDeliverableCashPerContract());
    }

    /** Whether the adjusted contract's deliverable cash was ever edited. */
    @Transactional(readOnly = true)
    public boolean hasAuditLog(long adjustedId) {
        return adjustments.findById(adjustedId).map(OptionContractAdjustmentEntity::hasAuditLog).orElse(false);
    }
}
