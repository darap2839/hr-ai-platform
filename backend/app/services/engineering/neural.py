"""Локальные модели загружаются только по запросу."""
import os
from functools import lru_cache
from pathlib import Path
from typing import Any


@lru_cache(maxsize=2)
def load(kind: str) -> tuple[Any, Any]:
    """Загрузить проверенный локальный каталог без доступа к Hub."""
    path = os.getenv(kind + "_DIR")
    if not path or not Path(path).is_dir():
        raise ValueError(f"Нет каталога {kind}_DIR")
    from transformers import AutoModel, AutoModelForSequenceClassification, AutoTokenizer
    cls = AutoModel if kind == "E5" else AutoModelForSequenceClassification
    return (AutoTokenizer.from_pretrained(path, local_files_only=True),
            cls.from_pretrained(path, local_files_only=True, use_safetensors=True).cpu().eval())


@lru_cache(maxsize=1)
def availability() -> dict:
    """Проверить конфигурацию без загрузки весов."""
    from importlib.util import find_spec
    return {k: bool(os.getenv(k + "_DIR") and all(
                    (Path(os.environ[k + "_DIR"]) / f).is_file()
                    for f in ("config.json", "model.safetensors", "tokenizer.json"))
                    and find_spec("torch") and find_spec("transformers")) for k in ("E5", "NLI")}


def similarities(query: str, passages: list[str]) -> list[float]:
    """E5, masked mean pooling, cosine."""
    tok, model = load("E5")
    import torch
    texts = ["query: " + query] + ["passage: " + t for t in passages]
    vectors = []
    with torch.inference_mode():
        for i in range(0, len(texts), 8):
            batch = tok(texts[i:i+8], padding=True, truncation=True, max_length=512, return_tensors="pt")
            mask = batch.attention_mask.unsqueeze(-1)
            vectors.append((model(**batch).last_hidden_state * mask).sum(1) / mask.sum(1))
        v = torch.nn.functional.normalize(torch.cat(vectors))
        if v.shape[1] != 384:
            raise ValueError("E5: expected 384")
        return (v[1:] @ v[0]).tolist()


def infer(text: str, hypothesis: str) -> str:
    """Порядок классов определяется конфигурацией модели."""
    tok, model = load("NLI")
    import torch
    labels = {int(i): s.lower() for i, s in model.config.id2label.items()}
    if set(labels.values()) != {"entailment", "neutral", "contradiction"}:
        raise ValueError("NLI id2label")
    with torch.inference_mode():
        batch = tok(text, hypothesis, truncation="only_first", max_length=512, return_tensors="pt")
        return labels[model(**batch).logits.argmax().item()]
