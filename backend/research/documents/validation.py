"""Воспроизвести ограниченный прогон с новым идентификатором без перезаписи архива."""
from uuid import uuid4

from app.api.research import Plan, execute, jobs, guard
from .corpus import METHODS, SETS


def validate() -> str:
    """Запустить ту же задачу, что и в разделе исследований."""
    vacancies, resumes = SETS["Новая проверка"]
    key = uuid4().hex
    guard.acquire()
    jobs[key] = {"status":"running"}
    execute(key, Plan(methods=METHODS,vacancies=vacancies,resumes=resumes))
    if jobs[key]["status"] != "done":
        raise RuntimeError(jobs[key])
    return key


if __name__ == "__main__":
    print(validate())
