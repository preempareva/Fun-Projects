"""A demo account filled with SAMPLE data, so every screen has something to show.

    uv run --project api python -m marketlens.sample        # creates demo@marketlens.example / sample-pass-1
The demo account uses SAMPLE prices (data mode "sample"); switch it to live in Settings.
"""
import math
import sys
from datetime import timedelta

from sqlalchemy import text

from .context import Ctx
from .core.sample import sample_bars, today_ist
from .db import new_session
from .modules import auth as AU
from .modules import paper as P
from .modules import portfolio as PF
from .modules import research as RS
from .modules import strategies as ST

DEMO_EMAIL, DEMO_PASSWORD = "demo@marketlens.example", "sample-pass-1"

HOLDINGS = [("RELIANCE", 300, 40), ("TCS", 220, 35), ("HDFCBANK", 180, 60), ("INFY", 150, 30), ("ITC", 120, 250),
            ("BHARTIARTL", 160, 40), ("SUNPHARMA", 90, 30), ("SBIN", 70, 50)]


def load(ctx: Ctx) -> None:
    # starting cash covers the sample buys with about 20% left over, whatever the sample prices are on the day
    cost = sum(sample_bars(sym)[-days_ago]["c"] * qty for sym, days_ago, qty in HOLDINGS)
    cash = math.ceil(cost * 1.2 / 50000) * 50000
    AU.update_settings(ctx, {"data_mode": "sample", "start_cash": cash, "capital": cash, "risk_pct": 1})
    for sym, days_ago, qty in HOLDINGS:
        b = sample_bars(sym)[-days_ago]
        PF.add_txn(ctx, b["d"], sym, "buy", qty, b["c"])
    b = sample_bars("INFY")[-10]
    PF.add_txn(ctx, b["d"], "INFY", "sell", 10, b["c"], note="Trimmed after results")
    for sym in ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "BHARTIARTL", "LT", "SBIN", "TITAN"]:
        RS.watch(ctx, sym)
    last = sample_bars("ICICIBANK")[-1]["c"]
    RS.add_alert(ctx, "ICICIBANK", "above", round(last * 1.05))
    RS.add_alert(ctx, "TCS", "move", 2)
    RS.add_alert(ctx, "SBIN", "rsi_below", 35)
    t = today_ist()
    RS.save_thesis(ctx, "HDFCBANK", "Steady compounding lender", "Large, low-cost deposit base; loan growth in the mid teens.",
                   "Margins could stay squeezed after the merger.",
                   [{"text": "Return on equity stays above 12%", "metric": "roe_pct", "op": ">=", "value": 12},
                    {"text": "Debt is not a concern for a bank here", "metric": None}], t + timedelta(days=60))
    th = RS.save_thesis(ctx, "TCS", "IT spending recovers", "Deal wins pick up as clients restart projects.", "Clients keep cutting discretionary spend.",
                        [{"text": "Revenue grows at least 8% a year", "metric": "revenue_growth_yoy", "op": ">=", "value": 8},
                         {"text": "Price holds above its 200-day average", "metric": "above_sma200", "op": ">=", "value": 0}], t - timedelta(days=5))
    RS.add_evidence(ctx, th.id, "Two large deal wins announced (SAMPLE note)", "supports")
    st = ST.create(ctx, "20-day breakout", "ICICIBANK", template="breakout", params={"entry_days": 20, "exit_days": 10})
    ST.run(ctx, st.id)
    ST.move(ctx, st.id, "Tested")
    ST.move(ctx, st.id, "Paper")
    ST.create(ctx, "Trend follower", "INFY", template="ma_cross", params={"fast": 20, "slow": 50})
    P.place(ctx, "sample-lt-1", "LT", "buy", 20)
    PF.save_plan(ctx, "SUNPHARMA", round(sample_bars("SUNPHARMA")[-1]["c"], 2), round(sample_bars("SUNPHARMA")[-1]["c"] * 0.94, 2),
                 round(sample_bars("SUNPHARMA")[-1]["c"] * 1.15, 2), None, None, "Wait for a pullback to the 50-day average.")
    PF.add_journal(ctx, t - timedelta(days=3), "Sold part of INFY too early", "Sold 10 shares the day after results without a plan.",
                   "Write the exit plan before buying.", "INFY")


def create_demo() -> int:
    db = new_session()
    try:
        if db.execute(text("select email_taken(:e)"), {"e": DEMO_EMAIL}).scalar():
            print(f"{DEMO_EMAIL} already exists")
            return 0
        u = AU.signup(db, "Demo investor", DEMO_EMAIL, DEMO_PASSWORD, data_mode="sample")
        load(Ctx(db=db, user_id=u.id, user_name=u.name))
        db.commit()
        print(f"created {DEMO_EMAIL} / {DEMO_PASSWORD} with SAMPLE data")
        return u.id
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(0 if create_demo() is not None else 1)
