"""ai_backend.py — pluggable AI client for the Market-Rules summarizers.

The summarize_* scripts and gen_stakeholder_sections.py all talk to Claude
through a tiny client object:

    msg = get_client().messages.create(model=..., max_tokens=..., **sys, messages=[...])
    text = msg.content[0].text
    msg.usage.input_tokens / msg.usage.output_tokens

This module returns a client whose `.messages.create()` honours that exact
contract but dispatches to one of two backends, chosen by the environment:

    POWERTALKS_AI_BACKEND = "api"   -> paid, metered Anthropic API (SDK).
                                       Preserves the glossary prompt cache.
                                       Use for one-off bulk backfills.
    POWERTALKS_AI_BACKEND = "cli"   -> local `claude.exe` headless (-p), billed
              (default)              against the logged-in Claude subscription,
                                       not the metered API. Use for the nightly
                                       incremental refresh.

Backend selection is read once, when the singleton client is first created.

CLI notes:
  * The glossary `system` block is 130k+ chars — far past the Windows command
    line limit — so the CLI backend folds system + user text into one prompt
    piped over stdin (`claude -p` reads stdin as the prompt), never argv.
  * `--output-format json` returns one JSON object; we read `.result` for the
    text and `.usage` for token counts (0 if the CLI omits them).
  * `--max-turns 1` keeps it a single text turn (no tool loops / no hangs).

Lean mode (CLI backend, on by default):
  `claude -p` ships its own system prompt and the whole built-in tool schema
  on every call -- measured at ~27,000 of the ~33,000 input tokens per call,
  for prompts that use no tools at all. Passing `--tools ""` and a one-line
  `--system-prompt` cuts input ~81% and per-call cost ~61%, which is what
  makes a bigger model affordable inside the subscription window. The
  caller's own `system` text (the 130k-char glossary) still goes over
  stdin, never argv. Set POWERTALKS_CLI_LEAN=0 to restore the fat calls.

Env overrides:
  POWERTALKS_AI_BACKEND   api | cli            (default: cli)
  POWERTALKS_AI_MODEL     haiku|sonnet|opus    (overrides the per-script model)
  POWERTALKS_CLI_LEAN     1 | 0                (default: 1 -- strip harness overhead)
  POWERTALKS_CLAUDE_EXE   path to claude.exe   (default: %USERPROFILE%\\.local\\bin\\claude.exe)
  POWERTALKS_CLI_TIMEOUT  per-call seconds     (default: 180)
"""

import json
import os
import subprocess


class AIUnavailable(RuntimeError):
    """The backend refused the call for a reason that retrying now won't fix --
    above all the Claude subscription usage limit. Callers should stop making
    calls and leave their output unwritten, so a later run can fill it in."""


class PromptTooLong(RuntimeError):
    """This one prompt exceeded the model's context window.

    Deliberately NOT an AIUnavailable: the backend is healthy and every other
    prompt will go through. Only the caller's own input was too big, so the
    caller should shrink or split it, or give up on this one item -- and the run
    must carry on. Subclasses RuntimeError so callers that only know about
    `AIUnavailable` treat it as an ordinary per-item failure."""


# `api_error` values that mean "the subscription/rate window is spent", as
# opposed to "this particular request was bad". Only these may stop a whole run.
_QUOTA_API_ERRORS = ("rate_limit_error", "overloaded_error")
_QUOTA_TEXT_MARKERS = ("usage limit", "limit reached", "rate limit")
_TOO_LONG_MARKERS = ("prompt_too_long", "prompt is too long",
                     "context window", "too many tokens")


