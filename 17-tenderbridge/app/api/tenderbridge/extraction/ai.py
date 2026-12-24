"""AI readers behind one small interface, so the provider is a setting and not a code change.

A reader takes the system text and the prompt and returns the parsed JSON dict, or raises
AIUnavailable with a reason. Callers treat any failure as "rules only" and say so on the tender
version; a broken or missing AI never blocks anything. Same design as OpsPilot.
"""
import json
from typing import Protocol

import httpx

from ..config import settings
from .merge import SCHEMA


class AIUnavailable(Exception):
    pass


class Reader(Protocol):
    name: str

    def read(self, system: str, prompt: str) -> dict: ...


class AnthropicReader:
    name = "anthropic"

    def __init__(self, api_key: str, model: str, effort: str):
        import anthropic  # imported here so the API starts without the package configured

        self._anthropic = anthropic
        self.client = anthropic.Anthropic(api_key=api_key or None, timeout=120.0, max_retries=2)
        self.model, self.effort = model, effort

    def read(self, system: str, prompt: str) -> dict:
        a = self._anthropic
        try:
            # fallbacks="default": if a safety classifier declines, the API reruns the request on a
            # suitable model inside the same call instead of stopping
            r = self.client.beta.messages.create(
                model=self.model, max_tokens=16000, system=system,
                messages=[{"role": "user", "content": prompt}],
                output_config={"effort": self.effort, "format": {"type": "json_schema", "schema": SCHEMA}},
                betas=["server-side-fallback-2026-07-01"], fallbacks="default",
            )
        except a.AuthenticationError as e:
            raise AIUnavailable("Anthropic key rejected") from e
        except a.RateLimitError as e:
            raise AIUnavailable("Anthropic rate limit reached") from e
        except a.APIStatusError as e:
            raise AIUnavailable(f"Anthropic error {e.status_code}") from e
        except a.APIConnectionError as e:
            raise AIUnavailable("Could not reach Anthropic") from e
        if r.stop_reason == "refusal":
            raise AIUnavailable("The model declined to read this tender")
        if r.stop_reason == "max_tokens":
            raise AIUnavailable("Tender too long for one read")
        text = next((b.text for b in r.content if b.type == "text"), "")
        try:
            return json.loads(text)
        except json.JSONDecodeError as e:
            raise AIUnavailable("Model returned invalid JSON") from e


class OllamaReader:
    """A local model through Ollama's chat endpoint; the JSON schema constrains its output."""
    name = "ollama"

    def __init__(self, url: str, model: str):
        self.url, self.model = url.rstrip("/"), model

    def read(self, system: str, prompt: str) -> dict:
        try:
            r = httpx.post(f"{self.url}/api/chat", timeout=300.0, json={
                "model": self.model, "stream": False, "format": SCHEMA, "options": {"temperature": 0},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]})
            r.raise_for_status()
            return json.loads(r.json()["message"]["content"])
        except httpx.HTTPError as e:
            raise AIUnavailable(f"Ollama not reachable at {self.url}") from e
        except (KeyError, ValueError) as e:
            raise AIUnavailable("Ollama returned something that is not the expected JSON") from e


_override: Reader | None = None


def use_reader(r: Reader | None) -> None:
    """Tests install a fake reader here."""
    global _override
    _override = r


def reader() -> Reader | None:
    if _override is not None:
        return _override
    s = settings()
    if s.ai_provider == "anthropic":
        return AnthropicReader(s.anthropic_api_key, s.anthropic_model, s.anthropic_effort)
    if s.ai_provider == "ollama":
        return OllamaReader(s.ollama_url, s.ollama_model)
    return None
