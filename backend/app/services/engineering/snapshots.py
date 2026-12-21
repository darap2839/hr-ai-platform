"""Краткоживущие снимки на один процесс. Доступ всегда ограничен субъектом Keycloak."""
from collections import OrderedDict
from datetime import datetime, timezone
from threading import RLock
from time import monotonic
from uuid import uuid4

from fastapi.encoders import jsonable_encoder

from app.schemas.engineering import RequestData
from . import activity, neural

TTL = 1800
LIMIT = 48
_store: OrderedDict[str, tuple[float, str, str, dict]] = OrderedDict()
_lock = RLock()


def prune() -> None:
    """Удалить истёкшие записи перед чтением или вставкой под блокировкой."""
    for key in list(_store):
        if _store[key][0] <= monotonic():
            del _store[key]


def get(subject: str, identifier: str) -> dict | None:
    """Не раскрывать факт существования чужих протоколов."""
    with _lock:
        prune()
        item = _store.get(identifier)
        return item[3] if item and item[1] == subject else None


def snapshot(subject: str, request: RequestData) -> dict:
    """Зафиксировать вход, метод, результат и историю без повторной оценки при экспорте."""
    version = "engineering-legacy" if request.demo or request.method not in ("M4","rules") else activity.VERSION
    references = None
    if request.use_context:
        if request.method != "M4" or request.demo or not request.requirements:
            raise ValueError("Для контекста требуется комплексный анализ")
        from research.documents.retrieval import retrieve
        try:
            references = retrieve(request.title, [n for n in request.requirements if n.strip().strip("*").strip()])
        except Exception as exc:
            from fastapi import HTTPException
            raise HTTPException(503, "Источники недоступны. Выберите анализ без базы знаний.") from exc
        version += "-RAG"
    key = str(references) + version + request.model_dump_json() + str(neural.availability())
    with _lock:
        prune()
        for _, owner, cached_key, result in _store.values():
            if owner == subject and key == cached_key:
                return result
    previous = get(subject, request.previous_id) if request.previous_id else None
    outcome = jsonable_encoder(activity.analyze(request, references=references))
    history = []
    raw = request.model_dump(exclude={"previous_id"})
    if previous:
        before = previous["input"]
        if (all(before[k] == v for k,v in raw.items() if k != "answers")
                and before["answers"] == raw["answers"][:-1]):
            history = previous["history"] + [
                {k: previous[k] for k in ("analysis_id","created_at","method","interval","questions","blockers","counts")}]
    identifier = uuid4().hex
    outcome.update(analysis_id=identifier, created_at=datetime.now(timezone.utc).isoformat(),
                   version=version, input=raw, history=history,
                   limitation="Оценка отражает описанные действия. Самоотчёт не прошёл независимую проверку. Решение принимает специалист.")
    with _lock:
        _store[identifier] = (monotonic()+TTL,subject,key,outcome)
        while len(_store)>LIMIT:
            _store.popitem(last=False)
    return outcome
