"""Deterministic hashing embeddings.

The demo must run without a GPU or a 400 MB sentence-transformers download, but
the index format must stay compatible with a real embedder. `HashingEmbedder`
maps tokens (unigrams and bigrams) into a fixed-width vector with signed hashes —
a standard hashing-trick embedding. Swapping in a transformer encoder later only
requires satisfying the same `embed` / `embed_many` interface.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable

import numpy as np

TOKEN_RE = re.compile(r"[a-z0-9][a-z0-9'\-]*")


def tokenize(text: str) -> list[str]:
    return TOKEN_RE.findall(text.lower())


class HashingEmbedder:
    """Signed hashing-trick embedder over document tokens."""

    name = "hashing-unigram-v2"

    def __init__(self, dim: int = 384) -> None:
        if dim <= 0:
            raise ValueError("dim must be positive")
        self.dim = dim

    @staticmethod
    def _hash(token: str) -> tuple[int, float]:
        digest = hashlib.blake2b(token.encode("utf-8"), digest_size=8).digest()
        value = int.from_bytes(digest, "big")
        index = value % 1_000_003
        sign = 1.0 if (value >> 63) & 1 else -1.0
        return index, sign

    def embed(self, text: str) -> np.ndarray:
        vector = np.zeros(self.dim, dtype=np.float32)
        features: Iterable[str] = tokenize(text)
        for feature in features:
            index, sign = self._hash(feature)
            vector[index % self.dim] += sign

        norm = float(np.linalg.norm(vector))
        if norm > 0:
            vector /= norm
        return vector

    def embed_many(self, texts: list[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)
        return np.vstack([self.embed(text) for text in texts])

    def similarity(self, left: str, right: str) -> float:
        a = self.embed(left)
        b = self.embed(right)
        return float(np.clip(np.dot(a, b), -1.0, 1.0))
