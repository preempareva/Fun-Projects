"""Ask: questions answered only from the app's own data.

Rule answers always work. If an AI provider is configured, other questions go to it with a
snapshot of the user's data and strict instructions: answer only from that snapshot, label
SAMPLE data, never tell the user to buy or sell. A missing or failing AI never blocks anything.
"""
import json
import re
from typing import Protocol

import httpx

from ..config import settings
from ..context import Ctx
from ..core import analysis as A
from ..market import service as M
from . import paper as P
from . import portfolio as PF
from . import research as RS

NO_ADVICE = ("MarketLens does not tell you to buy or sell. It shows the data, the rules that fired, what argues against them "
             "and the risk, so you can decide. For personal advice, speak to a SEBI-registered investment adviser.")
GLOSSARY = {
    "rsi": "RSI (relative strength index) measures how strongly a price has moved up versus down over 14 days, from 0 to 100. Below 30 is called oversold, above 70 overbought.",
    "sma": "SMA (simple moving average) is the average close of the last N days, used to see the trend.",
    "drawdown": "Drawdown is how far the account value fell from its previous peak, in %.",
    "cagr": "CAGR is the yearly growth rate that would turn the starting value into the ending value.",
    "sharpe": "The Sharpe ratio is return per unit of day-to-day ups and downs (higher is smoother). Here it is daily, annualised, with no risk-free rate.",
    "stt": "STT (Securities Transaction Tax) is charged by the government on share trades in India.",
    "p/e": "P/E is the share price divided by the last four quarters' earnings per share.",
    "out of sample": "Out-of-sample means data the rules were not tuned on. A strategy that only works on the tuned stretch is probably overfitted.",
    "kill switch": "The kill switch blocks every new paper order until you turn it off.",
    "slippage": "Slippage is the gap between the price you expected and the price you got.",
}


class AIUnavailable(Exception):
    pass


class Analyst(Protocol):
    name: str

    def answer(self, system: str, prompt: str) -> str: ...


class AnthropicAnalyst:
    name = "anthropic"

    def __init__(self, api_key: str, model: str, effort: str):
        import anthropic

        self._a = anthropic
        self.client = anthropic.Anthropic(api_key=api_key or None, timeout=60.0, max_retries=2)
        self.model, self.effort = model, effort

    def answer(self, system: str, prompt: str) -> str:
        a = self._a
        try:
            r = self.client.beta.messages.create(
                model=self.model, max_tokens=2000, system=system, messages=[{"role": "user", "content": prompt}],
                output_config={"effort": self.effort}, betas=["server-side-fallback-2026-07-01"], fallbacks="default")
        except a.AuthenticationError as e:
            raise AIUnavailable("Anthropic key rejected") from e
        except a.RateLimitError as e:
            raise AIUnavailable("Anthropic rate limit reached") from e
        except a.APIStatusError as e:
            raise AIUnavailable(f"Anthropic error {e.status_code}") from e
        except a.APIConnectionError as e:
            raise AIUnavailable("Could not reach Anthropic") from e
        if r.stop_reason == "refusal":
            raise AIUnavailable("The model declined to answer this question")
        text = "".join(b.text for b in r.content if b.type == "text").strip()
        if not text:
            raise AIUnavailable("The model returned no text")
        return text


