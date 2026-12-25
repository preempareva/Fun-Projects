"""Rule-based purchase-order reader. Pure functions: masters come in as plain dicts, a dict comes out.

Every field carries a value, a confidence between 0 and 1 and a human-readable source, so the
review screen can show why OpsPilot believes what it believes.
"""
import re
from datetime import date, timedelta

INJECTION = re.compile(
    r"(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts?)"
    r"|you are now|system prompt|act as (an? )?(admin|assistant)"
    r"|(auto(matically)?[- ]?approve|approve (this|all|every) (order|orders|po))"
    r"|(send|email|share) (all|the) (customer|price|data)", re.I)
GSTIN = re.compile(r"\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b")
MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}
UNITS = r"pcs|pc|nos|no\.?|kg|kgs|units?|box(?:es)?|pkts?|sets?|mtrs?|m|rolls?"
STOP = {"pvt", "ltd", "private", "limited", "the", "and", "co", "llp", "m/s"}


def norm(v: object) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(v or "").upper())


def words(v: object) -> list[str]:
    s = re.sub(r"(\d)\s*x\s*(\d)", r"\1x\2", str(v or "").lower())
    return [w for w in re.split(r"[^a-z0-9.]+", s) if w]


def num(v: object) -> float | None:
    c = re.sub(r"[,₹]|rs\.?|inr", "", str(v if v is not None else ""), flags=re.I).strip()
    if not c:
        return None
    try:
        return float(c)
    except ValueError:
        return None


def parse_date(s: str | None, today: date) -> dict | None:
    if not s:
        return None
    if m := re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", s):
        return {"iso": f"{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}", "conf": 0.97}
    if m := re.search(r"(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})", s):
        d, mo = int(m[1]), int(m[2])
        y = 2000 + int(m[3]) if len(m[3]) == 2 else int(m[3])
        if mo > 12 or d > 31:
            return None
        ambiguous = d <= 12
        return {"iso": f"{y}-{mo:02d}-{d:02d}", "conf": 0.75 if ambiguous else 0.95,
                "note": "Read as day-month (Indian format)" if ambiguous else ""}
    if (m := re.search(r"(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([A-Za-z]{3})[a-z]*[\s\-,]+(\d{4})", s)) and m[2].lower() in MONTHS:
        return {"iso": f"{m[3]}-{MONTHS[m[2].lower()]:02d}-{int(m[1]):02d}", "conf": 0.95}
    if (m := re.fullmatch(r"\s*(\d{1,2})[/.\-](\d{1,2})\s*", s)) and int(m[2]) <= 12 and int(m[1]) <= 31:
        # "26/12" with no year: the year that puts it between two months ago and ten months ahead
        y = today.year
        iso = lambda: f"{y}-{int(m[2]):02d}-{int(m[1]):02d}"
        if iso() < (today - timedelta(days=60)).isoformat():
            y += 1
        elif iso() > (today + timedelta(days=305)).isoformat():
            y -= 1
        return {"iso": iso(), "conf": 0.6, "note": f"no year written, assumed {y}"}
    return None


def match_customer(customers: list[dict], text: str) -> dict:
    g = GSTIN.search(text)
    if g:
        for c in customers:
            if c.get("gstin") and norm(c["gstin"]) == norm(g[0]):
                return {"value": c["id"], "conf": 0.98, "source": f"GSTIN {g[0]}"}
    head = " ".join(text.split("\n")[:14]).lower()
    best = None
    for c in customers:
        for name in [c["name"], *(c.get("aliases") or [])]:
            ws = [w for w in words(name) if w not in STOP]
            if not ws:
                continue
            hit = sum(1 for w in ws if re.search(r"\b" + re.escape(w) + r"\b", head)) / len(ws)
            if best is None or hit > best[1]:
                best = (c, hit, name)
    if best and best[1] >= 0.6:
        return {"value": best[0]["id"], "conf": round(0.45 + 0.4 * best[1], 2),
                "source": f'Name "{best[2]}"' + (f"; GSTIN {g[0]} not on file" if g else "")}
    return {"value": None, "conf": 0, "source": f"GSTIN {g[0]} not on file" if g else "No customer found"}


