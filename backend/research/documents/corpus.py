"""Изолированный контрольный корпус. Рабочие таблицы кандидатов не используются."""
from pathlib import Path
import hashlib
import re

ROOT = Path(__file__).parent
FILES = ROOT/"texts"
DOCS = {p.stem:p.read_text("utf8") for p in sorted(FILES.glob("*.txt"))}
V = [k for k in DOCS if k.startswith("V") and int(k[1:]) <= 6]
R = [k for k in DOCS if k.startswith("R") and int(k[1:]) <= 12]
SETS = {"Разработка": (V[:2], R[:4]), "Настройка": (V[2:], R[4:]),
        "Новая проверка": (["V7","V8"], ["R13","R14","R15","R16"]), "Архив": (V,R)}
STATES = dict(S="supported", N="contradicted", U="unknown", C="conflict")
METHODS = ["M0","M1","M2","M3","rules","M4","M4-RAG","M5","M5-RAG","M5-Struct","M5-Check"]


def digest(text: str) -> str:
    """Устойчивая версия входа."""
    return hashlib.sha256(text.encode()).hexdigest()


def requirements(text: str) -> list[str]:
    """Декомпозиция локального раздела вакансии с сохранением обязательности."""
    rows = [a.replace("-","")+b for a,b in re.findall(r"^([*-]) (.+)$",text,re.M)]
    if len(rows)!=5:
        raise ValueError("Ожидаются пять требований")
    return rows


def segments(text: str) -> list[str]:
    """Предложения в порядке следования для адресации цитат."""
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+",text) if s.strip()]
