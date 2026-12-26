# MarketLens Auto trader: strategy research and validation

26 December 2026. Engine version 4 (the trend-day rider only; section 10 covers the version 4 changes). Paper trading only: nothing here places orders or promises profits.

**How to reproduce.**
1. `node 16-marketlens/research/fetch-data.mjs` fetches the bars into `16-marketlens/research/data/`, which is git-ignored.
2. `node 16-marketlens/research/experiments.mjs` runs every experiment in about 15 seconds.
3. It writes `16-marketlens/research/results/experiments.json`: every experiment with its exact parameters, metrics, chronological windows and bootstrap intervals.

Yahoo keeps only 60 days of 5-minute bars, so a later fetch covers a later window. This report used **28 Sep – 24 Dec 2026, 60 sessions**: NIFTY 50 (50 stocks) and NIFTY Next 50 (50 stocks).

All experiments run the same code as the paper account:
- `AutoTrader.runDay`, with LiveSim fills and Dhan charges.
- ₹5,000 starting cash, carried day to day.
- One parameter changed at a time from the baseline.

## Summary

- **Keep the trend-day rider as the default, unchanged, and label it "Under validation".** On NIFTY 50 it made +₹173.76 (+3.48%) on 25 trades after ₹35.48 of charges.
  - Per trade: +51 bps.
  - 95% bootstrap interval by trade: +5 to +97 bps.
  - The interval includes a loss when days are resampled as blocks: −₹17 to +₹392.
  - Most of the profit came early. Net by thirds of the period: ₹119, ₹50, ₹4.
- **None of the parameter changes is a clear improvement.**
  - Walk-forward selection (choose the threshold on the previous 20 sessions, trade the next 10) made less than the fixed baseline for movement, breadth and number of picks.
  - The baseline is not proven: it was itself chosen on this data.
- **The engine has one real defect: the small account biases stock selection.**
  - With ₹5,000 and three slots, any stock above about ₹1,667 a share cannot be bought, so the rider skips some of its own picks.
  - The same rules with ₹50,000 take 43 trades instead of 25.
- **The separate VWAP-pullback strategy loses money.** −10 bps a trade, interval −22 to +5, 19% winners.
- **Costs.** At this order size, intraday charges are about 10.6 bps a round trip for shares and the same for ETFs.
  - Intraday ETF sales pay the same 0.025% STT as shares. ETFs are only cheaper for delivery: 2.3 bps vs 22.3 bps.
  - A flat ₹20-an-order broker would turn the strategy into a large loss at this account size: 240 bps a round trip.
- **NIFTY Next 50 lost** −₹51.87 on 19 trades, −8 bps a trade, interval −85 to +59. Its first-hour turnover is half NIFTY 50's (₹53 crore vs ₹113 crore a stock). Its stocks are more volatile and more concentrated in capital goods and power.
- **New on the screen:**
  - Why each session was or was not a trade day, with each condition, its threshold and the actual value.
  - The stocks considered, with the reason each was taken or rejected.
  - A market move and breadth chart.
  - A 5-minute candle chart of each trade with VWAP, the 09:15–09:45 range, the stop, and the entry and exit points.
  - Each trade's result before charges, its charges and its net.
  - A scorecard with the validation status.

## 1. Engine audit

I checked the implementation in `autotrader.js` and `livesim.js`, not the description.

