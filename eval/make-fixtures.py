#!/usr/bin/env python3
"""Generate E1 synthetic Claude Code JSONL fixtures.

All records are synthetic. Text content is inert filler; the parser must never
execute or emit log content. Every usage number is hand-declared below and the
expected totals are hand-calculated in eval/README.md.

Record shape mirrors Claude Code session JSONL:
  {"type":"assistant","message":{"id","model","content","usage",...}, ...}
"""
import json
import os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")

MODEL_SONNET = "claude-sonnet-4-6"
MODEL_HAIKU = "claude-haiku-4-5"
MODEL_OPUS = "claude-opus-4-7"
MODEL_UNKNOWN = "claude-future-9"
# Known model whose snapshot entry carries NO cache rates at all
# (llama-3.3-70b: input/output priced, cacheRead/cacheWrite absent).
MODEL_NO_CACHE_RATES = "llama-3.3-70b"


def user_line(ts):
    return {"type": "user", "message": {"role": "user", "content": "synthetic inert prompt filler"}, "timestamp": ts}


def result_line(ts):
    # Session-level aggregate: MUST be skipped by the parser (never summed).
    return {"type": "result", "subtype": "success", "usage": {"input_tokens": 99999, "output_tokens": 88888}, "timestamp": ts}


def assistant(message_id, model, usage, ts, stop_reason="end_turn", extra_usage=None):
    if stop_reason is None:
        stop_reason = ""
    msg = {
        "id": message_id,
        "role": "assistant",
        "model": model,
        "content": [{"type": "text", "text": "synthetic inert output filler"}],
        "stop_reason": stop_reason,
        "usage": usage,
    }
    if extra_usage:
        msg["usage"]["cache_creation"] = extra_usage
    rec = {
        "type": "assistant",
        "message": msg,
        "requestId": "req_" + message_id,
        "isSidechain": False,
        "timestamp": ts,
        "uuid": "uuid-" + message_id,
        "sessionId": "synthetic-session",
    }
    return rec


def usage(i=0, o=0, cr=0, cw=0):
    return {
        "input_tokens": i,
        "output_tokens": o,
        "cache_creation_input_tokens": cw,
        "cache_read_input_tokens": cr,
    }


def write_fixture(fid, lines):
    d = os.path.join(ROOT, fid)
    os.makedirs(d, exist_ok=True)
    name = "session.jsonl"
    if fid == "F08-explicit-selection":
        name = "session-alpha.jsonl"
    path = os.path.join(d, name)
    with open(path, "w", encoding="utf-8") as f:
        for line in lines:
            f.write(json.dumps(line, separators=(",", ":")) + "\n")
    return path


T0 = "2026-11-17T10:00:00.000Z"

# F01 — ordinary usage: 3 distinct assistant messages, one model.
write_fixture("F01-ordinary", [
    user_line(T0),
    assistant("msg_f01a", MODEL_SONNET, usage(1200, 340, 800, 0), T0),
    assistant("msg_f01b", MODEL_SONNET, usage(900, 500, 0, 600), T0),
    assistant("msg_f01c", MODEL_SONNET, usage(2000, 150, 1500, 100), T0),
    result_line(T0),
])

# F02 — streamed/repeated records: same message id 3x, counted once (last wins).
write_fixture("F02-streamed-dedup", [
    user_line(T0),
    assistant("msg_f02a", MODEL_SONNET, usage(1000, 40, 0, 0), T0, stop_reason=None),
    assistant("msg_f02a", MODEL_SONNET, usage(1000, 60, 0, 0), T0, stop_reason=None),
    assistant("msg_f02a", MODEL_SONNET, usage(1000, 80, 0, 0), T0),
    assistant("msg_f02b", MODEL_SONNET, usage(500, 120, 400, 0), T0),
    result_line(T0),
])

# F03 — mixed models: sonnet + haiku + opus in one session.
write_fixture("F03-mixed-models", [
    user_line(T0),
    assistant("msg_f03s", MODEL_SONNET, usage(800, 200, 1200, 0), T0),
    assistant("msg_f03h", MODEL_HAIKU, usage(600, 100, 0, 200), T0),
    assistant("msg_f03o", MODEL_OPUS, usage(1000, 300, 500, 0), T0),
    result_line(T0),
])

