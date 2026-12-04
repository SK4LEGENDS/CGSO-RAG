"""Fine-tune Pluto V1.0 from Qwen3.5-2B (text-only), evaluate it, export GGUF.

Runs on a free Kaggle / Colab T4 (16 GB). Not imported by the API or the tests.

Choices that follow the Unsloth Qwen3.5 guide (unsloth.ai/docs/models/qwen3.5/fine-tune):
* 16-bit LoRA, not QLoRA: Unsloth advises against 4-bit training on Qwen3.5. 2B LoRA
  needs about 5 GB VRAM. A T4 has no bf16, so Unsloth trains in fp16 there.
* transformers v5 (Unsloth installs it). The first steps are slow on a T4 while the
  Mamba-style Triton kernels compile; that is expected.
* The chat template used here is the one embedded in the GGUF, so serving matches training.
  Thinking is disabled: the Reader answers directly.

Usage on Kaggle (GPU T4, internet on):
    python training/train_reader.py --smoke                 # 30 steps, proves the stack works
    python training/train_reader.py --epochs 1 --gguf q4_k_m,q5_k_m
    # round 2: continue from the round-1 adapter on the mixed short + long data
    python training/train_reader.py --init-adapter models/pluto-v1.0/pluto-v1.0-lora --lr 1e-4
"""

from __future__ import annotations

import argparse
import json
import random
import re
import shutil
import time
from pathlib import Path

REFUSAL = "The provided passages do not contain the answer."  # keep in sync with cgso_rag.training.sft
CITATION = re.compile(r"\[(\d+)\]")
LONG_WORDS = 12  # a reference longer than this is a long answer, scored by word overlap
WORD = re.compile(r"[a-z0-9]+")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--train", type=Path, default=Path("data/sft/train.jsonl"))
    parser.add_argument("--val", type=Path, default=Path("data/sft/val.jsonl"))
    parser.add_argument("--model", default="unsloth/Qwen3.5-2B")
    parser.add_argument("--name", default="pluto-v1.0")
    parser.add_argument("--out", type=Path, default=Path("/kaggle/working/pluto-v1.0"))
    parser.add_argument("--seq-len", type=int, default=1536)
    parser.add_argument("--epochs", type=float, default=1.0)
    parser.add_argument("--max-steps", type=int, default=-1)
    parser.add_argument("--lr", type=float, default=2e-4)
    parser.add_argument("--rank", type=int, default=16)
    parser.add_argument("--batch", type=int, default=2)
    parser.add_argument("--grad-accum", type=int, default=8)
    parser.add_argument("--eval-samples", type=int, default=200)
    parser.add_argument("--init-adapter", type=Path, default=None, help="continue from a saved LoRA adapter")
    parser.add_argument("--gguf", default="q4_k_m", help="comma list: q4_k_m,q5_k_m,q8_0 (empty = skip)")
    parser.add_argument("--smoke", action="store_true", help="30 steps, 20 eval samples, no GGUF")
    args = parser.parse_args()
    if args.smoke:
        args.max_steps, args.eval_samples, args.gguf = 30, 20, ""
    return args


def render(tokenizer, messages: list[dict], *, with_answer: bool) -> str:  # noqa: ANN001
    turns = messages if with_answer else messages[:-1]
    return tokenizer.apply_chat_template(
        turns, tokenize=False, add_generation_prompt=not with_answer, enable_thinking=False
    )


def word_f1(prediction: str, reference: str) -> float:
    pred, ref = WORD.findall(prediction.lower()), WORD.findall(reference.lower())
    if not pred or not ref:
        return 0.0
    common = sum(min(pred.count(w), ref.count(w)) for w in set(ref))
    if common == 0:
        return 0.0
    precision, recall = common / len(pred), common / len(ref)
    return 2 * precision * recall / (precision + recall)