| Area | Finding | Verdict |
|---|---|---|
| Signal timing | The rider decides on the closed 10:15 bar (slot 12), at 10:20. Entry is a market order at the 10:20 bar's open. | Correct |
| Look-ahead | Each value uses only bars up to its own index: VWAP, the opening range, the move since the open. A forming bar is dropped in live mode. Tests check that a run cut at 10:20 makes the same decision and that reruns are identical. | No look-ahead found |
| Opening range | High and low of the 09:15–09:45 bars (6 bars). Null unless all 6 exist, so a stock with a missing bar is skipped. | Correct |
| VWAP | Cumulative typical price × volume from 09:15. Yahoo books 0 volume on the 09:15 bar, so that bar carries no weight. | Small, consistent bias; acceptable |
| Market filter | Equal-weight mean of (close / 09:15 open − 1) over every stock with a 09:15 bar. Breadth is the share above VWAP. | Correct |
| **Stock selection** | It ranks every stock by move, keeps the **top 3 first**, then drops any that are not above the 30-minute high and VWAP. That is "the top 3 movers, if breaking out", not "the top 3 breakouts" as described. | **Documented discrepancy.** The `rank: 'breakouts'` option tests the other reading (section 2) |
| Entry | Next bar's open plus 1 tick of slippage. | Correct |
| Exit | Stop-market at the stop, or at the gapped open if the bar opens beyond it. Otherwise market at the 15:10 bar minus 1 tick. | Correct, slightly optimistic: no spread beyond the tick |
| **Sizing** | Risk = 1% of the day's starting cash × the adaptive multiplier. Cash per trade = cash ÷ 3. Quantity = the lower of the two. At ₹5,000 the cash cap almost always decides. | **Defect:** expensive stocks become untradeable. Selection then depends on account size |
| Adaptive risk | 0.5× risk after a losing run of earlier trades (profit factor < 0.8 over the last 20), 1.5× after a winning run (> 1.3); applies after 8 trades. No effect on NIFTY 50; it changed NIFTY Next 50 from +₹16.95 to −₹51.87. | Path-dependent and adds variance. Recommend turning it off by default |
| Charges | Brokerage min(₹20, 0.03%) per order, STT 0.025% on the intraday sell, NSE 0.00297%, SEBI ₹10/crore, stamp 0.003% on the buy, GST 18%. **The 0.0001% IPFT fee was missing.** | Fixed; schedules now configurable |
| Duplicate orders | One try per stock, algo and side per day. No re-entry into a stock that lost today. The rider fires once a day. | Correct |
| Portfolio risk | At most 3 open, 6 trades a day, 3% daily loss limit. | Correct |
| Backtest vs account | `backtest()` and the account's `advance()` both call `runDay` per day, carrying cash and earlier trades. | Same code path |
| Statistics | Sharpe and Sortino from daily returns × √250 over 60 days. | Too few days to mean much; reported, not relied on |

## 2. Experiments (one change at a time, NIFTY 50, ₹5,000)

Charges are included. Net, gross and charges in ₹. Per-trade figures in bps of the order value. Windows are the three chronological thirds: 28 Sep–27 Oct, 28 Oct–25 Nov, 26 Nov–24 Dec.

| Variant | Eligible days | Trades | Won | Gross | Charges | Net | PF | Avg win | Avg loss | Net bps/trade (95% CI) | Max DD | Sharpe | Sortino | Windows net |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Baseline** (0.30%, 65%, top 3) | 18 | 25 | 72% | 209.24 | 35.48 | **173.76** | 2.86 | 14.85 | −13.37 | **+51** (+5, +97) | 1.1% | 2.97 | 5.82 | 119 / 50 / 4 |
| Move 0.20% | 20 | 26 | 69% | 189.04 | 36.56 | 152.48 | 2.33 | 14.85 | −14.36 | +41 (−6, +88) | 1.1% | 2.56 | 4.84 | 119 / 29 / 4 |
| Move 0.25% | 19 | 25 | 72% | 209.24 | 35.48 | 173.76 | 2.86 | 14.85 | −13.37 | +51 | 1.1% | 2.97 | 5.82 | same as baseline |
| Move 0.35% | 18 | 25 | 72% | 209.24 | 35.48 | 173.76 | 2.86 | 14.85 | −13.37 | +51 | 1.1% | 2.97 | 5.82 | same as baseline |
| Breadth 55% | 25 | 32 | 63% | 175.92 | 44.90 | 131.02 | 1.86 | 14.17 | −12.70 | +28 (−15, +70) | 1.1% | 2.16 | 3.93 | 128 / 8 / −5 |
| Breadth 60% | 24 | 32 | 63% | 175.92 | 44.90 | 131.02 | 1.86 | 14.17 | −12.70 | +28 (−15, +70) | 1.1% | 2.16 | 3.93 | 128 / 8 / −5 |
| Breadth 70% | 15 | 19 | 63% | 62.59 | 26.41 | 36.18 | 1.39 | 10.82 | −13.37 | +19 (−30, +66) | 1.1% | 0.91 | 1.23 | 58 / −26 / 4 |
| Top 2 | 18 | 14 | 64% | 132.79 | 19.93 | 112.86 | 2.86 | 19.27 | −12.11 | +56 (−13, +124) | 0.5% | 2.90 | 6.58 | 84 / 38 / −9 |
| Top 4 (max open 4) | 18 | 30 | 67% | 139.79 | 33.47 | 106.32 | 2.32 | 9.35 | −8.06 | +35 (−3, +74) | 0.5% | 2.95 | 7.03 | 58 / 58 / −9 |
| Top 5 (max open 5) | 18 | 32 | 63% | 106.66 | 28.61 | 78.05 | 1.97 | 7.94 | −6.72 | +28 (−10, +65) | 0.5% | 2.35 | 5.49 | 29 / 58 / −9 |
| Top 3 among breakouts | 18 | 30 | 63% | 201.51 | 43.40 | 158.11 | 2.33 | 14.59 | −10.82 | +39 (−1, +79) | 1.3% | 2.50 | 4.75 | 113 / 53 / −8 |
| Shorts off | 9 | 11 | 82% | 124.85 | 14.94 | 109.91 | 35.8 | 12.56 | −1.58 | +78 (+39, +119) | 0.0% | 3.97 | 213 | 79 / 31 / 0 |
| Adaptive risk off | 18 | 25 | 72% | 209.24 | 35.48 | 173.76 | 2.86 | 14.85 | −13.37 | +51 | 1.1% | 2.97 | 5.82 | same as baseline |
| Volatility-adjusted 1.0× | 18 | 25 | 72% | 209.24 | 35.48 | 173.76 | 2.86 | 14.85 | −13.37 | +51 | 1.1% | 2.97 | 5.82 | same as baseline |
| Volatility-adjusted 1.5× | 13 | 20 | 80% | 226.89 | 27.21 | 199.68 | 6.55 | 14.73 | −9.00 | +71 (+25, +118) | 0.5% | 4.08 | 16.4 | 119 / 76 / 4 |
| Volatility-adjusted 2.0× | 12 | 19 | 79% | 190.89 | 25.55 | 165.34 | 5.59 | 13.42 | −9.00 | +63 (+18, +109) | 0.5% | 3.56 | 13.7 | 85 / 76 / 4 |

