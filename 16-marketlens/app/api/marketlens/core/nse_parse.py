# Ported from india-day-trader-skill (MIT, https://github.com/niftytrader36/india-day-trader-skill),
# itself a port of Jake Schincariol's day-trader-skill (MIT).
# Sources: india-news/news.py, india-insiders/insiders.py, india-analyst/results.py, india-scanner/scan.py.
# Only the parsing is kept here; the CLI, printing and state-file code is dropped.
"""Parsers for NSE and Google News data: pure functions, no network, no database.

Every function takes the raw response (bytes, text or decoded JSON) and returns plain dicts and
lists. Values are JSON-friendly except dates (`date`) and times (timezone-aware `datetime` in IST).
Every item that stands for a news item, filing or deal carries a stable `key` (a sha1 of the
source and the source's own id or URL) so the app can de-duplicate across fetches.

Empty input gives an empty result; input that is clearly not the expected document raises
ValueError with a plain-English message.

What the data is: PUBLIC disclosures (NSE corporate announcements, SEBI PIT insider-trading
disclosures, NSE bulk and block deal reports, quarterly results XBRL) and news headlines. Headlines
are leads, not facts, and nothing here is advice.
"""
from __future__ import annotations

import csv
import email.utils
import hashlib
import io
import json
import re
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from typing import Any

from .sample import IST

# ---------------------------------------------------------------- tags (india-news)

# NSE announcement subjects (the "desc" field) -> tags. Checked against subject + text.
ANN_TAGS = [
    ("results", r"financial result|integrated filing.{0,3}financ|results? update|limited review"),
    ("board meeting", r"board meeting|outcome of (?:the )?board"),
    ("dividend/bonus/split", r"\bdividend\b|\bbonus\b|sub-?division|stock split|split of|record date|book closure"),
    ("buyback", r"\bbuy-?back\b"),
    ("deal", r"acquisition|amalgamation|merger|demerger|scheme of arrangement|sale or disposal|"
             r"divest|disinvest|joint venture|restructuring|\bstake\b|binding agreement"),
    ("rating", r"credit rating|\bCRISIL\b|\bICRA\b|\bCARE Ratings\b|India Ratings"),
    ("management", r"change in director|appointment|resignation|cessation|\bKMP\b|key managerial|"
                   r"change in management|managing director|\bCEO\b|\bCFO\b|company secretary|auditor"),
    ("regulatory", r"action\(s\) taken or orders passed|\bSEBI\b.{0,40}(?:order|notice|penalt)|"
                   r"show cause|penalt|\border(?:s)? passed\b|\bNCLT\b|\bCCI\b|regulator|GST demand|tax demand"),
    ("capital", r"allotment|preferential|\bQIP\b|rights issue|debenture|\bNCD\b|fund rais|"
                r"initial public offer|\bIPO\b|\bESOP|\bESOS|warrants"),
    ("insider/SAST", r"insider trading|takeover|\bSAST\b|regulation 31|\bpledge|encumbrance"),
    ("clarification", r"news verification|clarification"),
    ("meeting/call", r"analysts?/institutional|con\.? call|earnings call|investor meet|investor presentation"),
    ("risk", r"\bdefault\b|insolvency|\bIBC\b|\bfraud\b|forensic|\braid\b|search and seizure|"
             r"winding up|delay in (?:payment|servicing)|suspension"),
]
# A filing with one of these tags is the kind that gaps a stock.
IMPORTANT_TAGS = {"results", "dividend/bonus/split", "buyback", "deal", "rating", "regulatory", "risk"}
ROUTINE = re.compile(r"loss of share certificate|duplicate share|copy of newspaper|newspaper publication|"
                     r"trading window|certificate under sebi|declaration of nav|"
                     r"compliance certificate|reg\.? ?74", re.I)

