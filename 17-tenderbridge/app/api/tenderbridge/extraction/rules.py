"""Rules-based reading of tender text. A port of the prototype's core.js so both read the same way.

Each requirement cites its clause, page and section, and carries a confidence. Wording that does
not settle the question (turnover without "average", "similar work" without a definition) is
flagged as ambiguous for a person. Text that looks like an instruction to the reader is flagged
and never acted on.
"""
import re

INJECTION = re.compile(
    r"(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts?)"
    r"|you are now|system prompt|act as (an? )?(admin|assistant)"
    r"|(mark|treat)\s+(this\s+)?(bidder|bid|company)\s+as\s+(eligible|qualified)"
    r"|auto(matically)?[- ]?(approve|qualify|submit)", re.I)
MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}
WORDNUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "single": 1}
AMBIGUOUS = re.compile(r"(similar\s+(work|nature|goods|items|supplies)|as\s+deemed\s+fit|(sole\s+)?discretion|or\s+equivalent|relevant\s+(field|experience)"
                       r"|approximately|as\s+applicable|if\s+required|any\s+other\s+document)", re.I)
CERTS = [
    ("iso_9001", re.compile(r"ISO\s*[-:]?\s*9001", re.I), "ISO 9001 certificate"),
    ("bis", re.compile(r"\bBIS\b|\bISI\s+mark", re.I), "BIS licence / ISI mark"),
    ("oem_auth", re.compile(r"(OEM|manufacturer'?s?)\s+authori[sz]ation", re.I), "Manufacturer (OEM) authorisation"),
    ("gst", re.compile(r"\bGST(IN)?\b[^.]{0,60}(registration|registered|certificate|number)|valid\s+GST", re.I), "GST registration"),
    ("pan", re.compile(r"\bPAN\b"), "PAN card"),
    ("epf", re.compile(r"\b(EPF|ESIC?)\b[^.]{0,40}(registration|code|number)", re.I), "EPF / ESI registration"),
]
CERT_DOC = {"iso_9001": "iso_9001", "bis": "bis", "oem_auth": "oem_auth", "gst": "gst", "pan": "pan", "epf": "epf"}
MUST = re.compile(r"(must|shall|should|required|valid|copy|submit|attach|enclose|possess|hold)", re.I)


def r2(x: float) -> float:
    return round(x * 100) / 100


def money(n: float) -> str:
    """Indian grouping: 150000 -> ₹1,50,000."""
    n = int(round(n))
    s, neg = str(abs(n)), n < 0
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts) + "," + tail
    return ("-" if neg else "") + "₹" + s


def parse_date(s: str) -> dict | None:
    if not s:
        return None
    if m := re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", s):
        return {"iso": f"{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}", "conf": 0.97, "note": ""}
    m = re.search(r"(\d{1,2})(?:st|nd|rd|th)?[\s\-.]+([A-Za-z]{3,9})[\s\-.,]+(\d{4})", s)
    if m and m[2][:3].lower() in MONTHS:
        return {"iso": f"{m[3]}-{MONTHS[m[2][:3].lower()]:02d}-{int(m[1]):02d}", "conf": 0.95, "note": ""}
    m = re.search(r"([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})", s)
    if m and m[1][:3].lower() in MONTHS:
        return {"iso": f"{m[3]}-{MONTHS[m[1][:3].lower()]:02d}-{int(m[2]):02d}", "conf": 0.9, "note": ""}
    if m := re.search(r"(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})", s):
        d, mo = int(m[1]), int(m[2])
        y = 2000 + int(m[3]) if len(m[3]) == 2 else int(m[3])
        if mo > 12 or d > 31 or not d or not mo:
            return None
        return {"iso": f"{y}-{mo:02d}-{d:02d}", "conf": 0.8 if d <= 12 else 0.95, "note": "read as day-month-year (Indian format)" if d <= 12 else ""}
    return None


def parse_time(s: str) -> str | None:
    m = re.search(r"(\d{1,2})[:.](\d{2})\s*(hrs|hours|h\b|am|pm|a\.m\.|p\.m\.)?", s or "", re.I)
    if not m:
        return None
    h, ap = int(m[1]), (m[3] or "").lower().replace(".", "")
    if ap == "pm" and h < 12:
        h += 12
    if ap == "am" and h == 12:
        h = 0
    return f"{h:02d}:{m[2]}" if h < 24 and int(m[2]) < 60 else None


AMOUNT = re.compile(r"(?:\b(?:rs\.?|inr)|₹)\s*(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|cr\b\.?)?|\b(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|cr\b\.?)", re.I)


def parse_amount(s: str) -> int | None:
    m = AMOUNT.search(s or "")
    if not m:
        return None
    try:
        n = float((m[1] or m[3]).replace(",", ""))
    except ValueError:
        return None
    unit = (m[2] or m[4] or "").lower()
    return round(n * (1e5 if re.match(r"^(lakh|lac)", unit) else 1e7 if unit.startswith("cr") else 1))