class OllamaAnalyst:
    name = "ollama"

    def __init__(self, url: str, model: str):
        self.url, self.model = url.rstrip("/"), model

    def answer(self, system: str, prompt: str) -> str:
        try:
            r = httpx.post(f"{self.url}/api/chat", timeout=120.0, json={"model": self.model, "stream": False, "options": {"temperature": 0},
                           "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]})
            r.raise_for_status()
            return r.json()["message"]["content"].strip()
        except httpx.HTTPError as e:
            raise AIUnavailable(f"Ollama not reachable at {self.url}") from e
        except (KeyError, ValueError) as e:
            raise AIUnavailable("Ollama returned an unexpected answer") from e


_override: Analyst | None = None


def use_analyst(a: Analyst | None) -> None:
    global _override
    _override = a


def analyst() -> Analyst | None:
    if _override is not None:
        return _override
    s = settings()
    if s.ai_provider == "anthropic":
        return AnthropicAnalyst(s.anthropic_api_key, s.anthropic_model, s.anthropic_effort)
    if s.ai_provider == "ollama":
        return OllamaAnalyst(s.ollama_url, s.ollama_model)
    return None


def _pct(v):
    return A.fmt_pct(v, 1)


def snapshot(ctx: Ctx) -> dict:
    pf = PF.summary(ctx)
    return {
        "portfolio": {"total": round(pf["total"], 2), "cash": round(pf["cash"], 2), "unrealized": round(pf["unrealized"], 2),
                      "holdings": [{"symbol": h["symbol"], "qty": h["qty"], "weight": round(h["weight"] or 0, 4), "unrealized_pct": round(h["unrealized_pct"] or 0, 4),
                                    "source": h["data"]["label"]} for h in pf["holdings"]], "warnings": [w["text"] for w in pf["warnings"]]},
        "watchlist": [{"symbol": w["symbol"], "close": w["close"], "change_pct": w["change_pct"], "source": w["data"]["label"]} for w in RS.watchlist(ctx)],
        "theses": [{"symbol": t["symbol"], "title": t["title"], "status": t["check"]["status"]} for t in RS.theses(ctx)],
        "paper": {k: v for k, v in P.overview(ctx).items() if k in ("cash", "equity", "pnl", "kill_switch")},
    }


def answer(ctx: Ctx, question: str) -> dict:
    q = (question or "").strip()
    ql = q.lower()
    if not q:
        return {"answer": "Ask about your portfolio, a stock on your list, a signal or a term like RSI.", "source": "rules"}
    if re.search(r"\b(should i|buy or sell|will it (go|rise|fall)|guarantee|tip|target price|sure ?shot|multibagger)\b", ql):
        return {"answer": NO_ADVICE, "source": "rules"}
    for term, text in GLOSSARY.items():
        if re.search(rf"\b(what is|what's|meaning of|explain|define)\b.*\b{re.escape(term)}\b", ql):
            return {"answer": text, "source": "rules"}
    syms = [i.symbol for i in M.instruments(ctx) if re.search(rf"\b{re.escape(i.symbol.lower())}\b", ql) or i.name.lower() in ql]
    if syms and re.search(r"\b(why|move|moved|fall|fell|rise|rose|up|down)\b", ql):
        s = syms[0]
        qd = RS.quote(ctx, s)
        sig = RS.signals(ctx, s)
        lines = [f"{s} closed at {A.money(qd['close'])} on {qd['day']} ({_pct(qd['change_pct'])} on the day). Source: {qd['data']['label']}."]
        if sig:
            lines.append("Rules that fired: " + "; ".join(x["name"] for x in sig) + ".")
        lines.append(f"These rules only read prices, so they cannot tell you the reason for a move. For that, see the news, NSE announcements and results on the {s} page, and the company's exchange filings.")
        return {"answer": " ".join(lines), "source": "rules"}
    if re.search(r"\b(portfolio|holdings|my account|how am i doing)\b", ql):
        pf = PF.summary(ctx)
        top = ", ".join(f"{h['symbol']} {h['weight'] * 100:.0f}%" for h in pf["holdings"][:3] if h["weight"] is not None)
        txt = (f"Account value {A.money(pf['total'])} (cash {A.money(pf['cash'])}), unrealised P&L {A.money(pf['unrealized'])}. "
               f"Largest holdings: {top or 'none'}.")
        if pf["warnings"]:
            txt += " Watch: " + "; ".join(w["text"] for w in pf["warnings"][:3]) + "."
        if pf["any_sample"]:
            txt += " Some prices are SAMPLE (not real)."
        return {"answer": txt, "source": "rules"}
    if re.search(r"\b(concentrat|sector|diversif)", ql):
        pf = PF.summary(ctx)
        rows = ", ".join(f"{s['sector']} {s['weight'] * 100:.0f}%" for s in pf["sectors"])
        return {"answer": f"By sector: {rows or 'no holdings'}. Your limits: {ctx.settings['stock_limit_pct']:g}% per stock, {ctx.settings['sector_limit_pct']:g}% per sector.", "source": "rules"}
    if re.search(r"\b(signal|setup)s?\b", ql):
        t = RS.today(ctx)
        if not t["signals"]:
            return {"answer": "No rule fired on the latest close for your watchlist and holdings.", "source": "rules"}
        return {"answer": "Fired on the latest close: " + "; ".join(f"{x['symbol']}: {x['name']} ({x['evidence']['contrary']} point(s) against)" for x in t["signals"]) +
                ". Each one lists what argues against it on the Research page.", "source": "rules"}
    if re.search(r"\b(thesis|theses)\b", ql):
        th = RS.theses(ctx)
        return {"answer": "; ".join(f"{t['symbol']}: {t['title']} ({t['check']['status']})" for t in th) or "No theses yet. Write one on a Research page.", "source": "rules"}
    ai = analyst()
    if ai is None:
        return {"answer": "I can answer questions about your portfolio, sectors, signals, theses, why a stock moved, and terms like RSI or drawdown. "
                          "Free-form questions need the optional AI analyst, which is switched off on this server.", "source": "rules"}
    system = ("You are MarketLens's analyst. Answer ONLY from the JSON snapshot given. If the answer is not in it, say so. "
              "Some prices are SAMPLE (generated, not real): say so when you use them. Never tell the user to buy or sell, never predict prices, "
              "never promise returns. Keep it under 120 words, plain English, units on every number.")
    try:
        text = ai.answer(system, f"Snapshot:\n{json.dumps(snapshot(ctx), default=str)}\n\nQuestion: {q[:500]}")
    except AIUnavailable as e:
        return {"answer": f"The AI analyst is unavailable ({e}). Try a question about your portfolio, signals or theses.", "source": "rules"}
    return {"answer": text, "source": ai.name, "note": "AI answer from your app data only. It can be wrong; check the numbers on the pages."}
