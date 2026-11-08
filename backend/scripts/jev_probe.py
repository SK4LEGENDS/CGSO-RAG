"""Probe the live Jev decisions endpoint.

Schema source: OpenRouter Alpha.Decisions docs — typed `questions` plus a free-form
`state`. This probe prints the exact status and body; it never prints the key.

    .venv\\Scripts\\python scripts\\jev_probe.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from cgso_rag.config import get_api_key, load_config  # noqa: E402

PATHS = [
    "https://openrouter.ai/api/alpha/decisions",
    "https://openrouter.ai/api/v1/alpha/decisions",
]

GATE_BODY = {
    "model": "typesafe/jev-1.13",
    "questions": {
        "action": {
            "type": "choice",
            "instructions": (
                "A retrieval-augmented pipeline has drafted an answer. "
                "Which action should the decision gate take next?"
            ),
            "criteria": {
                "accept": "The answer is correct and confident; return it without extra work.",
                "re-retrieve": "The answer is roughly right but missing context; fetch more evidence.",
                "verify": "Specific claims may be wrong; check them against the sources.",
                "regenerate": "The answer is off track; rewrite the query and generate again.",
            },
        },
    },
    "state": {
        "question": "How is the composite confidence score computed?",
        "query_class": "factoid",
        "confidence": 0.64,
        "signals": {"ets": 0.90, "scs": 0.75, "rsg": 0.07},
        "thresholds": {"high": 0.80, "mid": 0.55, "low": 0.35},
        "retrievals": 1,
    },
}


def main() -> None:
    config = load_config()
    key = get_api_key(config.jev.api_key_env)
    if not key:
        raise SystemExit("no key")

    for path in PATHS:
        print(f"\n=== POST {path} ===")
        try:
            response = httpx.post(
                path,
                json=GATE_BODY,
                headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                timeout=45.0,
            )
        except Exception as error:  # noqa: BLE001
            print("request failed:", error)
            continue

        print("status:", response.status_code)
        print("body:", response.text[:1500])
        if response.status_code == 200:
            print("\nparsed:", json.dumps(response.json(), indent=2)[:1500])
            break


if __name__ == "__main__":
    main()