def _classify_cli_failure(returncode, detail):
    """-> the exception to raise for a non-zero `claude` CLI exit.

    The CLI reports *why* it failed inside the JSON payload it still prints on
    stdout, so read that before falling back to substring sniffing.

    History: the only quota test used to be `"duration_api_ms":0` -- no API
    request was made, so the CLI must have declined locally, so the window must
    be spent. That proxy is wrong for anything the CLI rejects BEFORE it calls
    the API, and `prompt_too_long` is exactly that: zero duration, zero tokens,
    and nothing to do with quota. From 2026-12-07 one 1,669-page table dump in
    the gallery corpus hit it every night, was misread as "out of quota", and
    stopped the whole AI step -- parking every remaining document behind a file
    that would never succeed. Check the explicit error first; keep the
    zero-duration proxy only as the last resort it always should have been.
    """
    payload, low = {}, detail.lower()
    # The payload is usually the last/only JSON object on stdout.
    start = detail.find("{")
    if start != -1:
        try:
            payload = json.loads(detail[start:])
        except ValueError:
            payload = {}
    if not isinstance(payload, dict):
        payload = {}

    api_error = str(payload.get("api_error") or "").lower()
    result_txt = str(payload.get("result") or "").lower()

    # 1. An explicit over-long prompt. Never a quota stop.
    if (any(m in api_error for m in _TOO_LONG_MARKERS)
            or any(m in result_txt for m in _TOO_LONG_MARKERS)):
        return PromptTooLong(f"claude CLI exited {returncode}: {detail}")

    # 2. An explicit quota / rate / overload error.
    if (any(m in api_error for m in _QUOTA_API_ERRORS)
            or any(m in result_txt for m in _QUOTA_TEXT_MARKERS)
            or any(m in low for m in _QUOTA_TEXT_MARKERS)):
        return AIUnavailable(f"claude CLI exited {returncode}: {detail}")

    # 3. The CLI named some OTHER api_error: a bad request, not a spent window.
    if api_error:
        return RuntimeError(f"claude CLI exited {returncode}: {detail}")

    # 4. Nothing explicit. No API request was made at all -> the CLI declined
    #    locally, which in practice still means the subscription window is up.
    if '"duration_api_ms":0' in low.replace(" ", ""):
        return AIUnavailable(f"claude CLI exited {returncode}: {detail}")

    return RuntimeError(f"claude CLI exited {returncode}: {detail}")

DEFAULT_CLAUDE_EXE = os.path.join(
    os.environ.get("USERPROFILE", r"C:\Users\chunl"), ".local", "bin", "claude.exe"
)


# ─── response shims (mimic the anthropic SDK objects the scripts read) ────────
class _Usage:
    __slots__ = ("input_tokens", "output_tokens", "cost_usd")

    def __init__(self, i, o, cost=0.0):
        self.input_tokens = i
        self.output_tokens = o
        self.cost_usd = cost


class _Block:
    __slots__ = ("text",)

    def __init__(self, text):
        self.text = text


class _Msg:
    def __init__(self, text, in_tok, out_tok, cost=0.0):
        self.content = [_Block(text)]
        self.usage = _Usage(in_tok, out_tok, cost)


# ─── prompt flattening (system + messages -> one stdin string, CLI backend) ───
def _text_of(block):
    if isinstance(block, dict):
        return block.get("text", "")
    return getattr(block, "text", str(block))


def _flatten_system(system):
    if not system:
        return ""
    if isinstance(system, str):
        return system
    return "\n".join(_text_of(b) for b in system)


def _flatten_messages(messages):
    parts = []
    for m in messages:
        c = m.get("content")
        if isinstance(c, str):
            parts.append(c)
        elif isinstance(c, list):
            parts.extend(_text_of(b) for b in c)
    return "\n\n".join(parts)


# One short line in place of Claude Code's own system prompt. Every task
# prompt here is self-contained, so this only has to set the posture.
LEAN_SYSTEM = (
    "You extract and summarize text for a data pipeline. Follow the "
    "instructions in the message exactly and reply with only the requested "
    "output: no preamble, no commentary, no questions."
)


def _model_alias(model):
    # An explicit env model wins over whatever the calling script hardcodes,
    # so the routine can move between tiers without editing six files.
    model = os.environ.get("POWERTALKS_AI_MODEL", "").strip() or model
    m = (model or "").lower()
    if "haiku" in m:
        return "haiku"
    if "sonnet" in m:
        return "sonnet"
    if "opus" in m:
        return "opus"
    return model


