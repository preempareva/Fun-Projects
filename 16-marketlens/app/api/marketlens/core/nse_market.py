"""NSE trading calendar and price rules: holidays, market hours, tick sizes and intraday charges.

Ported from india-day-trader-skill (MIT, https://github.com/niftytrader36/india-day-trader-skill),
itself a port of Jake Schincariol's day-trader-skill (MIT). Pure functions: no network, no database.

The holiday list is NSE's published Capital Market list for 2026. Dates outside the years listed
here are treated as trading days on weekdays, and every answer says when the list does not cover
the date, so a missing year is never mistaken for "no holidays".
"""
from datetime import date, datetime, time, timedelta
from decimal import ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP, Decimal

from .sample import IST

# NSE trading holidays, Capital Market segment (NSE holiday list, read 2026-10-23 by the source pack).
NSE_HOLIDAYS: dict[str, str] = {
    "2026-01-15": "Municipal Corporation Election - Maharashtra",
    "2026-01-26": "Republic Day",
    "2026-02-15": "Mahashivratri",
    "2026-03-03": "Holi",
    "2026-03-21": "Id-Ul-Fitr (Ramadan Eid)",
    "2026-03-26": "Shri Ram Navami",
    "2026-03-31": "Shri Mahavir Jayanti",
    "2026-04-03": "Good Friday",
    "2026-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
    "2026-05-01": "Maharashtra Day",
    "2026-05-28": "Bakri Id",
    "2026-06-26": "Muharram",
    "2026-08-15": "Independence Day",
    "2026-09-14": "Ganesh Chaturthi",
    "2026-10-02": "Mahatma Gandhi Jayanti",
    "2026-10-20": "Dussehra",
    "2026-11-08": "Diwali Laxmi Pujan",
    "2026-11-10": "Diwali-Balipratipada",
    "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev",
    "2026-12-25": "Christmas",
}
COVERED_YEARS = {2026}
MUHURAT: dict[str, str] = {"2026-11-08": "Diwali Laxmi Pujan (a short evening Muhurat session is held; times are announced by NSE)"}

PRE_OPEN = time(9, 0)
OPEN = time(9, 15)
CLOSE = time(15, 30)


def holiday_name(d: date) -> str | None:
    return NSE_HOLIDAYS.get(d.isoformat())


def covered(d: date) -> bool:
    """True when the built-in holiday list includes this date's year."""
    return d.year in COVERED_YEARS


def is_trading_day(d: date) -> bool:
    return d.weekday() < 5 and holiday_name(d) is None


def previous_trading_day(d: date) -> date:
    """The last trading day strictly before d."""
    d -= timedelta(days=1)
    while not is_trading_day(d):
        d -= timedelta(days=1)
    return d


def next_trading_day(d: date) -> date:
    """The first trading day strictly after d."""
    d += timedelta(days=1)
    while not is_trading_day(d):
        d += timedelta(days=1)
    return d


def last_complete_trading_day(now: datetime | None = None) -> date:
    """The latest day whose daily bar is final: today after 16:00 IST on a trading day, else the trading day before."""
    now = (now or datetime.now(IST)).astimezone(IST)
    today = now.date()
    if is_trading_day(today) and now.time() >= time(16, 0):
        return today
    return previous_trading_day(today)


def trading_days_between(a: date, b: date) -> int:
    """Trading days after a, up to and including b (0 when b <= a)."""
    n, d = 0, a
    while d < b:
        d += timedelta(days=1)
        n += is_trading_day(d)
    return n


def market_status(now: datetime | None = None) -> dict:
    """Is NSE's cash market open right now, and when does it next open? All times IST."""
    now = (now or datetime.now(IST)).astimezone(IST)
    today, t = now.date(), now.time()
    name = holiday_name(today)
    if today.weekday() >= 5:
        state, label = "weekend", "Closed for the weekend"
    elif name:
        state, label = "holiday", f"Closed today: {name}"
    elif t < PRE_OPEN:
        state, label = "closed", "Not open yet: pre-open starts 09:00 IST"
    elif t < OPEN:
        state, label = "pre-open", "Pre-open session (09:00 to 09:15 IST)"
    elif t < CLOSE:
        state, label = "open", "Open until 15:30 IST"
    else:
        state, label = "closed", "Closed for the day (15:30 IST)"
    if state == "open" or state == "pre-open":
        nxt = today if state == "pre-open" else next_trading_day(today)
    elif state == "closed" and t < PRE_OPEN:
        nxt = today
    else:
        nxt = next_trading_day(today)
    upcoming = [{"date": k, "name": v} for k, v in sorted(NSE_HOLIDAYS.items()) if k > today.isoformat()][:3]
    note = "" if covered(today) and covered(nxt) else f"NSE's holiday list for {nxt.year} is not built in yet, so only weekends are skipped for that year."
    return {"state": state, "open": state == "open", "label": label, "now": now.isoformat(timespec="minutes"),
            "next_open": datetime.combine(nxt, OPEN, IST).isoformat(timespec="minutes"),
            "next_open_label": ("today" if nxt == today else nxt.strftime("%a %d %b")) + " at 09:15 IST",
            "holiday": name, "muhurat": MUHURAT.get(today.isoformat()), "upcoming_holidays": upcoming,
            "last_complete_day": last_complete_trading_day(now).isoformat(), "note": note,
            "source": "NSE holiday list (Capital Market) built into MarketLens"}


# ---------------------------------------------------------------- ticks

def tick_size(price: float) -> float:
    """NSE equity tick size by price band (in force from 15 Apr 2025; NSE reviews it monthly)."""
    p = Decimal(str(price))
    for limit, tick in ((250, "0.01"), (1000, "0.05"), (5000, "0.10"), (10000, "0.50"), (20000, "1.00")):
        if p < limit:
            return float(tick)
    return 5.0


def round_to_tick(price: float, mode: str = "nearest") -> float:
    """Round to the NSE tick for that price: 'down', 'up' or 'nearest' (half up). Exact, in Decimal."""
    if mode not in ("down", "up", "nearest"):
        raise ValueError("mode must be down, up or nearest")
    p = Decimal(str(price))
    t = Decimal(str(tick_size(price)))
    rounding = {"down": ROUND_FLOOR, "up": ROUND_CEILING, "nearest": ROUND_HALF_UP}[mode]
    out = (p / t).quantize(Decimal("1"), rounding=rounding) * t
    if mode == "down" and out > 0 and Decimal(str(tick_size(float(out)))) != t:  # crossed into a finer band
        t2 = Decimal(str(tick_size(float(out))))
        out = (p / t2).quantize(Decimal("1"), rounding=ROUND_FLOOR) * t2
    return float(out.quantize(Decimal("0.01")))


def on_tick(price: float) -> bool:
    return abs(round_to_tick(price) - price) < 1e-9


# ---------------------------------------------------------------- intraday (MIS) charges, as a costs preset

# For costs.trade_costs: Zerodha's intraday list as of 2026-10 (check your broker's): brokerage 0.03% capped at
# ₹20 per order, STT 0.025% on the sell only, NSE exchange 0.00297%, SEBI ₹10 a crore, stamp duty 0.003% on the
# buy, GST 18% on brokerage + exchange + SEBI.
INTRADAY_COSTS = {"brokerage_pct": 0.03, "brokerage_max": 20.0, "stt_pct": 0.025, "stt_side": "sell", "exchange_pct": 0.00297,
                  "sebi_per_crore": 10.0, "stamp_buy_pct": 0.003, "gst_pct": 18.0}
