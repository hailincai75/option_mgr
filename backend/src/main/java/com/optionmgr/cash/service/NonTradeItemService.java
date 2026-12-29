package com.optionmgr.cash.service;

import com.optionmgr.cash.domain.NonTradeItem;
import com.optionmgr.cash.domain.NonTradeItems;
import com.optionmgr.cash.domain.TransferType;
import com.optionmgr.cash.repository.CashTransferRepository;
import java.util.Collection;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-067 / FEAT-068: account fees, dividends and interest, read from the entered cash transfers and deliberately not
 * from the cash ledger: the account value history compares them with the ledger, so a wrong ledger entry shows up as
 * "unclassified".
 */
@Service
public class NonTradeItemService {

    private static final List<TransferType> TYPES =
            List.of(TransferType.FEE, TransferType.DIVIDEND, TransferType.INTEREST);

    private final CashTransferRepository transfers;

    public NonTradeItemService(CashTransferRepository transfers) {
        this.transfers = transfers;
    }

    /** One query for all accounts. */
    @Transactional(readOnly = true)
    public NonTradeItems items(Collection<Long> accountIds) {
        return new NonTradeItems(transfers.findByAccountIdInAndTypeIn(accountIds, TYPES).stream()
                .map(t -> new NonTradeItem(t.getType(), t.getOccurredAt(), t.getAmount(), t.getSymbol())).toList());
    }
}
