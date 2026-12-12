package com.optionmgr.stock.web;

import com.optionmgr.account.service.AccountService;
import com.optionmgr.account.web.AccountRef;
import com.optionmgr.stock.service.StockSplitService;
import com.optionmgr.stock.web.StockSplitDtos.EditSplitRequest;
import com.optionmgr.stock.web.StockSplitDtos.FractionCashRequest;
import com.optionmgr.stock.web.StockSplitDtos.SplitPreviewResponse;
import com.optionmgr.stock.web.StockSplitDtos.SplitRequest;
import com.optionmgr.stock.web.StockTradeDtos.StockTradeResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** FEAT-028 stock splits / reverse splits and the cash of their fractional shares (docs/api/FEAT-028.md). */
@RestController
@RequestMapping("/api/stock-splits")
public class StockSplitController {

    private final StockSplitService splits;
    private final AccountService accounts;

    public StockSplitController(StockSplitService splits, AccountService accounts) {
        this.splits = splits;
        this.accounts = accounts;
    }

    @PostMapping("/preview")
    public SplitPreviewResponse preview(AccountRef account, @Valid @RequestBody SplitRequest req) {
        StockSplitService.Checked checked = splits.preview(account.id(), command(req));
        return SplitPreviewResponse.of(req.symbol(), checked.outcome(), checked.options().options());
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public StockTradeResponse create(AccountRef account, @Valid @RequestBody SplitRequest req) {
        return StockTradeController.toResponse(name(account), splits.create(account.id(), command(req)));
    }

    @GetMapping("/{id}")
    public StockTradeResponse get(AccountRef account, @PathVariable long id) {
        return StockTradeController.toResponse(name(account), splits.get(account.id(), id));
    }

    @PutMapping("/{id}")
    public StockTradeResponse update(AccountRef account, @PathVariable long id,
                                     @Valid @RequestBody EditSplitRequest req) {
        return StockTradeController.toResponse(name(account), splits.updateNote(account.id(), id, req.note(),
                req.symbol(), req.effectiveDate(), req.ratioOld(), req.ratioNew()));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(AccountRef account, @PathVariable long id) {
        splits.delete(account.id(), id);
    }

    @PostMapping("/{id}/fraction-cash")
    @ResponseStatus(HttpStatus.CREATED)
    public StockTradeResponse createFractionCash(AccountRef account, @PathVariable long id,
                                                 @Valid @RequestBody FractionCashRequest req) {
        return StockTradeController.toResponse(name(account),
                splits.createFractionCash(account.id(), id, cash(req)));
    }

    @PutMapping("/{id}/fraction-cash")
    public StockTradeResponse updateFractionCash(AccountRef account, @PathVariable long id,
                                                 @Valid @RequestBody FractionCashRequest req) {
        return StockTradeController.toResponse(name(account),
                splits.updateFractionCash(account.id(), id, cash(req)));
    }

    @DeleteMapping("/{id}/fraction-cash")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteFractionCash(AccountRef account, @PathVariable long id) {
        splits.deleteFractionCash(account.id(), id);
    }

    private static StockSplitService.SplitCommand command(SplitRequest req) {
        return new StockSplitService.SplitCommand(req.symbol(), req.effectiveDate(), req.ratio(), req.note(),
                req.requestedOptions());
    }

    private static StockSplitService.FractionCashCommand cash(FractionCashRequest req) {
        return new StockSplitService.FractionCashCommand(req.amount(), req.receivedDate(), req.note());
    }

    private String name(AccountRef account) {
        return accounts.get(account.id()).getName();
    }
}