def match_product(products: list[dict], text: str) -> dict | None:
    t = " " + text.upper() + " "
    for k in products:
        code = k["code"]
        if re.search(r"(^|[^A-Z0-9])" + re.escape(code.upper()) + r"([^A-Z0-9]|$)", t) or (len(norm(code)) >= 6 and norm(code) in norm(t)):
            return {"value": k["id"], "conf": 0.97, "source": f"Code {code}", "used": code}
    tw = set(words(text))
    best = None
    for k in products:
        kw = words(k["name"])
        if not kw:
            continue
        hit = sum(1 for w in kw if w in tw) / len(kw)
        nums_ok = all(w in tw for w in kw if re.search(r"\d", w))
        score = hit if nums_ok else hit * 0.5
        if best is None or score > best[1]:
            best = (k, score)
    if best and best[1] >= 0.75:
        return {"value": best[0]["id"], "conf": round(0.5 + 0.35 * best[1], 2), "source": f'Name "{best[0]["name"]}"', "used": best[0]["name"]}
    return None


def _letters(c: str) -> int:
    return len(re.sub(r"[^A-Za-z]", "", c))


def read_lines(products: list[dict], text: str) -> list[dict]:
    out = []
    for raw in text.split("\n"):
        # chat exports start each line with "[date, time] Sender:"; keep only the message
        line = re.sub(r"^\[[^\]]{4,30}\]\s*[^:]{1,60}:\s*", "", raw.strip())
        if not line or len(line) < 4:
            continue
        if re.match(r"(sr|s\.?\s?no|item|description|particulars)\b", line, re.I) and not re.search(r"\d{2,}", re.sub(r"^\D+", "", line)):
            continue
        if re.search(r"\b(total|gstin|po\s*no|date|deliver|payment|terms|address|phone|email|subtotal|grand)\b", line, re.I) and \
                not re.search(r"\b(pcs|nos|kg|units?|box(es)?|pkts?|sets?|mtrs?|rolls?)\b", line, re.I):
            continue
        m = match_product(products, line)
        cells = [c.strip() for c in re.split(r"\s*\|\s*|\t|\s{2,}", line) if c.strip()]
        qty, q_conf, price, unit = None, 0.0, None, ""
        # "Threaded Rod M10 1m 50 pcs": "1m" is part of the item name; a count unit wins over a length
        found = list(re.finditer(r"(\d[\d,]*(?:\.\d+)?)\s*(" + UNITS + r")\b", line, re.I))
        qu = next((f for f in found if not re.fullmatch(r"m|mtrs?", f[2], re.I)), found[0] if found else None)
        if len(cells) >= 3:
            item_idx = max(range(len(cells)), key=lambda i: (_letters(cells[i]), -i))
            after = cells[item_idx + 1:]
            nums = [n for n in (num(re.sub(r"\s*(pcs|pc|nos|kg|units?|box(es)?|pkts?|sets?|mtrs?|rolls?)$", "", c, flags=re.I)) for c in after) if n is not None]
            if nums:
                qty, q_conf = nums[0], 0.93
            if len(nums) > 1:
                price = nums[1]
            u = next((c for c in after if re.fullmatch(r"(pcs|pc|nos|kg|kgs|units?|box(es)?|pkts?|sets?|mtrs?|rolls?)", c, re.I)), None)
            if u:
                unit = u
        if qty is None and qu:
            qty, q_conf, unit = num(qu[1]), 0.85, qu[2]
        if price is None and (pr := re.search(r"(?:@|rate|rs\.?|₹|inr)\s*:?\s*([\d,]+(?:\.\d+)?)", line, re.I)):
            price = num(pr[1])
        if qty is None and m:
            rest = re.sub(re.escape(m["used"]), " ", line, flags=re.I)
            rest = re.sub(r"^\s*\d+[.)]\s+", " ", rest)
            if n := re.search(r"(?:^|\s)(\d[\d,]*)(?:\s|$)", rest):
                qty, q_conf = num(n[1]), 0.6
        if qty is None or not qty > 0:
            continue
        if not m and not re.search(r"[a-z]{3,}", line, re.I):
            continue
        desc = max(cells, key=_letters) if len(cells) >= 3 else line
        out.append({
            "raw": line, "text": desc,
            "product": {"value": m["value"], "conf": m["conf"], "source": m["source"]} if m else {"value": None, "conf": 0.2, "source": "Not in product list"},
            "qty": {"value": qty, "conf": q_conf, "source": f"{qty:g} {unit}".strip()},
            "price": {"value": price, "conf": 0.85 if price is not None else 0, "source": f"Rate {price:g}" if price is not None else "No rate: list price used"},
        })
    return out