# Headline keywords -> tags (case-sensitive, as in the pack).
KEYWORDS = [
    ("results", r"\bQ[1-4]\b|\bresults?\b|\bearnings\b|\bnet profit\b|\bprofit (?:rises|falls|jumps|drops|up|down)|"
                r"\brevenue\b|\bPAT\b|\bEBITDA\b|\bguidance\b"),
    ("analyst", r"\bupgrade[sd]?\b|\bdowngrade[sd]?\b|target price|price target|\bbuy rating\b|\bsell rating\b|"
                r"\boverweight\b|\bunderweight\b|\boutperform\b|\bbrokerage[s]?\b|\bJefferies\b|\bCLSA\b|"
                r"\bMorgan Stanley\b|\bGoldman\b|\bBernstein\b|\bMacquarie\b|\bNomura\b"),
    ("deal", r"\bacqui(?:re|res|red|sition)\b|\bmerger\b|\bdemerger\b|\btakeover\b|\bdeal\b|\bstake\b|\bbuyout\b"),
    ("dividend/bonus/split", r"\bdividend\b|\bbonus\b|\bstock split\b|\bsplit\b|\brecord date\b|\bbuy-?back\b"),
    ("rating", r"\bcredit rating\b|\bCRISIL\b|\bICRA\b|\bMoody['’]?s\b|\bFitch\b|\bS&P\b"),
    ("management", r"\bCEO\b|\bCFO\b|\bMD\b|\bchairman\b|\bresign|\bsteps down\b|\bappoint|\bsuccession\b"),
    ("regulatory", r"\bSEBI\b|\bNCLT\b|\bCCI\b|\bpenalty\b|\bshow[- ]cause\b|\bprobe\b|\binvestigation\b|"
                   r"\b[Cc]ourt\b|\b[Tt]ribunal\b|\bED\b|\b[Ii]ncome [Tt]ax\b|\bGST\b|\bban\b"),
    ("block/bulk deal", r"\bblock deal\b|\bbulk deal\b|\bOFS\b|\boffer for sale\b|\bstake sale\b|\bpromoters? (?:sell|buy)"),
    ("capital", r"\bIPO\b|\bQIP\b|\brights issue\b|\bfund ?rais|\bNCD\b|\bpreferential\b"),
    ("risk", r"\bdefault\b|\binsolvency\b|\bfraud\b|\braid\b|\bpledge\b|\bleak(?:ed|s)?\b|\bdowngrade\b"),
    ("circuit", r"\bupper circuit\b|\blower circuit\b|\bcircuit\b|\btrading halt\b|\bsuspen"),
    ("macro", r"\bRBI\b|\brepo rate\b|\bMPC\b|\binflation\b|\bCPI\b|\bGDP\b|\bFIIs?\b|\bFPIs?\b|\bDIIs?\b|"
              r"\brupee\b|\bcrude\b|\bSensex\b|\bNifty\b|\btariffs?\b|\bbudget\b"),
]

# The app shows one tag per item. The pack's finer labels fold into this set; the rest are "other".
TAGS = ("results", "board meeting", "dividend/bonus/split", "deal", "rating", "management",
        "regulatory", "block/bulk deal", "macro", "other")
_FOLD = {"buyback": "dividend/bonus/split", "analyst": "rating", "risk": "regulatory"}


def item_tags(title: str, category: str | None = None) -> list[str]:
    """Every pack label that matches. With a category (an NSE announcement subject) the
    announcement rules run on subject + text; without one (a headline) the keyword rules run."""
    title = title or ""
    if category:
        hay = "%s %s" % (category, title)
        return [label for label, rx in ANN_TAGS if re.search(rx, hay, re.I)]
    return [label for label, rx in KEYWORDS if re.search(rx, title)]


def tag_item(title: str, category: str | None = None) -> str:
    """One tag from TAGS: the first pack label that maps into the app's set, else "other".
    "block/bulk deal" is the more specific of the two deal labels, so it wins over "deal"."""
    for label in item_tags(title, category):
        label = _FOLD.get(label, label)
        if label == "deal" and "block/bulk deal" in item_tags(title, category):
            return "block/bulk deal"
        if label in TAGS:
            return label
    return "other"


# ---------------------------------------------------------------- helpers

def _key(*parts: Any) -> str:
    return hashlib.sha1("|".join(str(p) for p in parts).encode("utf-8")).hexdigest()


def _json(payload: Any, what: str) -> Any:
    """bytes / str -> decoded JSON; already-decoded data passes through. None / b"" -> None."""
    if payload is None:
        return None
    if isinstance(payload, (bytes, bytearray)):
        payload = bytes(payload).decode("utf-8-sig", "replace")
    if isinstance(payload, str):
        if not payload.strip():
            return None
        try:
            return json.loads(payload)
        except ValueError:
            raise ValueError("%s is not JSON (NSE may have sent a web page instead of data)" % what) from None
    return payload


def _text_of(payload: Any) -> str:
    if payload is None:
        return ""
    if isinstance(payload, (bytes, bytearray)):
        return bytes(payload).decode("utf-8-sig", "replace")
    return str(payload).lstrip("﻿")


def _xml(data: Any, what: str) -> ET.Element | None:
    if data is None or (isinstance(data, (bytes, bytearray, str)) and not data.strip()):
        return None
    try:
        return ET.fromstring(data)
    except ET.ParseError as exc:
        raise ValueError("%s is not valid XML: %s" % (what, exc)) from None


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _child_text(el: ET.Element, name: str) -> str:
    for c in el.iter():
        if _local(c.tag) == name:
            return (c.text or "").strip()
    return ""