def score(prediction: str, reference: str, gold: str | None = None) -> dict:
    """Answer match (short) or word F1 (long), refusal correctness and citation match for one example.

    `gold` is the dataset's short answer (SQuAD/HotpotQA): a full answer must still contain it.
    """
    ref_refuse = reference.strip() == REFUSAL
    pred_refuse = REFUSAL.lower().rstrip(".") in prediction.lower()
    ref_answer = CITATION.sub("", reference).strip().rstrip(".").lower()
    pred_answer = CITATION.sub("", prediction).strip().rstrip(".").lower()
    long = (not ref_refuse) and len(ref_answer.split()) > LONG_WORDS
    return {
        "refusal_correct": ref_refuse == pred_refuse,
        "answer_match": (not ref_refuse) and (not long) and bool(ref_answer) and ref_answer in pred_answer,
        "citation_match": set(CITATION.findall(reference)) == set(CITATION.findall(prediction)),
        "answerable": not ref_refuse,
        "long": long,
        "long_f1": word_f1(pred_answer, ref_answer) if long else None,
        "gold_match": (" ".join(gold.lower().rstrip(".").split()) in " ".join(pred_answer.split())) if gold else None,
    }


def evaluate(model, tokenizer, rows: list[dict], limit: int) -> dict:  # noqa: ANN001
    import torch
    from unsloth import FastLanguageModel

    FastLanguageModel.for_inference(model)
    rows = list(rows)
    random.Random(0).shuffle(rows)  # val.jsonl is grouped by source; sample across all of them
    results, latencies, samples = [], [], []
    short_samples = long_samples = 0
    for row in rows[:limit]:
        prompt = render(tokenizer, row["messages"], with_answer=False)
        inputs = tokenizer(text=prompt, return_tensors="pt").to(model.device)
        start = time.perf_counter()
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=320, do_sample=False)
        latencies.append(time.perf_counter() - start)
        prediction = tokenizer.decode(out[0, inputs["input_ids"].shape[1]:], skip_special_tokens=True).strip()
        reference = row["messages"][-1]["content"]
        result = score(prediction, reference, row.get("meta", {}).get("gold"))
        result["source"] = row.get("meta", {}).get("source", "?")
        result["words"] = len(CITATION.sub("", prediction).split())
        results.append(result)
        if result["long"] and long_samples < 4:
            long_samples += 1
            samples.append({"reference": reference, "prediction": prediction})
        elif not result["long"] and short_samples < 4:
            short_samples += 1
            samples.append({"reference": reference, "prediction": prediction})
    short = [r for r in results if r["answerable"] and not r["long"]] or [{"answer_match": False}]
    long = [r["long_f1"] for r in results if r["long"]]
    gold = [r["gold_match"] for r in results if r["gold_match"] is not None]
    answered = [r for r in results if r["answerable"]]
    by_source: dict[str, int] = {}
    for r in results:
        by_source[r["source"]] = by_source.get(r["source"], 0) + 1
    return {
        "n": len(results),
        "by_source": by_source,
        "answer_match": sum(r["answer_match"] for r in short) / len(short),
        "long_answers": len(long),
        "long_word_f1": sum(long) / len(long) if long else None,
        "gold_answer_match": sum(gold) / len(gold) if gold else None,  # full answers that keep the fact
        "mean_answer_words": sum(r["words"] for r in answered) / max(1, len(answered)),
        "refusal_accuracy": sum(r["refusal_correct"] for r in results) / max(1, len(results)),
        "citation_match": sum(r["citation_match"] for r in results) / max(1, len(results)),
        "gpu_seconds_per_answer": sum(latencies) / max(1, len(latencies)),
        "samples": samples,
    }