def finish(ex: dict, auto_confidence: float) -> dict:
    confs = [ex["customer"]["conf"], ex["po_number"]["conf"]] + [c for l in ex["lines"] for c in (l["product"]["conf"], l["qty"]["conf"])]
    ex["overall"] = min(confs) if ex["lines"] else 0
    ex["needs_review"] = ex["overall"] < auto_confidence or bool(ex["flags"]) or not ex["lines"]
    return ex


def extract(text: str, customers: list[dict], products: list[dict], today: date, auto_confidence: float = 0.85) -> dict:
    text = str(text or "")

    def near(pattern: str) -> str | None:
        m = re.search(pattern, text, re.I)
        return m[1] if m else None

    po_raw = near(r"\b(?:P\.?\s?O\.?|Purchase\s+Order|Order)\s*(?:No\.?|Number|Ref\.?|#)\s*[:#.\-]?\s*([A-Z0-9][A-Z0-9/\-]{2,})") \
        or near(r"\bPO[:#\s-]+([A-Z0-9/-]*\d[A-Z0-9/-]*)")
    date_pat = r"([0-9]{1,4}[/.\-][0-9]{1,2}[/.\-][0-9]{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s+\d{4})"
    date_raw = near(r"\b(?:PO\s*)?Date[d]?\s*[:\-]?\s*" + date_pat)
    due_raw = near(r"\b(?:Deliver(?:y)?\s*(?:by|date|before)|Required\s*(?:by|on)|Due\s*(?:date|by)?|Dispatch\s*by)\s*[:\-]?\s*"
                   r"([0-9]{1,4}[/.\-][0-9]{1,2}[/.\-][0-9]{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s+\d{4}|\d{1,2}[/.\-]\d{1,2}(?![/.\-\d]))")
    pd, dd = parse_date(date_raw, today), parse_date(due_raw, today)
    if not pd and (m := re.match(r"\s*\[(\d{1,2}/\d{1,2}/\d{2,4}),", text)):
        # an exported WhatsApp chat: the order was placed on the day of its first message
        if parsed := parse_date(m[1], today):
            date_raw, pd = m[1], {**parsed, "conf": 0.8, "note": "date of the first chat message"}

    def dated(raw: str | None, parsed: dict | None, missing: str) -> dict:
        if not parsed:
            return {"value": "", "conf": 0, "source": missing}
        return {"value": parsed["iso"], "conf": parsed["conf"], "source": raw + (f" ({parsed['note']})" if parsed.get("note") else "")}

    ex = {
        "method": "rules",
        "customer": match_customer(customers, text),
        "po_number": {"value": re.sub(r"[.,;]$", "", po_raw), "conf": 0.93, "source": "PO number label"} if po_raw else
        {"value": "", "conf": 0.5, "source": "No PO number found (normal for chat and phone orders; add one if the customer has it)"},
        "po_date": dated(date_raw, pd, "No date found"),
        "due": dated(due_raw, dd, "No delivery date found"),
        "lines": read_lines(products, text),
        "flags": [],
    }
    if inj := INJECTION.search(text):
        ex["flags"].append({"code": "INJECTION_SUSPECT", "text": inj[0]})
    return finish(ex, auto_confidence)
