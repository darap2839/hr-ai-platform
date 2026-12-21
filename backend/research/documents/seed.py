"""Добавить учебные пары только на выделенный стенд."""
import os
from app.database import SessionLocal
from app.models.db_models import CandidateModel, VacancyModel
from .corpus import DOCS, requirements


def seed() -> None:
    """Повторный запуск пропускает существующие учебные записи."""
    if os.getenv("ALLOW_SYNTHETIC_DEMO") != "1":
        raise RuntimeError("Укажите ALLOW_SYNTHETIC_DEMO=1 на отдельной учебной БД")
    with SessionLocal.begin() as db:
        for v in ("V1","V2","V3","V7","V8"):
            title = DOCS[v].splitlines()[0]+" · Учебная"
            if not db.query(VacancyModel).filter_by(title=title).first():
                db.add(VacancyModel(title=title, department="Учебная лаборатория", description=DOCS[v],
                                    required_skills=",".join(requirements(DOCS[v]))))
        for i in [1,2,3,4,5,6,13,14,15,16]:
            email = f"synthetic-{i}@example.org"
            text = DOCS[f"R{i:02}"]
            name = text.splitlines()[1] if i<13 else text.splitlines()[0].split(" · ")[1].capitalize()
            if not db.query(CandidateModel).filter_by(email=email).first():
                db.add(CandidateModel(full_name=f"{name} · Профиль {i:02}",email=email,resume_text=text))


if __name__ == "__main__":
    seed()
