package com.optionmgr.roll.web;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.optionmgr.account.web.AccountRef;
import com.optionmgr.account.web.AccountScope;
import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.error.ErrorResponse.FieldError;
import com.optionmgr.roll.domain.RollPair;
import com.optionmgr.roll.domain.RollTrade;
import com.optionmgr.roll.service.RollLinkService;
import com.optionmgr.roll.service.RollQueryService;
import com.optionmgr.roll.web.RollDtos.ChainsResponse;
import com.optionmgr.roll.web.RollDtos.ClosePart;
import com.optionmgr.roll.web.RollDtos.ClosesResponse;
import com.optionmgr.roll.web.RollDtos.LinksResponse;
import com.optionmgr.roll.web.RollDtos.OpenPart;
import com.optionmgr.roll.web.RollDtos.OpensResponse;
import com.optionmgr.roll.web.RollDtos.SuggestionPart;
import com.optionmgr.roll.web.RollDtos.SuggestionsResponse;
import com.optionmgr.roll.web.RollDtos.TradePart;
import com.optionmgr.trade.web.LotSelection.StrictLongDeserializer;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** FEAT-024: roll chains, suggestions and links. See docs/api/FEAT-024.md. */
@RestController
@RequestMapping("/api/option-rolls")
public class RollController {

    private final RollQueryService queries;
    private final RollLinkService links;

    public RollController(RollQueryService queries, RollLinkService links) {
        this.queries = queries;
        this.links = links;
    }

    enum StatusFilter { ALL, IN_PROGRESS, ENDED }

    /** Body of POST links and POST dismissals. */
    public record PairsRequest(
            @NotNull(message = "请选择平仓")
            @Positive(message = "请选择平仓")
            @JsonDeserialize(using = StrictLongDeserializer.class)
            Long closeTradeId,

            @NotEmpty(message = "请至少选择一笔开仓")
            @JsonDeserialize(contentUsing = StrictLongDeserializer.class)
            List<@NotNull(message = "开仓 id 必须是正整数") @Positive(message = "开仓 id 必须是正整数") Long> openTradeIds) {
    }

    @GetMapping("/chains")
    public ChainsResponse chains(AccountScope scope, @RequestParam(required = false) String status) {
        StatusFilter filter = parse(status);
        RollQueryService.ChainList list = queries.chains(scope.accounts());
        return new ChainsResponse(list.asOfDate(), list.chains().stream()
                .filter(c -> filter == StatusFilter.ALL || c.chain().ended() == (filter == StatusFilter.ENDED))
                .map(RollDtos::chain).toList());
    }

    private static StatusFilter parse(String status) {
        if (status == null || status.isBlank()) {
            return StatusFilter.ALL;
        }
        try {
            return StatusFilter.valueOf(status.strip());
        } catch (IllegalArgumentException e) {
            throw new ApiException(ErrorCode.BAD_REQUEST, "Invalid parameter value",
                    List.of(new FieldError("status", "状态只能是 ALL、IN_PROGRESS、ENDED")));
        }
    }

    @GetMapping("/suggestions")
    public SuggestionsResponse suggestions(AccountRef account) {
        List<SuggestionPart> items = queries.state(account.id()).graph().suggestions().stream()
                .map(c -> new SuggestionPart(TradePart.of(c.close()), c.opens().stream().map(TradePart::of).toList()))
                .toList();
        return new SuggestionsResponse(items.size(), items);
    }

    @GetMapping("/closes")
    public ClosesResponse closes(AccountRef account) {
        RollQueryService.State s = queries.state(account.id());
        return new ClosesResponse(s.graph().linkableCloses().stream()
                .map(c -> new ClosePart(TradePart.of(c), RollDtos.linksOfClose(s, c.id()))).toList());
    }

    @GetMapping("/closes/{closeTradeId}/opens")
    public OpensResponse opens(AccountRef account, @PathVariable long closeTradeId) {
        RollQueryService.State s = queries.state(account.id());
        RollTrade close = s.require(closeTradeId);
        RollLinkService.rejectNotAClose(close);
        return new OpensResponse(closeTradeId, s.graph().eligibleOpens(close).stream().map(o -> {
            RollPair pair = new RollPair(closeTradeId, o.id());
            return new OpenPart(TradePart.of(o), s.graph().link(pair).map(l -> l.source()).orElse(null),
                    s.graph().isDismissed(pair));
        }).toList());
    }

    @PostMapping("/links")
    public LinksResponse link(AccountRef account, @Valid @RequestBody PairsRequest body) {
        RollQueryService.State s = links.link(account.id(), body.closeTradeId(), body.openTradeIds());
        return new LinksResponse(body.closeTradeId(), RollDtos.linksOfClose(s, body.closeTradeId()));
    }

    @DeleteMapping("/links/{closeTradeId}/{openTradeId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unlink(AccountRef account, @PathVariable long closeTradeId, @PathVariable long openTradeId) {
        links.unlink(account.id(), closeTradeId, openTradeId);
    }

    @PostMapping("/dismissals")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void dismiss(AccountRef account, @Valid @RequestBody PairsRequest body) {
        links.dismiss(account.id(), body.closeTradeId(), body.openTradeIds());
    }
}
