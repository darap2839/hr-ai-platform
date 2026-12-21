"""Закрытый индекс аналитических карточек исследования."""
import json
import hashlib
import os
import re
import uuid
from io import BytesIO
from functools import lru_cache
from pathlib import Path
from .corpus import ROOT, DOCS, requirements, digest

CARDS = json.loads((ROOT/"sources.json").read_text("utf8"))
COLLECTION = "research_norms_v1"
BUCKET = "research-norms"


@lru_cache
def fingerprint() -> str:
    """Привязать поиск к тем же весам и токенизатору."""
    h = hashlib.sha256()
    for file in ("model.safetensors", "config.json", "tokenizer.json"):
        with (Path(os.environ["E5_DIR"])/file).open("rb") as stream:
            for block in iter(lambda: stream.read(1048576), b""):
                h.update(block)
    return h.hexdigest()


def encode(texts: list[str], prefix: str) -> list:
    """E5, маскированное среднее и нормирование."""
    import torch
    from app.services.engineering.neural import load
    tok, model = load("E5")
    batch = tok([prefix+": "+s for s in texts], padding=True, truncation=True, max_length=512, return_tensors="pt")
    with torch.inference_mode():
        hidden = model(**batch).last_hidden_state
        mask = batch.attention_mask.unsqueeze(-1)
        vectors = torch.nn.functional.normalize((hidden*mask).sum(1)/mask.sum(1))
        if vectors.shape[1]!=384:
            raise ValueError("Нужна размерность 384")
        return vectors.tolist()


@lru_cache
def client():
    """Подключиться только к исследовательской коллекции."""
    from qdrant_client import QdrantClient
    return QdrantClient(url=os.environ["RESEARCH_QDRANT"], check_compatibility=False)


def index() -> None:
    """Загрузить контролируемый реестр без резюме и контактных данных."""
    from minio import Minio
    from qdrant_client import models as m
    from sqlalchemy import text
    from app.database import engine
    from app.services.text_extraction_service import TextExtractionService
    store = Minio(os.environ["RESEARCH_MINIO"], access_key=os.environ["MINIO_ROOT_USER"],
                  secret_key=os.environ["MINIO_ROOT_PASSWORD"],secure=False)
    if not store.bucket_exists(BUCKET):
        store.make_bucket(BUCKET)
    db = client()
    if not db.collection_exists(COLLECTION):
        db.create_collection(COLLECTION,vectors_config=m.VectorParams(size=384,distance=m.Distance.COSINE))
    if db.get_collection(COLLECTION).config.params.vectors.size!=384:
        raise ValueError("Несовместимая коллекция")
    points = []
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE IF NOT EXISTS research_sources (id text primary key, version text, metadata jsonb, object_key text)"))
        for card in CARDS:
            doc = card["id"]
            original = json.dumps(card,ensure_ascii=False,sort_keys=True)
            version = digest(original)
            key = f"{doc}/{version}.json"
            raw = original.encode()
            store.put_object(BUCKET,key,BytesIO(raw),len(raw),content_type="application/json")
            conn.execute(text("""INSERT INTO research_sources VALUES (:id,:v,CAST(:meta AS jsonb),:key)
                ON CONFLICT(id) DO UPDATE SET version=excluded.version, metadata=excluded.metadata,
                object_key=excluded.object_key"""),dict(id=doc,v=version,meta=original,key=key))
            parsed = json.loads(TextExtractionService.extract_text(raw,"card.txt"))
            for j,part in enumerate(re.split(r"\n+|(?=§\s*\d)",parsed["comment"])):
                if not part.strip():
                    continue
                content = parsed["title"]+". "+part
                if re.search(r"@|\+7[\d (]|ул\.|телефон",content,re.I):
                    raise ValueError("Удалите контакты")
                fragment = f"{doc}/{j}"
                payload = dict(document=doc,fragment=fragment,version=version,source=card["url"],
                               section=card["section"],category=card["category"],area=card["area"],
                               model=fingerprint(),text_hash=digest(content),text=content,number=card["number"])
                points.append(m.PointStruct(id=str(uuid.uuid5(uuid.NAMESPACE_URL,COLLECTION+fragment)),
                              vector=encode([content],"passage")[0],payload=payload))
        db.upsert(COLLECTION,points=points,wait=True)
        db.delete(COLLECTION,points_selector=m.Filter(must_not=[m.HasIdCondition(has_id=[p.id for p in points])]),wait=True)
        conn.execute(text("DELETE FROM research_sources WHERE NOT (id=ANY(:ids))"),dict(ids=[c["id"] for c in CARDS]))
    print(db.count(COLLECTION,exact=True).count)


def retrieve(title: str, names: list[str]) -> list[dict]:
    """По одному первому результату на требование, без фильтра по эталону."""
    from qdrant_client import models as m
    hits = []
    for query in encode([title+". "+name.lstrip("*") for name in names],"query"):
        points = client().query_points(COLLECTION,query=query,limit=1,with_payload=True,
            query_filter=m.Filter(must=[m.FieldCondition(key="model",match=m.MatchValue(value=fingerprint()))])).points
        if not points:
            raise ValueError("Нет фрагментов для текущей модели")
        hit = points[0]
        if digest(hit.payload["text"])!=hit.payload["text_hash"]:
            raise ValueError("Нарушена целостность")
        hits.append(dict(**hit.payload,score=hit.score))
    return hits


@lru_cache(maxsize=6)
def context_for(v: str) -> list[dict]:
    """Повторно использовать поиск по одной версии вакансии в пределах прогона."""
    return retrieve(DOCS[v].splitlines()[0],requirements(DOCS[v]))


if __name__=="__main__":
    index()
    print(context_for("V1")[0]["fragment"])