The volatility-adjusted threshold is k × the median absolute market move at 10:15 over the previous 15 sessions.

What the experiments say:
- **Movement threshold (0.20–0.35%).** It hardly matters. Breadth is the binding condition: every day that passes 65% breadth also passes the move threshold. At 0.20% one extra day and one extra trade come in, and the result gets worse.
- **Breadth.** Looser (55–60%) adds 7 trades on 6–7 more days, but net falls by ₹43 and nearly all of the profit sits in the first window. Tighter (70%) loses most of the profit. 65% is where the baseline was chosen, so its look of being "best" is partly selection.
- **Number of picks.** The 4th and 5th movers add trades with little or negative edge: +35 and +28 bps on average, against +51 for the top 3. Top 2 is about as good per trade but on 14 trades.
- **Selection order.** Taking the top 3 among the breakouts (the described rule) gives more trades, worse per trade.
- **Shorts.** The long side did the work: 11 trades at +78 bps. The 14 shorts made +₹64 together, about +27 bps each. This was found after looking at the data, so it is a hypothesis to watch, not a change.
- **Volatility-adjusted threshold.** At 1.5× and 2× it is better on NIFTY 50, but worse on NIFTY Next 50 (section 5). It is also one of 60 experiments run on the same data, so selection bias applies. Not adopted.

### Rejected-opportunities report (NIFTY 50, baseline)

What the stocks the rider looked at would have done from 10:20 to 15:10 with its usual stop, net of 12 bps:

| Group | Stock-days | Avg net bps | Positive |
|---|---|---|---|
| Taken | 43 | +37 | 67% |
| Breaking out, but not in the top 3 by move | 68 | +15 | 56% |
| Not above the 30-minute high (up days) | 17 | +12 | 47% |
| Not below the 30-minute low (down days) | 15 | −29 | 40% |

This table counts every stock-day the rider considered, including picks it could not afford, so it differs from the 25 booked trades.

Days the market filter rejected, if the rider had traded its usual picks anyway:

| Condition that failed | Stock-days | Avg net bps | Positive |
|---|---|---|---|
| Move too small | 9 | −67 | 22% |
| Breadth too low | 26 | −7 | 54% |
| Both failed | 30 | +21 | 57% |

- The move filter protects the strategy: those days lose badly. The breadth filter protects mildly.
- Breakouts outside the top 3 are positive but weaker. They are the only real source of extra opportunity, and the "top 4/5" experiments show that taking them dilutes the edge.
- The "both failed" group being positive is noise on 30 stock-days (about 10 days) and cannot be turned into a rule.

## 3. A separate strategy: trend-pullback v0 (VWAP pullback on a confirmed trend day)

Rules, as a study and not in the engine:
- Only on days the rider's market filter passes.
- The stock closed beyond its 30-minute range by 10:15. Between 10:25 and 13:00 it dips to VWAP (within 0.1%) and closes back on the trend side.
- Entry at the next open plus 1 tick. Stop beyond the pullback bar or VWAP, at most 1.5% away.
- Exit at 15:10. ₹1,667 a trade, Dhan charges, at most 3 a day.

| Universe | Trades | Won | Net ₹ | Charges ₹ | Net bps/trade (95% CI) | First half | Second half | Same stock as the rider |
|---|---|---|---|---|---|---|---|---|
| NIFTY 50 | 54 | 19% | −66.08 | 77.51 | −10 (−22, +5) | −44.53 | −21.55 | 3 |
| NIFTY Next 50 | 44 | 20% | −99.69 | 67.67 | −14 (−28, +2) | −84.23 | −15.46 | 0 |