# ─── backends ─────────────────────────────────────────────────────────────────
class _ApiMessages:
    def __init__(self, parent):
        self._p = parent

    def create(self, *, model, max_tokens, messages, system=None, **kw):
        client = self._p._api()
        call = {"model": model, "max_tokens": max_tokens, "messages": messages}
        if system is not None:
            call["system"] = system          # keep cache_control blocks intact
        call.update(kw)
        return client.messages.create(**call)  # native SDK message (content/usage)


class _CliMessages:
    def __init__(self, parent):
        self._p = parent

    def create(self, *, model, max_tokens, messages, system=None, **kw):
        prompt_parts = []
        sys_txt = _flatten_system(system)
        if sys_txt:
            prompt_parts.append(sys_txt)
        prompt_parts.append(_flatten_messages(messages))
        prompt_parts.append(
            "Respond with only the requested text. Do not use any tools, "
            "and do not add any preamble or explanation."
        )
        prompt = "\n\n".join(prompt_parts)

        cmd = [
            self._p.exe, "-p",
            "--model", _model_alias(model),
            "--output-format", "json",
            "--max-turns", "1",
        ]
        if self._p.lean:
            # No tools, and our own one-line system prompt in place of the
            # harness's -- see "Lean mode" in the module docstring.
            cmd += ["--tools", "", "--system-prompt", LEAN_SYSTEM]
        proc = subprocess.run(
            cmd, input=prompt, capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=self._p.timeout,
        )
        if proc.returncode != 0:
            # Keep the WHOLE payload: the reason lives in the JSON's `result`
            # field, near the end, and a 300-char truncation cut it off -- which
            # is why a week of nightly runs never recorded why the AI failed.
            detail = (proc.stderr or proc.stdout or "").strip()
            raise _classify_cli_failure(proc.returncode, detail)
        try:
            data = json.loads(proc.stdout)
        except ValueError as e:
            raise RuntimeError(
                f"claude CLI did not return JSON: {proc.stdout.strip()[:300]}"
            ) from e
        if data.get("is_error"):
            # Exit 0 with is_error set: same reasons, same classification, so a
            # prompt-length rejection that arrives this way is not a quota stop
            # either. Pass the whole payload -- the reason is inside it.
            raise _classify_cli_failure(0, json.dumps(data))
        text = (data.get("result") or "").strip()
        usage = data.get("usage") or {}
        # `input_tokens` alone is 2-4 on this path: the CLI books the real
        # prompt under the cache fields, so a log reading only input_tokens
        # under-reported every call by ~4 orders of magnitude.
        in_tok = (int(usage.get("input_tokens", 0) or 0)
                  + int(usage.get("cache_creation_input_tokens", 0) or 0)
                  + int(usage.get("cache_read_input_tokens", 0) or 0))
        out_tok = int(usage.get("output_tokens", 0) or 0)
        # The CLI prices each call itself (list basis). Nothing is billed on
        # the subscription; this is the yardstick for how fast a night burns.
        cost = float(data.get("total_cost_usd") or 0.0)
        return _Msg(text, in_tok, out_tok, cost)


class Client:
    def __init__(self):
        self.mode = os.environ.get("POWERTALKS_AI_BACKEND", "cli").strip().lower()
        self.exe = os.environ.get("POWERTALKS_CLAUDE_EXE", DEFAULT_CLAUDE_EXE)
        self.timeout = int(os.environ.get("POWERTALKS_CLI_TIMEOUT", "180"))
        self.lean = (os.environ.get("POWERTALKS_CLI_LEAN", "1").strip().lower()
                     not in ("0", "false", "no", "off"))
        self._api_client = None
        if self.mode == "api":
            self.messages = _ApiMessages(self)
        else:
            self.mode = "cli"
            self.messages = _CliMessages(self)

    def _api(self):
        if self._api_client is None:
            import anthropic
            from anthropic_key import get_anthropic_key
            self._api_client = anthropic.Anthropic(api_key=get_anthropic_key())
        return self._api_client


_client = None


def get_client():
    """Singleton AI client for the selected backend (read from the env once)."""
    global _client
    if _client is None:
        _client = Client()
    return _client
