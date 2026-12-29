package com.optionmgr.cash.service;

import com.optionmgr.cash.domain.AccountFee;
import com.optionmgr.cash.domain.AccountFees;
import com.optionmgr.cash.domain.TransferType;
import com.optionmgr.cash.repository.CashTransferRepository;
import java.util.Collection;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-067: account fees, read from the entered cash transfers and deliberately not from the cash ledger: the
 * account value history compares them with the ledger, so a wrong ledger entry shows up as "unclassified".
 */
@Service
public class AccountFeeService {

    private final CashTransferRepository transfers;

    public AccountFeeService(CashTransferRepository transfers) {
        this.transfers = transfers;
    }

    @Transactional(readOnly = true)
    public AccountFees fees(Collection<Long> accountIds) {
        return new AccountFees(transfers.findByAccountIdInAndType(accountIds, TransferType.FEE).stream()
                .map(t -> new AccountFee(t.getOccurredAt(), t.getAmount())).toList());
    }
}