Rejected. The pullback mostly goes on through VWAP. The stop is tight, so most trades are small losses, and charges take more than the few winners make.

## 4. Transaction costs

Rates are now configurable cost schedules in `LiveSim.SCHEDULES`; the engine reads `cfg.costs`:
- **`dhan`** (default): brokerage min(₹20, 0.03%) per order, STT 0.025% on the intraday sell (0.1% both sides for delivery), NSE 0.00297% plus IPFT 0.0001%, SEBI ₹10/crore, stamp 0.003% on the intraday buy (0.015% for delivery), GST 18% on brokerage, exchange and SEBI charges.
- **`etf`**: as `dhan`, except delivery STT is 0.001%, on the sell only.
- **`flat20`**: ₹20 an order.
- **`stress`**: `dhan` plus 5 bps of impact a side.
- Any object can override single rates.

Sources:
- Zerodha's support page on STT for ETFs: 0.025% on intraday sales, 0.001% only for delivery/BTST.
- Dhan's pricing page and its intraday-charges blog (updated 27 Nov 2026): it lists the exchange charge as about 0.00307%, matching NSE 0.00297% + IPFT.
- Check against a real contract note before trusting the last decimal.

Round-trip cost per executed pair of orders, in rupees first and then in bps of the order value:

| Order value | Shares intraday | ETF intraday | Shares delivery | ETF delivery |
|---|---|---|---|---|
| ₹1,667 (this account) | ₹1.77 → 10.62 bps | 10.62 bps | 22.26 bps | 2.34 bps |
| ₹16,667 | 10.63 bps | 10.63 bps | 22.25 bps | 2.35 bps |
| ₹50,000 | 10.63 bps | 10.63 bps | 22.25 bps | 2.35 bps |
| ₹1,66,667 | 6.38 bps (₹20 brokerage cap applies) | 6.38 bps | 22.25 bps | 2.35 bps |

On top of this, the engine applies 1 tick of slippage on each side: about 0.2–2 bps depending on price.

- **ETFs** have no intraday tax advantage. An intraday ETF version of the rider would pay the same and has only 2 instruments to choose from.
- **Delivery** costs twice as much for shares, because 0.1% STT applies on both sides. It isn't a way around intraday costs.

Sensitivity of the baseline on NIFTY 50:

| Cost assumption | Net ₹ | Net bps/trade (95% CI) |
|---|---|---|
| Dhan, 1 tick slippage (baseline) | 173.76 | +51 (+5, +97) |
| 2 ticks a side | 167.38 | +49 |
| 3 ticks a side | 161.00 | +48 |
| Dhan + 5 bps impact a side | 140.43 | +41 (−5, +87) |
| Dhan + 10 bps impact a side | 102.35 | +31 (−15, +77) |
| Flat ₹20 an order | −891.83 | −408 |

- **Fewer executions.** The edge per trade is about 4–5× the cost, so fewer executions matter less than which ones are taken. The cost cliff is a flat-fee broker at small order sizes. With ₹20 an order, the account would need about ₹1 lakh per order (₹3 lakh capital) to keep the cost near 4 bps.
- **Re-entries.** The rider has none: one decision a day, no re-entry after a loss. The pullback study is effectively the re-entry case, and it lost money.
- **Liquidity.** All NIFTY 50 stocks trade far more than these orders: ₹113 crore in the first hour on average, against a ₹1,667 order. A spread filter can't be tested, because Yahoo 5-minute bars have no bid/ask. The stress schedules stand in for a wider spread.
- **Order size.** With bigger accounts the expensive stocks become buyable, the trade count rises from 25 to 43, and per-trade net falls to +38–42 bps. Brokerage drops to the ₹20 cap above ₹66,667 an order.

## 5. NIFTY 50 vs NIFTY Next 50

| Measure | NIFTY 50 | NIFTY Next 50 |
|---|---|---|
| Avg first-hour turnover per stock | ₹113 crore | ₹53 crore |
| Avg day range (high − low) | 2.23% | 2.64% |
| Biggest sectors | Financial Services 11, Healthcare 5, Auto 5 | Financial Services 11, Capital Goods 10, Power 4 |
| Eligible days / trades | 18 / 25 | 15 / 19 |
| Net bps per trade (95% CI) | +51 (+5, +97) | −8 (−85, +59) |
| Avg win / avg loss (₹) | 14.85 / −13.37 | 9.64 / −23.93 |
| Charges as a share of gross | 17% | gross was negative |
| Shorts off | +78 bps, 11 trades | +36 bps, 9 trades (+₹41.20) |
| Adaptive risk off | no change | +₹16.95 instead of −₹51.87 |
| ₹50,000 account | +₹2,498.63 | +₹522.45 |