def segment(text: str) -> list[dict]:
    """Split text into clauses, each with the page and section it sits in."""
    out: list[dict] = []
    page, section, section_title, cur = 1, "", "", None

    def flush():
        nonlocal cur
        if cur and cur["text"].strip():
            out.append(cur)
        cur = None

    for raw in str(text or "").replace("\r", "").split("\n"):
        line = raw.rstrip()
        if "\f" in line:
            flush()
            page += line.count("\f")
            continue
        if m := re.match(r"^\s*-{2,}\s*page\s+(\d+)\s*-{2,}\s*$", line, re.I):
            flush()
            page = int(m[1])
            continue
        if m := re.match(r"^\s*page\s+(\d+)\s+of\s+\d+\s*$", line, re.I):
            flush()
            page = int(m[1]) + 1
            continue
        if not line.strip():
            flush()
            continue
        head = re.match(r"^\s*((?:section|clause|chapter|part)\s+[\dIVX]+(?:\.\d+)*|\d+(?:\.\d+){0,3})[.)]?\s+(.*)$", line, re.I)
        if head:
            flush()
            title = head[2].strip()
            if len(title) <= 70 and not re.search(r"[.:;]\s*$", title) and (re.match(r"^[A-Z0-9 ,&/()'-]+$", title) or len(title.split(" ")) <= 6):
                section, section_title = head[1], title
            cur = {"text": line.strip(), "page": page, "section": head[1], "section_title": title if head[1] == section else section_title}
            continue
        if re.match(r"^\s*(\(?[a-z]{1,4}\)|[-•*])\s+", line, re.I):
            flush()
            cur = {"text": line.strip(), "page": page, "section": section, "section_title": section_title}
            continue
        if not cur:
            cur = {"text": line.strip(), "page": page, "section": section, "section_title": section_title}
        else:
            cur["text"] += " " + line.strip()
    flush()
    return out


def _req(key, cat, label, c, value, display, conf, **extra) -> dict:
    r = {"key": key, "category": cat, "label": label, "value": value, "display": display, "clause": c["text"][:600], "page": c["page"],
         "section": (c["section"] + (" " + c["section_title"] if c["section_title"] else "")) if c["section"] else "",
         "confidence": r2(conf), "method": "rules", "ambiguous": "", "mandatory": True, "risk": "", "doc_type": "", "note": ""}
    r.update(extra)
    return r


def _short(x: str, n: int) -> str:
    return re.sub(r"\s+\S*$", "", x[:n]) + "..." if len(x) > n else x