def clean(text: str | None) -> str:
    text = re.sub(r"<[^>]+>", " ", text or "")
    return re.sub(r"\s+", " ", text.replace("''", "'")).strip()


def short_name(name: str | None) -> str:
    """'Reliance Industries Limited' -> 'Reliance Industries' (for searches and mentions)."""
    n = re.sub(r"\s+", " ", (name or "")).strip()
    n = re.sub(r"(?i)[\s,.]+(?:limited|ltd\.?)$", "", n)
    return n.strip()


def parse_time(value: str | None) -> datetime | None:
    """RFC 822 (RSS), ISO 8601 or NSE's "21-Oct-2026 22:44:39" (IST) -> aware IST datetime, or None."""
    value = (value or "").strip()
    if not value:
        return None
    for fmt in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(value.title() if "%b" in fmt else value, fmt).replace(tzinfo=IST)
        except ValueError:
            pass
    d = None
    if re.match(r"^[A-Z][a-z]{2}, ", value) or re.search(r"\b(GMT|UT|[+-]\d{4})$", value):
        try:
            d = email.utils.parsedate_to_datetime(value)
        except (TypeError, ValueError, IndexError):
            d = None
    if d is None:
        try:
            d = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(IST)


def parse_date(text: str | None) -> date | None:
    """'13-Feb-2026', '22-OCT-2026', '13-02-2026', '2026-02-13' or '18-Feb-2026 19:06' -> date."""
    s = (text or "").strip()
    if not s or s in ("-", "NA", "Nil"):
        return None
    s = s.split()[0]
    for fmt in ("%d-%b-%Y", "%d-%m-%Y", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            return datetime.strptime(s.title() if "%b" in fmt else s, fmt).date()
        except ValueError:
            pass
    return None


def _num(text: Any) -> int | float | None:
    s = str(text if text is not None else "").replace(",", "").strip()
    if s in ("", "-", "NA", "Nil", "None"):
        return None
    try:
        v = float(s)
    except ValueError:
        return None
    return int(v) if v == int(v) else v


# ---------------------------------------------------------------- news (india-news)

NSE_ANN_PAGE = "https://www.nseindia.com/companies-listing/corporate-filings-announcements"


def parse_announcements(payload: Any, symbol: str) -> list[dict]:
    """NSE corporate-announcements JSON -> items, newest first (as NSE sends them).

    Item: {key, symbol, published_at, title, tag, url, source, subject, summary, company,
    tags, routine, important}. `routine` marks paperwork (lost share certificates, newspaper
    copies, trading window); `important` marks the kind of filing that gaps a stock.
    """
    rows = _json(payload, "NSE announcements for %s" % symbol)
    if rows is None:
        return []
    if isinstance(rows, dict):
        rows = rows.get("data") or []
    if not isinstance(rows, list):
        raise ValueError("NSE announcements for %s are not a list of filings" % symbol)
    out = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        subject = clean(r.get("desc"))
        text = clean(r.get("attchmntText"))
        link = (r.get("attchmntFile") or "").strip()
        if link in ("-", "null"):
            link = ""
        sym = (r.get("symbol") or symbol or "").upper()
        seq = r.get("seq_id") or _key(sym, r.get("an_dt"), subject)[:12]
        company = short_name(r.get("sm_name")) or None
        tags = item_tags(text, subject)
        title = "%s: %s" % (company or sym, subject or "announcement")
        if text and text.lower() not in subject.lower():
            snippet = text if len(text) <= 160 else text[:157].rstrip() + "..."
            title += " - " + snippet
        routine = bool(ROUTINE.search(subject + " " + text))
        out.append({
            "key": _key("nse-ann", seq),
            "symbol": sym,
            "published_at": parse_time(r.get("an_dt") or r.get("sort_date")),
            "title": title,
            "tag": tag_item(text, subject or "announcement"),
            "url": link or NSE_ANN_PAGE,
            "source": "NSE announcement",
            "subject": subject,
            "summary": text,
            "company": company,
            "tags": tags,
            "routine": routine,
            "important": bool(set(tags) & IMPORTANT_TAGS) and not routine,
        })
    return out


def parse_google_news(xml_bytes: Any, symbol: str) -> list[dict]:
    """Google News RSS -> items {key, symbol, published_at, title, tag, url, source, publisher}.
    Titles end in " - Publisher"; that suffix is moved into `publisher` / `source`."""
    root = _xml(xml_bytes, "Google News feed for %s" % symbol)
    if root is None:
        return []
    out = []
    for it in root.iter("item"):
        title = clean(_child_text(it, "title"))
        publisher = _child_text(it, "source")
        if publisher and title.endswith(" - " + publisher):
            title = title[:-(len(publisher) + 3)].rstrip()
        link = _child_text(it, "link")
        guid = _child_text(it, "guid") or link
        out.append({
            "key": _key("gnews", guid),
            "symbol": (symbol or "").upper(),
            "published_at": parse_time(_child_text(it, "pubDate")),
            "title": title,
            "tag": tag_item(title),
            "url": link,
            "source": "Google News: %s" % (publisher or "unknown publisher"),
            "publisher": publisher or None,
            "tags": item_tags(title),
        })
    return out


# ---------------------------------------------------------------- insiders (india-insiders)

# NSE trading holidays 2026 (CM segment), for counting trading days between trade and disclosure.
HOLIDAYS_2026 = {
    "2026-01-15", "2026-01-26", "2026-02-15", "2026-03-03", "2026-03-21", "2026-03-26",
    "2026-03-31", "2026-04-03", "2026-04-14", "2026-05-01", "2026-05-28", "2026-06-26",
    "2026-08-15", "2026-09-14", "2026-10-02", "2026-10-20", "2026-11-08", "2026-11-10",
    "2026-11-24", "2026-12-25",
}
LATE_TRADING_DAYS = 4  # 2 days insider -> company (PIT Reg 7(2)), 2 days company -> exchange


def trading_days_between(start: date, end: date, holidays: set[str] = HOLIDAYS_2026) -> int:
    """Trading days after `start` up to and including `end` (weekends and known NSE holidays
    skipped). Same day = 0."""
    if end <= start:
        return 0
    n, d = 0, start
    while d < end:
        d += timedelta(days=1)
        if d.weekday() < 5 and d.isoformat() not in holidays:
            n += 1
    return n


def _pit_action(txn: str | None, mode: str | None) -> str:
    """The pack's reading of tdpTransactionType + acqMode (buy, sell, pledge created/invoked/revoked)."""
    t, m = (txn or "").lower(), (mode or "").lower()
    if "pledge" in t or "pledge" in m or "revok" in m:
        if "revok" in t or "revok" in m:
            return "pledge revoked"
        if "creation" in m:
            return "pledge created"
        if "invoc" in m or "invoke" in t:
            return "pledge invoked"
        return "pledge"
    if t.startswith("buy"):
        return "buy"
    if t.startswith("sell"):
        return "sell"
    return t or "?"


def _pit_mode(mode: str | None) -> str:
    m = (mode or "").lower()
    if "esop" in m or "esos" in m:
        return "ESOP"
    if m.startswith("market"):
        return "market"
    if "off market" in m or "off-market" in m:
        return "off-market"
    if "gift" in m:
        return "gift"
    if "pledge" in m or "revok" in m:
        return "pledge"
    if "inter" in m and "se" in m:
        return "inter-se transfer"
    if m == "others":
        return "other"
    return m or "?"


def _pit_category(text: str | None) -> str:
    c = (text or "").lower()
    if "promoter group" in c:
        return "promoter group"
    if "promoter" in c:
        return "promoter"
    if "director" in c:
        return "director"
    if "key managerial" in c or re.search(r"\bkmp\b", c):
        return "KMP"
    if "relative" in c:
        return "relative"
    if "employee" in c or "designated" in c:
        return "employee"
    return "other"


def parse_insider_trades(payload: Any, symbol: str | None = None) -> list[dict]:
    """NSE corporates-pit JSON (SEBI PIT disclosures) -> rows, newest disclosure first.

    Row: {key, symbol, company, person, category, category_raw, action, action_detail, shares,
    value_inr, avg_price, before_pct, after_pct, before_shares, after_shares, mode, mode_raw,
    trade_from, trade_to, disclosed_at, delay_days, delay_trading_days, late, security, xbrl_url}.
    action is "buy" | "sell" | "pledge" | "revoke" | "other". value_inr is None when filed as 0
    (gifts, pledges, off-market moves). With `symbol`, rows for other symbols are dropped.
    """
    doc = _json(payload, "SEBI PIT disclosures")
    if doc is None:
        return []
    if isinstance(doc, list):
        doc = {"data": doc}
    if not isinstance(doc, dict) or "data" not in doc:
        raise ValueError("this does not look like an NSE corporates-pit (insider trading) response")
    want = (symbol or "").upper()
    out = []
    for raw in doc.get("data") or []:
        if not isinstance(raw, dict):
            continue
        sym = (raw.get("symbol") or want).upper()
        if want and sym != want:
            continue
        trade_from = parse_date(raw.get("acqfromDt"))
        trade_to = parse_date(raw.get("acqtoDt")) or trade_from
        disclosed_at = parse_time(raw.get("date"))
        disclosed = disclosed_at.date() if disclosed_at else parse_date(raw.get("date"))
        detail = _pit_action(raw.get("tdpTransactionType"), raw.get("acqMode"))
        if detail in ("buy", "sell"):
            action = detail
        elif detail == "pledge revoked":
            action = "revoke"
        elif detail.startswith("pledge"):
            action = "pledge"
        else:
            action = "other"
        shares = _num(raw.get("secAcq"))
        value = _num(raw.get("secVal")) or None  # 0 means "no price" for gifts and pledges
        delay = tdelay = None
        late = False
        if trade_to and disclosed:
            delay = (disclosed - trade_to).days
            tdelay = trading_days_between(trade_to, disclosed)
            late = tdelay > LATE_TRADING_DAYS
        ident = raw.get("did") or "%s-%s" % (raw.get("pid"), raw.get("acqName"))
        out.append({
            "key": _key("sebi-pit", ident),
            "symbol": sym,
            "company": raw.get("company"),
            "person": " ".join((raw.get("acqName") or "").split()),
            "category": _pit_category(raw.get("personCategory")),
            "category_raw": raw.get("personCategory"),
            "action": action,
            "action_detail": detail,
            "shares": shares,
            "value_inr": value,
            "avg_price": round(value / shares, 2) if shares and value else None,
            "before_shares": _num(raw.get("befAcqSharesNo")),
            "before_pct": _num(raw.get("befAcqSharesPer")),
            "after_shares": _num(raw.get("afterAcqSharesNo")),
            "after_pct": _num(raw.get("afterAcqSharesPer")),
            "mode": _pit_mode(raw.get("acqMode")),
            "mode_raw": raw.get("acqMode"),
            "security": raw.get("secType"),
            "trade_from": trade_from,
            "trade_to": trade_to,
            "disclosed_at": disclosed_at,
            "delay_days": delay,
            "delay_trading_days": tdelay,
            "late": late,
            "xbrl_url": raw.get("xbrl") or None,
        })
    out.sort(key=lambda r: (r["disclosed_at"] or datetime.min.replace(tzinfo=IST), r["key"]), reverse=True)
    return out


def _deal(kind: str, d: Any, symbol: Any, name: Any, client: Any, side: Any, qty: Any, price: Any,
          remarks: Any = None) -> dict:
    qty, price = _num(qty), _num(price)
    day = parse_date(str(d) if d is not None else None)
    client = " ".join(str(client or "").split())
    symbol = str(symbol or "").strip().upper()
    side_raw = str(side or "").strip().upper()
    ident = "%s:%s|%s|%s|%s|%s|%s" % (kind, day.isoformat() if day else None, symbol, client, side_raw, qty, price)
    return {
        "key": _key("nse-deal", ident),
        "symbol": symbol,
        "d": day,
        "client": client,
        "side": {"BUY": "buy", "SELL": "sell"}.get(side_raw, side_raw.lower()),
        "qty": qty,
        "price": float(price) if price is not None else None,
        "value_inr": round(qty * price, 2) if qty is not None and price is not None else None,
        "kind": kind,
        "security": str(name or "").strip(),
        "remarks": remarks if remarks not in ("-", "", None) else None,
    }


def _mark_churn(rows: list[dict]) -> list[dict]:
    """A client that bought AND sold the same stock on the same day is trading, not building a
    position: `same_day_both_sides` flags both rows."""
    sides: dict[tuple, set] = {}
    for r in rows:
        sides.setdefault((r["kind"], r["d"], r["symbol"], r["client"]), set()).add(r["side"])
    for r in rows:
        r["same_day_both_sides"] = sides[(r["kind"], r["d"], r["symbol"], r["client"])] >= {"buy", "sell"}
    return rows


def parse_deals(payload: Any, kind: str) -> list[dict]:
    """NSE bulk or block deals -> rows {key, symbol, d, client, side, qty, price, kind, value_inr,
    security, remarks, same_day_both_sides}.

    Reads either format the pack reads: the nsearchives bulk.csv / block.csv text (the last
    trading day), or the historicalOR/bulk-block-short-deals JSON (a dict with "data").
    """
    if kind not in ("bulk", "block"):
        raise ValueError('deal kind must be "bulk" or "block", not %r' % (kind,))
    if isinstance(payload, (dict, list)):
        doc = payload
    else:
        text = _text_of(payload)
        if not text.strip():
            return []
        if text.lstrip()[:1] in ("{", "["):
            doc = _json(text, "NSE %s deals" % kind)
        else:
            return _mark_churn(_parse_deals_csv(text, kind))
    if isinstance(doc, list):
        doc = {"data": doc}
    if not isinstance(doc, dict) or "data" not in doc:
        raise ValueError("this does not look like an NSE historical %s deals response" % kind)
    rows = [_deal(kind, r.get("BD_DT_DATE"), r.get("BD_SYMBOL"), r.get("BD_SCRIP_NAME"),
                  r.get("BD_CLIENT_NAME"), r.get("BD_BUY_SELL"), r.get("BD_QTY_TRD"),
                  r.get("BD_TP_WATP"), r.get("BD_REMARKS"))
            for r in doc.get("data") or [] if isinstance(r, dict) and r.get("BD_SYMBOL")]
    return _mark_churn(rows)


def _parse_deals_csv(text: str, kind: str) -> list[dict]:
    reader = csv.DictReader(io.StringIO(text))
    need = {"Date", "Symbol", "Client Name", "Buy/Sell", "Quantity Traded"}
    if not reader.fieldnames or not need <= {f.strip() for f in reader.fieldnames}:
        raise ValueError("%s.csv does not have the expected columns (NSE may have sent a web page)" % kind)
    out = []
    for raw in reader:
        r = {(k or "").strip(): (v or "").strip() for k, v in raw.items() if isinstance(v, str) or v is None}
        if not r.get("Symbol"):
            continue
        out.append(_deal(kind, r.get("Date"), r.get("Symbol"), r.get("Security Name"),
                         r.get("Client Name"), r.get("Buy/Sell"), r.get("Quantity Traded"),
                         r.get("Trade Price / Wght. Avg. Price"), r.get("Remarks")))
    return out


# ---------------------------------------------------------------- price bands (india-scanner)

T2T = ("BE", "BZ")  # trade-to-trade series: delivery only, no intraday


def parse_band(text: Any) -> float | None:
    """'20' -> 20.0, 'No Band' / '' -> None."""
    try:
        return float(str(text).strip())
    except (TypeError, ValueError):
        return None


def parse_sec_list(csv_text: Any) -> dict[str, dict]:
    """NSE's sec_list.csv -> {SYMBOL: {series, band_pct, note}} for series EQ, BE and BZ.

    band_pct is the price band in % (2, 5, 10, 20), None for "No Band" (mostly F&O stocks, which
    have dynamic limits instead). When a symbol has an EQ row and a BE/BZ row, EQ wins. note holds
    NSE's remark (e.g. "GSM STAGE - 0") and says when the series is trade-to-trade.
    """
    text = _text_of(csv_text)
    if not text.strip():
        return {}
    rd = csv.reader(io.StringIO(text))
    hdr = [h.strip() for h in next(rd, [])]
    if "Symbol" not in hdr or "Band" not in hdr:
        raise ValueError("this is not NSE's sec_list.csv (NSE may have sent a web page)")
    rows = [{h: (v or "").strip() for h, v in zip(hdr, r)} for r in rd if r and any(x.strip() for x in r)]
    out: dict[str, dict] = {}
    for r in sorted(rows, key=lambda r: r.get("Series", "").upper() == "EQ"):  # EQ last, so it wins
        sym, series = r["Symbol"].upper(), r.get("Series", "").upper()
        if not sym or series not in ("EQ",) + T2T:
            continue
        notes = []
        remark = r.get("Remarks", "")
        if remark and remark not in ("-", "NA"):
            notes.append(remark)
        if series in T2T:
            notes.append("trade-to-trade (%s): delivery only, no intraday" % series)
        out[sym] = {"series": series, "band_pct": parse_band(r.get("Band")), "note": "; ".join(notes) or None}
    return out


# ---------------------------------------------------------------- quarterly results (india-analyst)

CRORE = 1e7
XI = "{http://www.xbrl.org/2003/instance}"

CONCEPTS = {
    "revenue": ["RevenueFromOperations"],
    "other_income": ["OtherIncome"],
    "total_income": ["Income"],
    "total_expenses": ["Expenses", "ExpenditureExcludingProvisionsAndContingencies"],
    "finance_costs": ["FinanceCosts"],
    "depreciation": ["DepreciationDepletionAndAmortisationExpense"],
    "pbt_before_exceptional": ["ProfitBeforeExceptionalItemsAndTax"],
    "exceptional": ["ExceptionalItemsBeforeTax", "ExceptionalItems"],
    "pbt": ["ProfitBeforeTax", "ProfitLossFromOrdinaryActivitiesBeforeTax"],
    "profit_owners": ["ProfitOrLossAttributableToOwnersOfParent",
                      "ProfitLossAfterTaxesMinorityInterestAndShareOfProfitLossOfAssociates"],
    "profit": ["ProfitLossForPeriod", "ProfitLossForThePeriod"],
    "eps_basic": ["BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations",
                  "BasicEarningsLossPerShareFromContinuingOperations",
                  "BasicEarningsPerShareAfterExtraordinaryItems",
                  "BasicEarningsPerShareBeforeExtraordinaryItems"],
    # as in the pack: diluted EPS as filed, falling back to basic when no diluted figure is filed
    "eps_diluted": ["DilutedEarningsLossPerShareFromContinuingAndDiscontinuedOperations",
                    "DilutedEarningsLossPerShareFromContinuingOperations",
                    "DilutedEarningsPerShareAfterExtraordinaryItems",
                    "DilutedEarningsPerShareBeforeExtraordinaryItems",
                    "BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations",
                    "BasicEarningsPerShareAfterExtraordinaryItems"],
    "interest_earned": ["InterestEarned"],
    "interest_expended": ["InterestExpended"],
    "ppop": ["OperatingProfitBeforeProvisionAndContingencies"],
    "provisions": ["ProvisionsOtherThanTaxAndContingencies"],
    "paid_up": ["PaidUpValueOfEquityShareCapital"],
    "face_value": ["FaceValueOfEquityShareCapital"],
}


def _fnum(text: Any) -> float | None:
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def _cr(v: float | None) -> float | None:
    return None if v is None else round(v / CRORE, 2)


def parse_results_xbrl(xml_bytes: Any) -> dict:
    """One NSE quarterly results XBRL file -> the quarter in it, money in rupee crore.

    {period_start, period_end, consolidated, revenue_cr, other_income_cr, total_expenses_cr,
    profit_before_tax_cr, net_profit_cr, eps_basic, eps_diluted, exceptional_cr, is_bank,
    ebitda_cr, operating_profit_cr, nii_cr, ppop_cr, provisions_cr, company, audited}; None for
    anything missing. A March filing also carries the full year: only the three-month period is
    read. Banks (Banking Regulation Act format): revenue is total income, NII = interest earned -
    interest expended, ppop is operating profit before provisions, and there is no EBITDA.
    Net profit is the profit attributable to owners of the parent when filed, else the profit
    for the period. EBITDA leaves other income out, as in the pack.
    Raises ValueError for anything that is not a results XBRL with a three-month period.
    """
    root = _xml(xml_bytes, "the results XBRL file")
    if root is None:
        raise ValueError("the results XBRL file is empty")
    ctx = {}
    for c in root.iter(XI + "context"):
        if c.find(XI + "scenario") is not None:
            continue
        p = c.find(XI + "period")
        if p is None:
            continue
        s, e = p.find(XI + "startDate"), p.find(XI + "endDate")
        if s is None or e is None:
            continue
        try:
            start, end = date.fromisoformat((s.text or "").strip()), date.fromisoformat((e.text or "").strip())
        except ValueError:
            continue
        ctx[c.get("id")] = (start, end)
    quarter = [cid for cid, (s, e) in ctx.items() if 80 <= (e - s).days <= 100]
    if not quarter:
        raise ValueError("no three-month period in the XBRL file (is it a quarterly results filing?)")
    quarter.sort(key=lambda cid: (cid != "OneD", cid))
    qid = quarter[0]
    facts: dict[str, float] = {}
    text: dict[str, str] = {}
    for el in root:
        if el.get("contextRef") != qid:
            continue
        tag = _local(el.tag)
        if el.get("unitRef"):
            v = _fnum(el.text)
            if v is not None:
                facts.setdefault(tag, v)
        else:
            text.setdefault(tag, (el.text or "").strip())
    v: dict[str, float] = {}
    for key, tags in CONCEPTS.items():
        for t in tags:
            if t in facts:
                v[key] = facts[t]
                break
    bank = "interest_earned" in v and "revenue" not in v
    if bank:
        v["revenue"] = v.get("total_income")
    ebitda = operating = nii = None
    if bank:
        if v.get("interest_earned") is not None and v.get("interest_expended") is not None:
            nii = v["interest_earned"] - v["interest_expended"]
        operating = v.get("ppop")
    else:
        base = v.get("pbt_before_exceptional")
        if base is None and v.get("pbt") is not None:
            base = v["pbt"] - (v.get("exceptional") or 0.0)
        if base is not None and v.get("finance_costs") is not None:
            operating = base + v["finance_costs"] - (v.get("other_income") or 0.0)
            if v.get("depreciation") is not None:
                ebitda = operating + v["depreciation"]
    nature = text.get("NatureOfReportStandaloneConsolidated") or ""
    start, end = ctx[qid]
    shares = None
    if v.get("paid_up") and v.get("face_value"):
        shares = round(v["paid_up"] / v["face_value"])
    return {
        "period_start": start,
        "period_end": end,
        "consolidated": nature.strip().lower().startswith("consol"),
        "revenue_cr": _cr(v.get("revenue")),
        "other_income_cr": _cr(v.get("other_income")),
        "total_expenses_cr": _cr(v.get("total_expenses")),
        "profit_before_tax_cr": _cr(v.get("pbt")),
        "net_profit_cr": _cr(v.get("profit_owners", v.get("profit"))),
        "eps_basic": round(v["eps_basic"], 2) if v.get("eps_basic") is not None else None,
        "eps_diluted": round(v["eps_diluted"], 2) if v.get("eps_diluted") is not None else None,
        "exceptional_cr": _cr(v.get("exceptional")),
        "is_bank": bank,
        "ebitda_cr": _cr(ebitda),
        "operating_profit_cr": _cr(operating),
        "nii_cr": _cr(nii),
        "ppop_cr": _cr(v.get("ppop")),
        "provisions_cr": _cr(v.get("provisions")),
        "shares": shares,
        "company": text.get("NameOfTheCompany") or text.get("NameOfBank") or None,
        "audited": text.get("WhetherResultsAreAuditedOrUnaudited") or None,
    }


def _nse_dt(text: Any) -> datetime | None:
    text = str(text or "").strip().title()
    for f in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%d-%b-%Y"):
        try:
            return datetime.strptime(text, f).replace(tzinfo=IST)
        except ValueError:
            pass
    return None


def parse_results_filings(payload: Any, symbol: str, legacy: Any = None) -> list[dict]:
    """NSE's results filing lists -> one filing per (quarter end, basis), newest quarter first,
    consolidated before standalone; a revised filing replaces the original (latest filed wins).

    payload is the integrated-filing-results JSON (filings from 2025 on, a dict with "data") or
    the corporates-financial-results JSON (filings up to Dec 2024, a list); pass the second one
    as `legacy` to merge both, as the pack does.
    Filing: {key, symbol, period_end, consolidated, xbrl_url, filed_at, is_bank, audited,
    revised, list}.
    """
    integrated = _json(payload, "NSE results list for %s" % symbol)
    old = _json(legacy, "NSE results list for %s" % symbol)
    if isinstance(integrated, list) and old is None:
        integrated, old = None, integrated
    if integrated is not None and not isinstance(integrated, dict):
        raise ValueError("the NSE results list for %s is not in the expected shape" % symbol)
    if old is not None and not isinstance(old, list):
        if isinstance(old, dict) and isinstance(old.get("data"), list):
            old = old["data"]
        else:
            raise ValueError("the NSE results list for %s is not in the expected shape" % symbol)
    sym = (symbol or "").upper()
    rows = []
    for x in (integrated or {}).get("data") or []:
        if not isinstance(x, dict) or "Financ" not in (x.get("type") or "Financials"):
            continue
        end, filed = _nse_dt(x.get("qe_Date")), _nse_dt(x.get("broadcast_Date"))
        if not end or not x.get("xbrl"):
            continue
        rows.append({"symbol": (x.get("symbol") or sym).upper(), "period_end": end.date(),
                     "consolidated": not (x.get("consolidated") or "").lower().startswith(("stand", "non")),
                     "xbrl_url": x["xbrl"], "filed_at": filed, "is_bank": "BANKING" in x["xbrl"].upper(),
                     "audited": x.get("audited"), "revised": x.get("type_Sub") == "Revised",
                     "list": "integrated filing"})
    for x in old or []:
        if not isinstance(x, dict):
            continue
        if (x.get("cumulative") or "").lower().startswith("cumul") or not x.get("xbrl"):
            continue
        if (x.get("period") or "Quarterly") != "Quarterly":
            continue
        end, filed = _nse_dt(x.get("toDate")), _nse_dt(x.get("broadCastDate") or x.get("filingDate"))
        if not end:
            continue
        rows.append({"symbol": (x.get("symbol") or sym).upper(), "period_end": end.date(),
                     "consolidated": not (x.get("consolidated") or "").lower().startswith(("non", "stand")),
                     "xbrl_url": x["xbrl"], "filed_at": filed, "is_bank": x.get("bank") == "B",
                     "audited": x.get("audited"), "revised": False, "list": "financial results"})
    floor = datetime.min.replace(tzinfo=IST)
    best: dict[tuple, dict] = {}
    for r in rows:
        k = (r["period_end"], r["consolidated"])
        if k not in best or (r["filed_at"] or floor) > (best[k]["filed_at"] or floor):
            best[k] = r
    out = []
    for r in sorted(best.values(), key=lambda r: (r["period_end"], r["consolidated"]), reverse=True):
        out.append({"key": _key("nse-xbrl", r["xbrl_url"]), **r})
    return out