Why they differ:
- **Not costs.** The two universes are charged the same bps.
- **Losses.** The Next 50's losing trades are almost twice as large (−₹23.93 vs −₹13.37). Its stocks are more volatile, so the 30-minute range is wider and the 2.5% stop cap is hit more often. Failed breakouts also reverse harder.
- **Breadth.** Breadth across 50 mid-large caps is a noisier trend signal: more capital goods and power, which move together on sector news rather than with the market.
- **Shorts and the adaptive multiplier.** Most of the Next 50 loss came from shorts and from the adaptive multiplier halving and doubling risk at the wrong times.

**Qualification criteria (separate, not one combined gate):**
- **Target universe (NIFTY 50), required to become the default:**
  - positive net after stress costs (5 bps a side);
  - profit factor > 1.3;
  - positive in at least 2 of 3 chronological windows;
  - per-trade bootstrap interval above 0.
  - Met on this data, but this data was used to build it (see section 6).
- **Cross-universe robustness (Next 50), required only before offering it on other universes:**
  - the loss per trade must not exceed the target-universe gain;
  - the per-trade interval must include positive values;
  - the long side must be positive.
  - Met loosely: −8 bps, interval −85 to +59, long side +36 bps. It does **not** qualify for trading Next 50 itself.

## 6. Statistical validation

- **Walk-forward, NIFTY 50.** One parameter at a time: choose the value with the best net over the previous 20 sessions, then trade the next 10 with it.

  | Parameter | Values chosen per fold | Test net, chosen | Test net, fixed baseline |
  |---|---|---|---|
  | Movement | 0.20, 0.25, 0.25, 0.20 | ₹33.18 | ₹54.46 |
  | Breadth | 55, 55, 65, 65 | ₹12.32 | ₹54.46 |
  | Picks | 3, 3, 5, 5 | ₹30.19 | ₹54.46 |

  Re-tuning on recent data did worse every time. The parameters are not stable enough to tune. The baseline numbers are flattering, though: they were chosen with all 60 days in view.
- **Bootstrap.**
  - By trade (10,000 resamples): +51 bps, 95% interval +5 to +97, positive in 99% of resamples.
  - By 5-day blocks of daily P&L, which respects that the 3 trades on one day move together: total −₹17 to +₹392, positive in 96%.
  - The honest summary is "probably positive, size very uncertain".
- **Selection bias.** About 60 rule variants were scored on these 60 days across this and the earlier research. The best of 60 noisy variants looks good by luck alone.
  - A rough Bonferroni correction would need a per-trade p-value under 0.001, which 25 trades cannot give.
  - Hence the status "Under validation", not "validated".
- **Regimes.** The 60 days contain one strong trending stretch (Oct) and a quieter one (Dec). The profit falls from ₹119 to ₹50 to ₹4 across the thirds. That could be regime dependence or decay; 60 days can't tell which.
- **Worse fills.** 3 ticks a side: +₹161. With 10 bps of impact a side the result stays positive (+₹102), but the interval includes zero.
- **No untouched holdout exists.** Every day in this window has been looked at repeatedly. The next real test is:
  - the forward paper account from 26 Dec 2026, starting the day the ruleset was frozen;
  - a fresh 60-day download after mid-March 2027 that shares no days with this one.

## 7. Product changes (done)

On the Auto trader screen:
- **"Why 〈day〉 was / was not a trade day".** Each market condition with its threshold, actual value and pass/fail. A plain list of what failed. The stocks the rider looked at, each marked taken or rejected with the reason:
  - not above the 30-minute high;
  - below VWAP;
  - breaking out but not in the top 3;
  - a risk rule, such as "one share costs more than the cash for one trade".
- **Market chart.** Average move since 09:15 and the share of stocks above VWAP through the day, with both thresholds and the 10:20 decision line.
- **Candle chart per trade.** 5-minute candles with VWAP, the 09:15–09:45 range, the stop, and the entry and exit points; hover shows OHLC.
- **Trades table.** Entry, stop, exit, before-charges P&L, charges, net.
- **Strategy scorecard.**
  - The four statuses (Experimental, Under validation, Forward paper-tested, Validated for its universe), with the current one marked: Under validation.
  - The rule for moving up a status.
  - The history numbers, including the by-day caveat and the decay by thirds.
  - Next 50.
  - The forward paper account so far.
  - Every view says a positive history does not promise future profits.

## 8. Recommended configuration