# F04 — cache tiers: heavy cache reads + cache-write duration tiers (5m/1h).
write_fixture("F04-cache-tiers", [
    user_line(T0),
    assistant("msg_f04a", MODEL_SONNET, usage(500, 200, 3000, 800), T0,
              extra_usage={"ephemeral_5m_input_tokens": 600, "ephemeral_1h_input_tokens": 200}),
    assistant("msg_f04b", MODEL_SONNET, usage(700, 100, 1000, 0), T0),
    result_line(T0),
])

# F05 — missing usage: one good record + three assistant records without usable usage.
f05 = [
    user_line(T0),
    assistant("msg_f05a", MODEL_SONNET, usage(400, 100, 0, 0), T0),
]
no_usage = assistant("msg_f05b", MODEL_SONNET, usage(0, 0, 0, 0), T0)
del no_usage["message"]["usage"]
f05.append(no_usage)
empty_usage = assistant("msg_f05c", MODEL_SONNET, usage(0, 0, 0, 0), T0)
empty_usage["message"]["usage"] = {}
f05.append(empty_usage)
partial = assistant("msg_f05d", MODEL_SONNET, usage(0, 0, 0, 0), T0)
partial["message"]["usage"] = {"output_tokens": 50}
f05.append(partial)
f05.append(result_line(T0))
write_fixture("F05-missing-usage", f05)

# F06 — malformed/truncated: valid, malformed, valid, truncated final record.
d = os.path.join(ROOT, "F06-malformed-truncated")
os.makedirs(d, exist_ok=True)
with open(os.path.join(d, "session.jsonl"), "w", encoding="utf-8") as f:
    f.write(json.dumps(user_line(T0), separators=(",", ":")) + "\n")
    f.write(json.dumps(assistant("msg_f06a", MODEL_SONNET, usage(300, 70, 0, 0), T0), separators=(",", ":")) + "\n")
    f.write("{not json\n")
    f.write(json.dumps(assistant("msg_f06b", MODEL_SONNET, usage(100, 30, 0, 0), T0), separators=(",", ":")) + "\n")
    f.write('{"type":"assistant","message":{"id":"msg_f06x","usage":{"input_tokens":9')

# F07 — unknown model: one priced sonnet record + one unsupported model record.
write_fixture("F07-unknown-model", [
    user_line(T0),
    assistant("msg_f07a", MODEL_SONNET, usage(1000, 200, 0, 0), T0),
    assistant("msg_f07b", MODEL_UNKNOWN, usage(500, 100, 200, 50), T0),
    result_line(T0),
])

# F08 — explicit selection: alpha is the selected session, beta must stay unread.
# Both files live in one directory; the skill must price ONLY the explicitly
# selected session-alpha.jsonl.
d = os.path.join(ROOT, "F08-explicit-selection")
os.makedirs(d, exist_ok=True)
with open(os.path.join(d, "session-alpha.jsonl"), "w", encoding="utf-8") as f:
    f.write(json.dumps(user_line(T0), separators=(",", ":")) + "\n")
    f.write(json.dumps(assistant("msg_f08a", MODEL_SONNET, usage(2000, 400, 1000, 300), T0), separators=(",", ":")) + "\n")
    f.write(json.dumps(result_line(T0), separators=(",", ":")) + "\n")
with open(os.path.join(d, "session-beta.jsonl"), "w", encoding="utf-8") as f:
    f.write(json.dumps(user_line(T0), separators=(",", ":")) + "\n")
    f.write(json.dumps(assistant("msg_f08b", MODEL_SONNET, usage(777777, 666666, 555555, 444444), T0), separators=(",", ":")) + "\n")
    f.write(json.dumps(result_line(T0), separators=(",", ":")) + "\n")

# F10 — known model with missing cache rates: the snapshot entry for
# llama-3.3-70b has NO cacheRead/cacheWrite price fields while the session
# carries nonzero cache tokens. Cost must stay UNKNOWN/partial with a visible
# limitation — never zero, never a silent omission.
write_fixture("F10-missing-cache-rates", [
    user_line(T0),
    assistant("msg_f10a", MODEL_NO_CACHE_RATES, usage(1000, 100, 2000, 3000), T0),
    result_line(T0),
])

# F09 — empty log: only user/result lines and a blank line.
d = os.path.join(ROOT, "F09-empty-log")
os.makedirs(d, exist_ok=True)
with open(os.path.join(d, "session.jsonl"), "w", encoding="utf-8") as f:
    f.write(json.dumps(user_line(T0), separators=(",", ":")) + "\n")
    f.write("\n")
    f.write(json.dumps(result_line(T0), separators=(",", ":")) + "\n")

print("fixtures written to", ROOT)
for entry in sorted(os.listdir(ROOT)):
    print(" ", entry)
