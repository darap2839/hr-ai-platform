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


def sections(text: str, section: str) -> list[tuple[str,str]]:
    """Удерживать заголовок пункта при переносе длинного абзаца."""
    import textwrap
    current = section
    chunks = []
    for part in re.split(r"\n+|(?=§\s*\d)",text):
        part = part.strip()
        if not part:
            continue
        heading = re.match(r"^(?:§\s*\d+|(?:раздел|статья)\s+\S+|трудовая функция|[0-9]+(?:\.[0-9]+)*\.?\s)",part,re.I)
        if heading:
            current = part[:100]
        if re.search(r"@|(?:\+?\d[\s()\-]*){10,}|(?:^|\s)(?:ул\.|улица|телефон|адрес|e-mail)\s*",part,re.I):
            continue
        chunks.extend((current,x) for x in textwrap.wrap(part, width=800))
    if not chunks:
        raise ValueError("Нет разрешённых текстовых фрагментов")
    return chunks


def registry() -> list[dict]:
    """Выделить назначение источника. Учебные тексты изолированы от нормативных."""
    records = []
    for c in CARDS:
        standard = c["number"].startswith("ГОСТ")
        records.append(dict(c, category="ГОСТ и ЕСКД" if standard else c["category"],
                            scope="результат" if standard else "регулирование" if c["number"].endswith("ФЗ") else "квалификация"))
    for key, body in DOCS.items():
        if key.startswith(("D","V")):
            records.append(dict(id=key, title=body.splitlines()[0], number=key, area="Учебный пример",
                                category="Должностные инструкции" if key.startswith("D") else "Требования предприятия",
                                scope="квалификация", url="texts/"+key+".txt", edition=digest(body), date=None,
                                section="Демонстрация", comment=body))
    records.append(dict(id="process", title="Учебная карта подготовки платы", number="Демо",
                        category="Технологическая документация", scope="процесс", url="texts/process.txt",
                        area="Учебный пример", edition=digest(DOCS["process"]), date=None,
                        section="Передача в изготовление", comment=DOCS["process"]))
    return records


def index(originals: Path | None = None) -> None:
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
        for card in registry():
            doc = card["id"]
            original = json.dumps(card,ensure_ascii=False,sort_keys=True)
            paths = [originals/(doc+ext) for ext in (".pdf",".docx",".txt")] if originals else []
            paths = [path for path in paths if path.is_file()]
            if len(paths)>1:
                raise ValueError("Неоднозначный оригинал")
            raw = paths[0].read_bytes() if paths else original.encode()
            version = digest(original+hashlib.sha256(raw).hexdigest()) if paths else digest(original)
            name = paths[0].name if paths else "card.json"
            key = f"{doc}/{version}."+name.split(".")[-1]
            store.put_object(BUCKET,key,BytesIO(raw),len(raw))
            conn.execute(text("""INSERT INTO research_sources VALUES (:id,:v,CAST(:meta AS jsonb),:key)
                ON CONFLICT(id) DO UPDATE SET version=excluded.version, metadata=excluded.metadata,
                object_key=excluded.object_key"""),dict(id=doc,v=version,meta=original,key=key))
            extracted = TextExtractionService.extract_text(raw,name if paths else "card.txt")
            if not extracted:
                raise ValueError("Нет текста в "+name)
            body = extracted if paths else json.loads(extracted)["comment"]
            for j,(section,part) in enumerate(sections(body,card["section"])):
                content = card["title"]+". "+part
                fragment = f"{doc}/{j}"
                payload = dict(document=doc,fragment=fragment,version=version,source=card["url"],
                               section=section,scope=card["scope"],edition=card["edition"],
                               date=card.get("date"),title=card["title"],category=card["category"],area=card["area"],
                               model=fingerprint(),text_hash=digest(content),text=content,number=card["number"])
                points.append(m.PointStruct(id=str(uuid.uuid5(uuid.NAMESPACE_URL,COLLECTION+fragment)),
                              vector=encode([content],"passage")[0],payload=payload))
        db.upsert(COLLECTION,points=points,wait=True)
        db.delete(COLLECTION,points_selector=m.Filter(must_not=[m.HasIdCondition(has_id=[p.id for p in points])]),wait=True)
        conn.execute(text("DELETE FROM research_sources WHERE NOT (id=ANY(:ids))"),dict(ids=[c["id"] for c in registry()]))
    context_for.cache_clear()
    print(db.count(COLLECTION,exact=True).count)


def retrieve(title: str, names: list[str], *, educational: bool = False) -> list[dict]:
    """По одному первому результату на требование, без фильтра по эталону."""
    from qdrant_client import models as m
    hits = []
    for query in encode([title+". "+name.lstrip("*") for name in names],"query"):
        points = client().query_points(COLLECTION,query=query,limit=1,with_payload=True,
            query_filter=m.Filter(must=[m.FieldCondition(key="model",match=m.MatchValue(value=fingerprint())),
                m.FieldCondition(key="document",match=m.MatchAny(any=[c["id"] for c in (registry() if educational else CARDS)]))])).points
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
    import sys
    index(Path(sys.argv[1]) if len(sys.argv)>1 else None)
    print(context_for("V1")[0]["fragment"])