def main() -> None:
    args = parse_args()
    from unsloth import FastLanguageModel  # noqa: I001 - must be first: Unsloth patches transformers/trl
    from unsloth.chat_templates import train_on_responses_only

    from datasets import load_dataset
    from trl import SFTConfig, SFTTrainer

    args.out.mkdir(parents=True, exist_ok=True)
    model, tokenizer = FastLanguageModel.from_pretrained(
        model_name=args.model,
        max_seq_length=args.seq_len,
        load_in_4bit=False,
        load_in_16bit=True,
        full_finetuning=False,
    )
    model = FastLanguageModel.get_peft_model(
        model,
        r=args.rank,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        lora_alpha=args.rank,
        lora_dropout=0,
        bias="none",
        use_gradient_checkpointing="unsloth",
        random_state=3407,
        max_seq_length=args.seq_len,
    )
    if args.init_adapter:
        # Same rank and target modules as round 1, so the saved LoRA tensors drop straight in.
        from peft import set_peft_model_state_dict
        from safetensors.torch import load_file

        state = load_file(str(args.init_adapter / "adapter_model.safetensors"))
        outcome = set_peft_model_state_dict(model, state)
        unexpected = list(getattr(outcome, "unexpected_keys", []) or [])
        loaded = len(state) - len(unexpected)
        print(f"continued from {args.init_adapter}: {loaded}/{len(state)} LoRA tensors loaded")
        if loaded < len(state) * 0.95:
            raise SystemExit(f"adapter does not match the model; first unexpected keys: {unexpected[:3]}")

    data = load_dataset("json", data_files={"train": str(args.train), "val": str(args.val)})
    data = data.map(lambda row: {"text": render(tokenizer, row["messages"], with_answer=True)})
    print("---- first training example as the model sees it ----")
    print(data["train"][0]["text"])
    print("------------------------------------------------------")

    trainer = SFTTrainer(
        model=model,
        tokenizer=tokenizer,
        train_dataset=data["train"],
        eval_dataset=data["val"],
        args=SFTConfig(
            dataset_text_field="text",
            max_seq_length=args.seq_len,
            per_device_train_batch_size=args.batch,
            gradient_accumulation_steps=args.grad_accum,
            num_train_epochs=args.epochs,
            max_steps=args.max_steps,
            learning_rate=args.lr,
            lr_scheduler_type="cosine",
            warmup_ratio=0.03,
            logging_steps=10,
            eval_strategy="steps" if not args.smoke else "no",
            eval_steps=200,
            save_steps=500,
            save_total_limit=2,
            optim="adamw_8bit",
            weight_decay=0.01,
            seed=3407,
            dataset_num_proc=1,
            output_dir=str(args.out / "checkpoints"),
            report_to="none",
        ),
    )
    # Loss only on the assistant turn: the model learns to answer, not to repeat passages.
    trainer = train_on_responses_only(
        trainer,
        instruction_part="<|im_start|>user\n",
        response_part="<|im_start|>assistant\n",
    )
    stats = trainer.train()

    val_rows = [json.loads(line) for line in args.val.read_text(encoding="utf-8").splitlines() if line.strip()]
    report = {
        "base_model": args.model,
        "init_adapter": str(args.init_adapter) if args.init_adapter else None,
        "name": args.name,
        "train_examples": len(data["train"]),
        "train_seconds": stats.metrics.get("train_runtime"),
        "final_train_loss": stats.metrics.get("train_loss"),
        "eval": evaluate(model, tokenizer, val_rows, args.eval_samples),
    }
    (args.out / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

    adapter_dir = args.out / f"{args.name}-lora"
    model.save_pretrained(str(adapter_dir))
    tokenizer.save_pretrained(str(adapter_dir))
    shutil.make_archive(str(adapter_dir), "zip", str(adapter_dir))  # one file to download
    for method in [m.strip() for m in args.gguf.split(",") if m.strip()]:
        target = args.out / f"{args.name}-{method}"
        model.save_pretrained_gguf(str(target), tokenizer, quantization_method=method)
        # Unsloth writes the GGUF files to a sibling "<target>_gguf" folder, not into target.
        found = [*target.glob("*.gguf"), *Path(f"{target}_gguf").glob("*.gguf")]
        for gguf in found:
            # Qwen3.5 is multimodal: an export may also write the vision projector (mmproj).
            # The text Reader does not need it; keep it under its own name for the image phase.
            suffix = "mmproj" if "mmproj" in gguf.name.lower() else method.upper()
            final = args.out / f"{args.name}-{suffix}.gguf"
            gguf.replace(final)
            print(f"wrote {final} ({final.stat().st_size / 1e9:.2f} GB)")


if __name__ == "__main__":
    main()
