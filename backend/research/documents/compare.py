"""Использовать общую реализацию методов на полных резюме."""
from pathlib import Path
import json
from time import perf_counter
from app.services.engineering.activity import analyze, RequestData, neural
from .corpus import DOCS, ROOT, V, R, METHODS, requirements, digest
from .retrieval import context_for


def compare(v: str, r: str, method: str) -> dict:
    """Нормативный контекст может только снять неподтверждённый перенос."""
    start = perf_counter()
    sources = context_for(v) if method=="M4-RAG" else []
    data = RequestData(title=DOCS[v].splitlines()[0], requirements=requirements(DOCS[v]),
                       resume=DOCS[r], method=method.removesuffix("-RAG"))
    outcome = analyze(data, references=sources or None)
    rows = [row.model_dump(exclude_none=True) for row in outcome["rows"]]
    return dict(v=v,r=r,method=method,version=digest(DOCS[v]+DOCS[r]),sources=sources,
                runs=[dict(rows=rows,seconds=round(perf_counter()-start,5))])


def run(method: str, vacancies: list[str], resumes: list[str], out: Path) -> None:
    """Независимые результаты методов, без загрузки эталонов."""
    out.mkdir(exist_ok=True,parents=True)
    if method.startswith("M5"):
        from .llm_run import run as llm
        llm(method,vacancies,resumes,out)
        return
    for v in vacancies:
        for r in resumes:
            target = out/f"{method}_{v}_{r}.json"
            if target.exists():
                raise FileExistsError(target)
            item = compare(v,r,method)
            target.write_text(json.dumps(item,ensure_ascii=False),"utf8")
        print(method,v,flush=True)


if __name__=="__main__":
    import sys
    for name in sys.argv[1:] or METHODS:
        run(name,V,R,ROOT/"results")
