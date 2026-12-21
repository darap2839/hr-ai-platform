"""Парные повторы локальной LLM без разметки в контексте."""
import json
from time import perf_counter
from pathlib import Path
from .corpus import ROOT, DOCS, V, R, digest
from .generative import generate, model, PARAMS, PROMPT, FORMAT
import hashlib
import os


def run(method: str, vacancies: list[str], resumes: list[str], out: Path) -> None:
    """Сохранить ответы по мере вычисления. Два реальных жадных прохода."""
    from importlib.metadata import version
    model()
    with (Path(os.environ["LLM_DIR"])/"model.safetensors").open("rb") as stream:
        weights = hashlib.file_digest(stream, "sha256").hexdigest()
    info = dict(model="Qwen2.5-0.5B-Instruct", weights=weights, parameters=PARAMS, prompt=PROMPT,
                syntax=FORMAT, precision="dynamic int8 linear layers, bf16 embedding and head",
                torch=version("torch"),transformers=version("transformers"))
    out.mkdir(exist_ok=True, parents=True)
    (out/(method+".json")).write_text(json.dumps(info,ensure_ascii=False,indent=2),"utf8")
    for v in vacancies:
        context = []
        if method=="M5-RAG":
            from .retrieval import context_for
            context = context_for(v)
        sources = list({hit["fragment"]:hit for hit in context}.values())
        for r in resumes:
            target = out/f"{method}_{v}_{r}.json"
            if target.exists():
                raise FileExistsError(target)
            runs = []
            for _ in range(2):
                start = perf_counter()
                response = generate(v,r,sources,structured=method in ("M5-Struct","M5-Check"))
                if method=="M5-Check":
                    from app.services.engineering.activity import analyze, RequestData
                    from .corpus import requirements
                    for name, row in zip(requirements(DOCS[v]),response["rows"]):
                        if row["state"]!="unknown":
                            verdict = analyze(RequestData(requirements=[name],resume=row["quote"] or ""))["rows"][0]
                            row["check"] = verdict.state
                            if row["state"] != verdict.state:
                                row["state"] = "unknown"
                response["seconds"] = round(perf_counter()-start,5)
                runs.append(response)
            data = dict(v=v,r=r,method=method,version=digest(DOCS[v]+DOCS[r]),runs=runs,sources=context)
            target.write_text(json.dumps(data,ensure_ascii=False),"utf8")
            print(method,v,r,flush=True)


if __name__=="__main__":
    import sys
    run(sys.argv[1],V,R,ROOT/"results")
