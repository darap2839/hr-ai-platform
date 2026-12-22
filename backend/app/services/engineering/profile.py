"""Проекции для кадровых карточек без изменения научной оценки."""
import re
from .activity import fragments, features
from .matching import decompose
from app.schemas.engineering import RequestData


def profile(data: RequestData) -> dict:
    """Выводить только признаки, связанные с конкретной фразой."""
    items = []
    seen = set()
    for e in fragments(data.resume, "Резюме"):
        if (e.text,e.context) in seen:
            continue
        seen.add((e.text,e.context))
        equipment = re.findall(r"\b(?:осциллограф|мультиметр|анализатор|генератор|паяльн\w+ станци|микроконтроллер)\w*",e.text,re.I)
        if not (e.operation or e.tool or e.technology or e.period or equipment or e.outcome):
            continue
        items.append(dict(**e.model_dump(), equipment=equipment))
    requirements = []
    for r in decompose(data.title, data.requirements).requirements:
        requirements.append(dict(name=r.name,mandatory=r.mandatory,**features(r.name).model_dump()))
    return dict(items=items,requirements=requirements)