| Setting | Recommendation | Why |
|---|---|---|
| Rule | Trend-day rider, NIFTY 50, minMove 0.30, minBreadth 65, top 3 by move, ride to 15:10 | No variant beat it in walk-forward; changing it now would be fitting noise |
| Shorts | Keep on for now, and track long and short results separately | The long-only advantage was found after the fact (14 short trades) |
| Adaptive risk | **Off** by default (done, VERSION 4) | No effect on NIFTY 50; caused most of Next 50's damage |
| Account size for paper trading | **₹50,000 by default** (done, VERSION 4); ₹5,000 and ₹5,00,000 selectable on reset; the backtest card warns when picks were skipped by price | At ₹5,000 the account cannot buy the rider's picks in expensive stocks (section 10) |
| Take the next mover when a pick is too expensive | Available as an option, **off** by default | Slightly better on NIFTY 50 at ₹5,000, worse on Next 50 (section 10) |
| Costs | `dhan` schedule; show a "stress" view | Real rates plus a margin |
| Status | Under validation; forward paper test from 26 Dec 2026 | No untouched holdout yet |
| Not adopted | Breadth 55/60, top 4/5, breakouts-first order, volatility-adjusted move, the trend-pullback strategy, the news radar as a trade | Either worse, unstable across windows, or found by search over the same data |

## 9. Prioritised implementation plan

1. **Done (26 Dec): adaptive risk off by default**, with a test that the default risk multiplier stays 1 after losses.
2. **Done (26 Dec): sizing problem surfaced.** The default account is ₹50,000; the decision card already lists each pick skipped by price; the backtest card counts those skips and suggests a bigger account or the take-the-next-mover option.
3. **Done (26 Dec): long and short results shown apart** in the scorecard and the backtest card.
4. **(M) Forward-test log.**
   - Freeze the ruleset hash and its start date in the account.
   - Add a weekly summary: trades, net, interval as forward data grows.
   - Promote to "Forward paper-tested" automatically at 30 trades over 8+ weeks with positive net per trade.
5. **(M) Fresh-window validation, after mid-March 2027.** Re-run `experiments.mjs` on a new 60-day download that shares no days with this one. Only the baseline and at most one pre-registered variant (long-only) are scored; nothing is re-tuned.
6. **(M) Bid/ask data.** Only if a free source with spreads appears: add a spread filter and replace the stress schedule with measured spreads.
7. **(L) A real second strategy.** Only from a hypothesis written down before looking at the data, tested once on a fresh window. The pullback idea failed.

## 10. Follow-up (26 Dec): why only one stock was traded, account size, adaptive risk

### What happened on 24 Dec

On 24 Dec the market filter passed (move −0.41%, breadth 90%, a down day). The top three fallers were BHARTIARTL (−2.12%), HINDUNILVR (−1.78%) and ITC (−1.58%). At ₹5,000 with three trades allowed, each trade gets ₹1,667. One share of BHARTIARTL or HINDUNILVR costs more than that, so both were skipped, and only ITC was traded. The rider does scan all 50 stocks; the account was too small to buy most of its picks.

### Experiments (60 sessions, same harness, net after Dhan charges)

| Variant | NIFTY 50 trades | NIFTY 50 net | NIFTY 50 thirds | NIFTY Next 50 trades | NIFTY Next 50 net |
|---|---|---|---|---|---|
| Baseline, ₹5,000, adaptive on (old default) | 25 | ₹173.76 (+3.5%) | 119 / 50 / 4 | 19 | −₹51.87 (−1.0%) |
| ₹5,000, adaptive off | 25 | ₹173.76 | 119 / 50 / 4 | 21 | +₹16.95 |
| ₹5,000, take the next mover if a pick is too expensive | 43 | ₹183.19 (+3.7%) | 107 / 90 / −13 | 24 | −₹88.35 |
| ₹5,000, next mover + adaptive off | 43 | ₹183.19 | 107 / 90 / −13 | 28 | −₹67.75 |
| ₹50,000, adaptive on | 43 | ₹2,498.63 (+5.0%) | 1,503 / 1,346 / −350 | 29 | +₹522.45 |
| **₹50,000, adaptive off (new default)** | **43** | **₹2,498.63 (+5.0%)** | **1,503 / 1,346 / −350** | **29** | **+₹718.52 (+1.4%)** |
| ₹50,000, next mover + adaptive off | 43 | ₹2,498.63 | same | 31 | +₹717.99 |

New default on NIFTY 50: 65% of trades won, profit factor 2.27, +38 bps a trade (95% interval +5 to +71 by trade), worst drop 1.2%. The 5-day block bootstrap on the total runs from −₹523 to +₹5,465 (94% of resamples positive), so by day the range still includes a loss.