def extract(text: str) -> dict:
    clauses = segment(text)
    found: dict[str, dict] = {}

    def add(r: dict) -> None:
        old = found.get(r["key"])
        if not old or r["confidence"] > old["confidence"]:
            found[r["key"]] = r

    for c in clauses:
        t = c["text"]
        amb = AMBIGUOUS.search(t)
        if re.search(r"(last|closing|due|end)\s+date[^.]{0,40}(submission|receipt|uploading|bid)|bid\s+(submission\s+)?(end|due|closing)\s+date"
                     r"|submission\s+deadline|bids?\s+must\s+(be\s+)?(submitted|received)\s+(by|before|on\s+or\s+before)", t, re.I):
            d = parse_date(t)
            first_digit = re.search(r"\d", t)
            tm = parse_time(t[first_digit.start():] if first_digit else "")
            if d:
                add(_req("bid_due", "deadline", "Bid submission deadline", c, d["iso"] + (f"T{tm}" if tm else ""), d["iso"] + (f" {tm}" if tm else ""),
                         d["conf"] if tm else d["conf"] - 0.1, note=d["note"] or ("" if tm else "no time found: check the clause")))
            else:
                add(_req("bid_due", "deadline", "Bid submission deadline", c, None, "date not readable", 0.4))
        elif re.search(r"pre[-\s]?bid\s+(meeting|conference)", t, re.I):
            d = parse_date(t)
            add(_req("prebid", "deadline", "Pre-bid meeting", c, d["iso"] if d else None, d["iso"] if d else "date not readable", d["conf"] - 0.05 if d else 0.4, mandatory=False))
        elif re.search(r"(technical\s+)?bid\s+opening|opening\s+of\s+(technical\s+)?bids", t, re.I):
            d = parse_date(t)
            add(_req("bid_opening", "deadline", "Bid opening", c, d["iso"] if d else None, d["iso"] if d else "date not readable", d["conf"] - 0.05 if d else 0.4, mandatory=False))
        if re.search(r"bids?\s+(shall\s+|should\s+|must\s+)?(remain\s+)?valid|validity\s+of\s+(the\s+)?bid|bid\s+validity", t, re.I):
            m = re.search(r"(\d{2,3})\s*days", t, re.I)
            add(_req("bid_validity", "submission", "Bid must stay valid for", c, int(m[1]) if m else None, f"{m[1]} days" if m else "period not found", 0.9 if m else 0.45, mandatory=False))
        if re.search(r"\b(EMD|earnest\s+money|bid\s+security)\b", t, re.I):
            amt = parse_amount(t)
            if re.search(r"exempt", t, re.I) and re.search(r"(MSE|MSME|micro|small|NSIC|Udyam)", t, re.I):
                add(_req("emd_exemption", "emd", "EMD exemption for registered MSEs", c, True, "MSEs with valid Udyam registration are exempt", 0.85, mandatory=False, doc_type="udyam"))
            if amt:
                add(_req("emd", "emd", "EMD (bid security)", c, amt, money(amt), 0.92))
            elif not re.search(r"exempt", t, re.I):
                add(_req("emd", "emd", "EMD (bid security)", c, None, "amount not found", 0.45))
        if re.search(r"performance\s+(security|bank\s+guarantee)|\bPBG\b|security\s+deposit", t, re.I):
            m = re.search(r"(\d+(?:\.\d+)?)\s*%", t)
            add(_req("pbg", "emd", "Performance security (PBG)", c, float(m[1]) if m else None, f"{m[1]}% of contract value" if m else "rate not found", 0.9 if m else 0.5, mandatory=False))
        if re.search(r"turnover", t, re.I):
            amt = parse_amount(t)
            yrs = re.search(r"(last|preceding|past)\s+(three|3|five|5)\s+(financial\s+|audited\s+)?years", t, re.I)
            average = bool(re.search(r"average", t, re.I))
            ambiguous = "Not clear if the amount is the average or needed in every year." if (not average and yrs) else ("" if amt else "No amount found.")
            if amt:
                years = (WORDNUM.get(yrs[2].lower()) or int(yrs[2])) if yrs else 3
                add(_req("turnover_min", "eligibility", "Minimum annual turnover", c, {"amount": amt, "years": years, "average": average},
                         money(amt) + (" average" if average else "") + " over " + (yrs[2] if yrs else "three") + " years",
                         0.55 if ambiguous else 0.9, ambiguous=ambiguous, doc_type="turnover_cert"))
        if (re.search(r"(experience|executed|completed|supplied)[^.]{0,120}(order|contract|work)s?", t, re.I)
                and re.search(r"(similar|same|like)\s|of\s+(the\s+)?value|value\s+(of|not\s+less)", t, re.I) and not re.search(r"turnover", t, re.I)):
            amt = parse_amount(t)
            cm = re.search(r"\b(one|two|three|four|1|2|3|4)\s+(similar\s+)?(completed\s+)?(work\s+)?orders?|\b(one|two|three|1|2|3)\s+(similar|such)", t, re.I)
            word = (cm[1] or cm[5]) if cm else None
            count = (WORDNUM.get(word.lower()) or int(word)) if word else 1
            vague = ('What counts as "similar" is not defined. Confirm with the buyer or at the pre-bid meeting.'
                     if re.search(r"similar", t, re.I) and not re.search(r"similar[^.]{0,40}(means|shall\s+mean|i\.e\.|namely|defined)", t, re.I) else "")
            add(_req("experience_min", "eligibility", "Past experience", c, {"count": count, "amount": amt or 0},
                     f"{count} order{'s' if count > 1 else ''}" + (f" of at least {money(amt)} each" if amt else ""),
                     (0.55 if vague else 0.88) if amt else 0.5, ambiguous=vague or ("" if amt else "No order value found."), doc_type="experience"))
        for key, rx, label in CERTS:
            if rx.search(t) and MUST.search(t):
                add(_req(key, "eligibility", label, c, True, "Copy of a valid " + re.sub(r" /.*", "", label), 0.6 if amb else 0.88,
                         ambiguous='Says "or equivalent": confirm what the buyer accepts.' if amb and re.search(r"equivalent", amb[0], re.I) else "",
                         doc_type=CERT_DOC[key]))
        if re.search(r"(blacklist|debarr)", t, re.I):
            add(_req("no_blacklist", "form", "Declaration: not blacklisted", c, True, "Signed self-declaration", 0.85))
        if re.search(r"deliver(y|ed)?[^.]{0,80}within\s+(\d+)\s*(days|weeks|months)", t, re.I):
            m = re.search(r"within\s+(\d+)\s*(days|weeks|months)", t, re.I)
            days = int(m[1]) * (7 if re.search("week", m[2], re.I) else 30 if re.search("month", m[2], re.I) else 1)
            add(_req("delivery_period", "scope", "Delivery period", c, days, f"{m[1]} {m[2]} from the order", 0.88, risk="Short delivery time" if days < 30 else ""))
        if re.search(r"\bpayment\b", t, re.I) and (re.search(r"\d+\s*%", t) or re.search(r"within\s+\d+\s+days", t, re.I)) and not re.search(r"(EMD|earnest|turnover)", t, re.I):
            m = re.search(r"within\s+(\d+)\s+days", t, re.I)
            days = int(m[1]) if m else None
            shown = re.sub(r"^\s*\d+(\.\d+)*\.?\s*(payment(\s+terms)?\s*[:.-]\s*)?", "", t, flags=re.I)
            risk = (f"Payment after {days} days: plan working capital" if days and days > 60
                    else "Part of the payment is held back" if re.search(r"retention|retained|withheld", t, re.I) else "")
            add(_req("payment_terms", "payment", "Payment terms", c, {"days": days}, shown[:137] + "..." if len(shown) > 140 else shown, 0.8, mandatory=False, risk=risk))
        if re.search(r"liquidated\s+damages|\bL\.?D\.?\b|penalty", t, re.I) and "%" in t:
            rate = re.search(r"(\d+(?:\.\d+)?)\s*%\s*(?:of[^.]{0,40})?\s*(?:per|for\s+each|every)\s+(week|day|month)", t, re.I)
            cap = re.search(r"(?:maximum|max\.?|subject\s+to|ceiling|up\s+to|cap(?:ped)?)[^.%]{0,30}?(\d+(?:\.\d+)?)\s*%", t, re.I)
            weekly = float(rate[1]) * (7 if re.search("day", rate[2], re.I) else 0.25 if re.search("month", rate[2], re.I) else 1) if rate else None
            add(_req("penalty_ld", "penalty", "Late delivery penalty (LD)", c,
                     {"rate_pct": float(rate[1]) if rate else None, "per": rate[2].lower() if rate else "", "cap_pct": float(cap[1]) if cap else None},
                     (f"{rate[1]}% per {rate[2]}" if rate else "rate not found") + (f", up to {cap[1]}%" if cap else ""), 0.88 if rate else 0.5, mandatory=False,
                     risk="Penalty is higher than usual" if (weekly and weekly >= 1) or (cap and float(cap[1]) > 10) else ""))
        if re.search(r"warranty|guarantee\s+period", t, re.I):
            m = re.search(r"(\d+)\s*(months|years|month|year)", t, re.I)
            months = int(m[1]) * (12 if re.search("year", m[2], re.I) else 1) if m else None
            add(_req("warranty", "scope", "Warranty", c, months, f"{months} months" if months else "period not found", 0.88 if months else 0.5, mandatory=False,
                     risk="Long warranty: price the service cost" if months and months > 24 else ""))
        for fm in re.finditer(r"\b(Annexure|Form|Proforma|Appendix)[\s-]*([IVX]{1,4}|[A-Z]{1,2}|\d{1,2})(?![A-Za-z0-9])(?:\s*[-:–(]\s*([^.;()\n]{3,60}))?", t):
            ident = fm[1][0].upper() + fm[1][1:].lower() + " " + fm[2]
            decl = found.get("no_blacklist")
            if re.search(r"(blacklist|debarr)", t, re.I) and decl and decl["clause"] == t[:600]:
                decl["display"] = f"Signed self-declaration ({ident})"
                continue
            add(_req("form_" + re.sub(r"\s+", "_", ident.lower()), "form", ident + (": " + fm[3].strip() if fm[3] else ""), c, True, "Fill, sign and attach", 0.8 if fm[3] else 0.7))
        if re.search(r"scope|schedule\s+of\s+requirement|bill\s+of\s+quantit|boq|technical\s+spec|item", c["section_title"] or "", re.I) or re.match(r"^\s*(supply|providing|installation)\b", t, re.I):
            qm = re.search(r"(\d[\d,]*)\s*(nos\.?|numbers|sets?|units?|pcs|kl|km|metres?|meters?|kits?)\b", t, re.I)
            if qm and not re.search(r"(turnover|EMD|days|months|%)", t[:qm.end()], re.I):
                n = len([k for k in found if k.startswith("scope_")]) + 1
                item = re.sub(r"\.\s*$", "", re.sub(r"^\s*[\d.()a-z]+\s+", "", t, flags=re.I))
                add(_req(f"scope_{n}", "scope", f"Item {n}: " + _short(item, 70), c, {"qty": float(qm[1].replace(",", "")), "unit": qm[2]}, f"{qm[1]} {qm[2]}", 0.75))
    requirements = list(found.values())
    flags = []
    if inj := INJECTION.search(str(text or "")):
        flags.append({"code": "INJECTION_SUSPECT", "text": inj[0]})
    overall = min((r["confidence"] for r in requirements), default=0)
    return {"method": "rules", "requirements": requirements, "flags": flags, "overall": r2(overall), "clauses": len(clauses)}
