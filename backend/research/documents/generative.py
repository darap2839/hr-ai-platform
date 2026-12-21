"""Прямой локальный ответ с ограничением только синтаксиса и адресов цитат."""
from functools import lru_cache
import os
import string
from .corpus import DOCS, segments, STATES

PROMPT = ("Проанализируй профессиональное соответствие специалиста требованиям вакансии. "
          "Для каждого требования укажи состояние: подтверждается предоставленными сведениями, "
          "противоречит сведениям, недостаточно сведений или обнаружен конфликт. "
          "Приведи исходный фрагмент, на котором основан вывод. Не придумывай отсутствующие сведения")
FORMAT = ("Ответь пятью парами символов без разделителей по порядку требований. "
          "Первый символ S поддержка, N противоречие, U недостаточно сведений, C конфликт. "
          "Второй символ — строчная буква точной цитаты из резюме или - при её отсутствии. "
          "Профессиональный контекст поясняет термины и не свидетельствует об опыте.")
PARAMS = dict(do_sample=False, max_new_tokens=10, num_beams=1, use_cache=True)


@lru_cache(maxsize=1)
def model() -> tuple:
    """Читать только установленный комплект весов."""
    from transformers import AutoModelForCausalLM, AutoTokenizer
    path = os.environ["LLM_DIR"]
    tok = AutoTokenizer.from_pretrained(path, local_files_only=True)
    net = AutoModelForCausalLM.from_pretrained(path, local_files_only=True, use_safetensors=True,
                                              dtype="auto").cpu().eval()
    # Слой за слоем, без второй полной копии модели в памяти.
    import torch
    from torch.ao.quantization import quantize_dynamic
    for layer in net.model.layers:
        quantize_dynamic(layer.float(), {torch.nn.Linear}, dtype=torch.qint8, inplace=True)
    net.model.norm.float()
    net.model.embed_tokens.register_forward_hook(lambda m, args, x: x.float())
    net.lm_head.register_forward_pre_hook(lambda m, args: (args[0].to(m.weight.dtype),))
    return tok, net


def generate(v: str, r: str, sources: list[dict], structured: bool = False) -> dict:
    """Ни эталоны, ни примеры правильных ответов не входят в запрос."""
    import torch
    tok, net = model()
    parts = segments(DOCS[r])
    quotes = dict(zip(string.ascii_lowercase, parts, strict=False))
    if len(parts)!=len(quotes):
        raise ValueError("Слишком много фрагментов")
    prompt = PROMPT+"\n"+FORMAT+"\nВакансия\n"+DOCS[v]+"\nРезюме\n"
    prompt += "\n".join(f"{key}) {part}" for key,part in quotes.items())
    if structured:
        from app.services.engineering.activity import features
        from .corpus import requirements
        prompt += "\nПроверь действие, объект и инструмент по каждому требованию отдельно.\n"
        for name in requirements(DOCS[v]):
            f = features(name)
            prompt += str((f.operation, f.target, f.tool, f.autonomy))+"\n"
    if sources:
        prompt += "\nПрофессиональный контекст\n"+"\n".join(s["text"] for s in sources)
    chat = tok.apply_chat_template([dict(role="user",content=prompt)], tokenize=False, add_generation_prompt=True)
    batch = tok(chat,return_tensors="pt")
    n = batch.input_ids.shape[1]
    choices = [[tok.convert_tokens_to_ids(c) for c in alphabet] for alphabet in (STATES, [*quotes,"-"])]
    # Вычисляем только строки выходной матрицы разрешённого алфавита.
    ids = batch.input_ids
    cache = None
    generated = []
    with torch.inference_mode():
        for step in range(PARAMS["max_new_tokens"]):
            result = net.model(input_ids=ids, past_key_values=cache, use_cache=True)
            cache = result.past_key_values
            allowed = choices[step%2]
            scores = net.lm_head.weight[allowed].float() @ result.last_hidden_state[0,-1].float()
            token = allowed[int(scores.argmax())]
            generated.append(token)
            ids = torch.tensor([[token]])
    raw = tok.decode(generated)
    if len(raw)!=10:
        raise ValueError("Неполный ответ")
    rows = []
    for i in range(0,10,2):
        quote = quotes.get(raw[i+1])
        rows.append(dict(state=STATES[raw[i]],quote=quote))
    return dict(prompt=prompt, raw=raw, rows=rows, model=net.config.model_type)