Long vs short at the new default:
- NIFTY 50: long 24 trades, 67% won, ₹1,696; short 19 trades, 63% won, ₹802.
- NIFTY Next 50: long 14 trades, 71% won, ₹864; short 15 trades, 60% won, −₹145.

### Decisions

- **Default account ₹50,000** (VERSION 4; older accounts restart with a note). At this size each trade gets about ₹16,700, and every NIFTY 50 pick is affordable. Costs per trade stay about 11 bps (Dhan's 0.03% brokerage is below its ₹20 cap at both sizes); the gain comes from taking the picks the small account had to skip. ₹5,000 and ₹5,00,000 remain selectable on reset.
- **Adaptive risk off by default.** It made no difference on NIFTY 50 and cost money on Next 50 at both sizes.
- **"Take the next mover" stays an option, off by default.** At ₹5,000 it added ₹9 on NIFTY 50 but lost more on Next 50, and its last third was negative. At ₹50,000 it does nothing on NIFTY 50.
- The last third (December) is negative at ₹50,000 (−₹350 over 8 trades). This is the main reason the status stays "Under validation".

## 11. Two-year check and machine learning (26 Dec)

### Why

The 60 sessions of 5-minute bars are too few to trust any rule or to train a model. Yahoo serves two years of 60-minute bars, which gives 469 usable sessions (Dec 2024 to Dec 2026) for 499 of the NIFTY 500 stocks. Scripts: `research/fetch-hourly.mjs` (download) and `research/ml.mjs` (everything below). Results: `research/results/ml-*.json`.

Caveats:
- The stock lists are today's index members, so stocks that left the indices are missing (survivorship bias).
- Hourly bars only approximate the 5-minute engine. A decision "at 10:15" uses the 09:15-10:15 bar, entry is the 10:15 bar's open, the exit is the 15:15 bar's open, and stops are checked on hourly highs and lows. Costs are a flat 11 bps a round trip.

### What the literature says (checked before testing)

- Candlestick patterns: Duvingage, Mazza and Petitjean (2013) tested 83 candlestick rules on 5-minute data for the 30 DJIA stocks. After costs and a data-snooping correction, none beat buy-and-hold. Most other intraday studies agree; the positive results are mostly on daily data in single markets.
- Market intraday momentum (Gao, Han, Li and Zhou, 2018): on the S&P 500 ETF, the first half-hour return predicts the last half-hour. This is the idea behind the trend rider. I found no India-specific study.
- Machine learning on intraday bars: the published work I found is mostly on volume or execution, and public gradient-boosting examples on technical indicators show no edge after costs.

### The trend rider over two years (rule fixed in advance, nothing tuned)

| Decision time | Universe | Trades | Won | Net bps a trade | Halves (bps) | Account | Worst drop |
|---|---|---|---|---|---|---|---|
| 10:15 (as in the app) | NIFTY 50 | 462 | 52% | +8 (t 1.4) | +4 / +12 | +12.5% | 9.0% |
| 10:15 | NIFTY Next 50 | 459 | 47% | −6 | −3 / −10 | −9.8% | 19.3% |
| 11:15 | NIFTY 50 | 124* | 45% | −16 | −16 / −15 | −6.4% | 9.2% |

\* 11:15 figures cover the 319 walk-forward test sessions only.

Over the 319 sessions used to test the models (Sep 2025 to Dec 2026), the 10:15 rider on NIFTY 50 made +14 bps a trade over 279 trades (t 2.0; halves +16 and +12; shorts +17, longs +9). Random stocks traded on the same trend-day side made −2 bps. So the edge comes from picking the strongest movers, not from the day's direction alone.

Market timing on its own is weak. The correlation between the NIFTY 50 move at 10:15 and the rest of the day is +0.03 over 469 days. The opening gap is negatively related to the rest of the day (−0.08 to −0.12, in both halves). A filter that skipped trend days whose gap pointed the same way did not help over two years (+7 bps against +8), so it was not adopted.

### Machine learning

- **Setup:** one row per stock per day: 28 features known at the decision time, covering gap, move since the open, last bar's move, VWAP distance, position in the day's range, range against its 20-day average, relative volume, last candle's body and wicks, the previous day's candle and last hour, 1/5/20-day returns, 20-day volatility, distance to the 20-day high and low, the NIFTY 50 move, breadth and gap, the stock's move relative to the market, and day of week.
- **Target:** the return from entry to 15:15, either raw or relative to the NIFTY 50 average.
- **Models:** gradient-boosted regression trees (250 trees, depth 3, learning rate 0.03, at least 300 rows per leaf, 50% row sampling, targets clipped at ±4%), written in plain JavaScript, plus a ridge regression baseline.
- **Validation:** walk-forward. Each model is trained on all earlier days (NIFTY 50 + Next 50 rows) and scored on the next 20 sessions, then retrained. Training started with 150 days of data, which leaves 319 test sessions.

| Model | Rank correlation with the outcome (NIFTY 50 / Next 50) | Best trading use, NIFTY 50 |
|---|---|---|
| Trees, raw target, 11:15 | 0.004 / 0.009 (not significant) | Top 3 longs and shorts: −8 bps a trade |
| Trees, relative target, 11:15 | 0.019 (t 2.2) / 0.021 (t 2.1) | Top 3 longs and shorts: −6 bps |
| Trees, relative target, 10:15 | 0.004 / 0.021 (t 2.3) | Re-ranking the rider's top 5: +7 bps (the rider alone: +14) |
| Rider filtered by the trees' sign, 10:15 | | +13 bps on 189 trades (the rider alone: +14 on 279) |

Findings:
- The relative-return model has a real but small ranking skill, a rank correlation of about 0.02. That is typical of published stock-return models and well below what it takes to beat 11 bps of costs on 3 trades a day.
- With a raw target, the trees learned mostly the market-level features (gap, breadth, market move, day of week: about 75% of the gain). With only a few hundred days, that is overfitting to day-to-day market noise.
- Candle-shape features (body and wicks) had small weight in every model.
- Neither as a stand-alone picker nor as a filter or re-ranker did the model beat the plain rider on NIFTY 50.

### Decision

- Keep the trend rider as the only algo, on NIFTY 50, decided at 10:20. The two-year check supports a small positive edge (+8 bps a trade over 462 trades, +14 bps on the most recent 319 sessions). It is not yet statistically conclusive over the full period (t 1.4).
- Do not use the ML model for trades. The code and results stay in `research/` so it can be re-run when more data exists.
- The screen now labels short trades as "short-sold (profits if it falls)". On a falling day the rider short-sells the biggest fallers; it never buys them.

## 12. Engine fixes and the new screen (26 Dec)

An independent audit of `autotrader.js` and `livesim.js` found two real defects, both reproduced and fixed with regression tests:

- **Stop fills in replays were too pessimistic.** When a stop was crossed inside a 5-minute bar, the replay filled it at the bar's low (or high for a short) instead of at the stop. Now a stop crossed inside a bar fills at the stop plus one tick of slippage. Only a bar that opens past the stop fills at the gapped open.
- **Capped stops could reject good picks.** When the 30-minute range was wider than 2.5%, the capped stop was rounded one tick further away. For prices with a ₹0.05 tick (₹250 to ₹1,000) that broke the 2.5% check, and the pick was dropped as "stop too close". The capped stop now rounds toward the price, and the reject message names the bound that failed.

Smaller fixes:
- The price-skip count no longer counts expensive stocks that would never have been picked.
- The decision list always includes every stock that was traded.

Re-run with the fixes (60 sessions, ₹50,000, adaptive off):

| Universe | Trades | Won | Net | Per trade | Profit factor | Worst drop |
|---|---|---|---|---|---|---|
| NIFTY 50 | 44 | 64% | +₹2,490 (+5.0%) | +37 bps (95% interval +4 to +69) | 2.26 | 1.3% |
| NIFTY Next 50 | 31 | 65% | +₹1,005 (+2.0%) | +23 bps (−24 to +70) | 1.48 | 1.9% |

Screen changes, following a UX review written for a beginner trader:
- **One chart card** with three views. "Price & trades" shows 5-minute candles, volume, VWAP, the 09:15-09:45 range, the 10:20 decision line, stops, and a labelled ▲ BUY / ▼ SELL marker for every entry and exit, with a hover readout. "Account value" shows the equity line, and "Market" shows the average move and breadth. Day and stock pickers sit above the chart. Clicking a trade row opens that stock on the chart.
- **Plain-words trade steps** under the chart, for example "SELL 55 × ITC at ₹299.00 (a short sale: you sell first and buy back later, so it pays if the price falls)", followed by the stop, the buy-back and the result after charges.
- **Clearer layout.** Trades are labelled BUY ↑ or SELL FIRST ↓. Exit types are written as words. The card order is chart, trades, why, sessions, rules. The scorecard, algo table, backtest, research and radar sit in one "Under the hood" fold.
- **Plainer labels.** "₹ won per ₹1 lost" replaces profit factor, and "no losing trade yet" replaces ∞. "Gain vs risk" replaces R. The status is shown as a stepper. Session money is formatted in rupees, with the reason a day had no trade. The update note can be dismissed. Reset is renamed "Start fresh", with a warning on the ₹5,000 option. Columns are hidden on phones. Market chart colours follow the theme.
