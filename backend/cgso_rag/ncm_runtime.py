"""NCM (Next-Concept Modeling) summariser, decoded exactly as the official evaluation does.

Runs in the separate `.venv-ncm` environment (torch, omegaconf, transformers and the
vendored NCM code). It imports nothing from the rest of `cgso_rag`, so it loads without
the API's dependencies. Used by `scripts/ncm_server.py` (live summaries) and
`scripts/ncm_eval.py` (offline ROUGE).

The decoding follows `vendor/ncm/scripts/eval_shard.py` for a conditional task (XSum):
the document is cut or right-padded to `prefix_len` GPT-2 tokens; the generator predicts
the code hierarchy coarse to fine; the VQ decoder turns the finest level into token
logits; tokens are picked greedily with the configured frequency, frequency-deficit and
adjacency penalties against the unigram allowance stored in the checkpoint; the text is
cut at the first end-of-text token.

NCM: Kumbong et al., "Next-Concept Modeling: Fast, Parallel Coarse-to-Fine Text
Generation", 2026 (arXiv 2610.14162), MIT licence.
"""

from __future__ import annotations

import sys
import time
from dataclasses import dataclass
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CHECKPOINT = BACKEND_ROOT / "data" / "ncm" / "artifacts" / "xsum"
DEFAULT_CONFIG = BACKEND_ROOT / "vendor" / "ncm" / "config" / "eval" / "xsum.yaml"


@dataclass
class Summary:
    text: str
    seconds: float
    input_tokens: int
    truncated: bool  # the document was longer than the model's input window


class NCMSummariser:
    def __init__(self, checkpoint_dir: Path = DEFAULT_CHECKPOINT, config_path: Path = DEFAULT_CONFIG) -> None:
        import torch
        from omegaconf import OmegaConf
        from transformers import AutoTokenizer

        sys.path.insert(0, str(BACKEND_ROOT / "vendor" / "ncm"))
        from models.next_concept import NextConceptTransformer  # type: ignore
        from tokenization.vqvae_tokenizer import VQVAETokenizer  # type: ignore

        self.torch = torch
        config = OmegaConf.load(config_path)
        config.tokenizer.vqvae.checkpoint_path = str(Path(checkpoint_dir) / config.checkpoints.tokenizer)
        self.tokenizer = VQVAETokenizer.from_config(config.tokenizer)
        self.tokenizer.vqvae = self.tokenizer.vqvae.eval()
        self.generator = NextConceptTransformer(vqvae_local=self.tokenizer.vqvae, config=config.model)
        state = torch.load(Path(checkpoint_dir) / config.checkpoints.generator, map_location="cpu", weights_only=False)
        self.generator.load_state_dict(state["model"], strict=True)
        self.generator.eval()
        self.source_tokenizer = AutoTokenizer.from_pretrained(str(config.tokenizer.pre_tokenizer.model_id))

        generation = config.get("generation") or {}
        self.prefix_len = int(config.model.prefix_len)
        self.temperature = float(generation.get("temperature", 1.0))
        self.top_k = int(generation.get("top_k", 1))
        self.top_p = float(generation.get("top_p", 0.0))
        self.cfg_scale = float(generation.get("cfg_scale", 0.0))
        self.frequency_penalty = float(generation.get("frequency_penalty", 0.0))
        self.frequency_deficit = float(generation.get("frequency_deficit", 0.0))
        adjacency = str(generation.get("adjacency_penalty", "") or "")
        self.adjacency = [float(v) for v in adjacency.split(",")] if adjacency else None
        self.cut_at_eos = bool(generation.get("cut_at_eos", True))
        self.allowance = None
        spec = generation.get("frequency_allowance")
        if spec:
            # "generator.pt:inference.token_unigram": a tensor inside the generator checkpoint.
            path, _, ref = str(spec).partition(":")
            obj = state if path == config.checkpoints.generator else torch.load(
                Path(checkpoint_dir) / path, map_location="cpu", weights_only=False
            )
            for key in ref.split(".") if ref else []:
                obj = obj[key]
            self.allowance = obj.double()
        self.eos = self.tokenizer.pre_tokenizer.eos_token_id
        self.pad = self.tokenizer.pre_tokenizer.pad_token_id

    # ------------------------------------------------------------------ decoding

    def _pick_tokens(self, logits):  # noqa: ANN001, ANN202 - torch tensors
        torch = self.torch
        if self.frequency_penalty <= 0 and not self.adjacency:
            return logits.argmax(-1)
        batch, length, vocab = logits.shape
        scores = logits.double()
        allow = (self.allowance[:vocab] * length)[None, :] if self.allowance is not None else None
        adj_strength = self.adjacency[0] if self.adjacency else 0.0
        adj_window = int(self.adjacency[1]) if self.adjacency and len(self.adjacency) > 1 else 1
        adj_decay = self.adjacency[2] if self.adjacency and len(self.adjacency) > 2 else 1.0
        counts = torch.zeros(batch, vocab, dtype=torch.float64)
        out = torch.empty(batch, length, dtype=torch.long)
        history = []
        for t in range(length):
            step = scores[:, t, :].clone()
            if self.frequency_penalty > 0:
                excess = (counts - allow).clamp_min(0.0) if allow is not None else counts
                step -= self.frequency_penalty * excess
                if self.frequency_deficit > 0 and allow is not None:
                    step += self.frequency_deficit * ((length - t) / length) * (allow - counts).clamp_min(0.0)
            for j, previous in enumerate(reversed(history[-adj_window:])):
                penalty = torch.full((batch, 1), -adj_strength * adj_decay**j, dtype=torch.float64)
                step.scatter_add_(1, previous[:, None], penalty)
            picked = step.argmax(-1)
            out[:, t] = picked
            history.append(picked)
            counts.scatter_add_(1, picked[:, None], torch.ones(batch, 1, dtype=torch.float64))
        return out

    def _decode(self, ids: list[int]) -> str:
        if self.cut_at_eos and self.eos in ids:
            ids = ids[: ids.index(self.eos)]
        kept = [t for t in ids if t not in (self.eos, self.pad)]
        return self.tokenizer.pre_tokenizer.decode(kept, skip_special_tokens=True).strip()

    def summarise(self, document: str) -> Summary:
        torch = self.torch
        started = time.perf_counter()
        ids = self.source_tokenizer(document)["input_ids"]
        prefix = (ids[: self.prefix_len] + [self.pad] * self.prefix_len)[: self.prefix_len]
        with torch.no_grad():
            codes = self.generator.generate(
                None,
                torch.tensor([prefix], dtype=torch.long),
                temperature=self.temperature,
                top_k=self.top_k,
                top_p=self.top_p,
                cfg_scale=self.cfg_scale,
                cfg_null_eos=self.eos,
            )
            _, levels = self.tokenizer.vqvae.vq.idx_to_zhats(codes, return_zlevels=True)
            token_ids = self._pick_tokens(self.tokenizer.vqvae.decoder(levels[-1])).tolist()
        return Summary(
            text=self._decode(token_ids[0]),
            seconds=round(time.perf_counter() - started, 3),
            input_tokens=min(len(ids), self.prefix_len),
            truncated=len(ids) > self.prefix_len,
        )
