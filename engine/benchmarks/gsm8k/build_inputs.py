"""使用本地 Qwen3.5-9B 分词器和生产模板重建 GSM8K 评测输入。"""
# 修改：移除原服务器的固定目录，保留原评测协议。
import argparse
import hashlib
import json
from datetime import date
from pathlib import Path


def main():
    # 修改：运行时明确指定原始题库、模型及独立输出目录。
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--src", type=Path, required=True, help="存放 full-tasks.json 和 plan.json 的目录")
    parser.add_argument("--model", type=Path, required=True, help="Qwen3.5-9B 模型目录")
    parser.add_argument("--out", type=Path, required=True, help="评测文件输出目录")
    args = parser.parse_args()
    from transformers import AutoTokenizer

    SRC = args.src.resolve(strict=True)
    OUT = args.out.resolve()
    MODEL = str(args.model.resolve(strict=True))
    CHAT_TEMPLATE = str(Path(MODEL) / "chat_template.jinja")
    MAX_NEW = 512
    CTX = 131072

    tasks_raw = (SRC / "full-tasks.json").read_bytes()
    tasks = json.loads(tasks_raw)
    plan = json.loads((SRC / "plan.json").read_bytes())
    suffix = plan["prompt_suffix"]
    # 修改：不依赖 assert，校验固定题量和驱动所需的完整问答字段。
    if not isinstance(tasks, list) or len(tasks) != 1319:
        raise ValueError("GSM8K 需要 1319 道题")
    if not all(isinstance(t, dict) and isinstance(t.get("question"), str)
               and isinstance(t.get("answer"), str) for t in tasks):
        raise ValueError("每道题都必须包含字符串 question 和 answer")

    # 修改：只使用指定目录内的分词器和模板，不下载模型或执行远程代码。
    tok = AutoTokenizer.from_pretrained(MODEL, local_files_only=True, trust_remote_code=False)
    production_template = Path(CHAT_TEMPLATE).read_text(encoding="utf-8")

    def encode(template=None):
        out = []
        for t in tasks:
            kw = dict(tokenize=False, add_generation_prompt=True, enable_thinking=False)
            if template is not None:
                kw["chat_template"] = template
            txt = tok.apply_chat_template([{"role": "user", "content": t["question"] + suffix}], **kw)
            out.append(tok.encode(txt, add_special_tokens=False))
        return out

    ids_default = encode()
    ids_prod = encode(production_template)
    template_match = ids_default == ids_prod
    ids = ids_prod if not template_match else ids_default

    maxlen = max(len(x) for x in ids)
    # 修改：保留原有两个长度限制，使用 python -O 时也生效。
    if maxlen + MAX_NEW > CTX:
        raise ValueError("prompt+max_new exceeds ctx")
    if maxlen + MAX_NEW > 4096:
        raise ValueError("prompt+max_new exceeds legacy 4096 window")

    payload = (json.dumps(ids) + "\n").encode()

    prov = dict(
        created=date.today().isoformat(),  # 修改：记录本次实际生成日期。
        model=MODEL,
        tokenizer=type(tok).__name__,
        tokenizer_vocab=tok.vocab_size,
        chat_template=CHAT_TEMPLATE,
        tasks_source=str(SRC / "full-tasks.json"),
        tasks_sha256=hashlib.sha256(tasks_raw).hexdigest(),
        input_sha256=hashlib.sha256(payload).hexdigest(),
        n_tasks=len(tasks),
        prompt_suffix=suffix,
        enable_thinking=False,
        max_new_tokens=MAX_NEW,
        ctx=CTX,
        max_prompt_tokens=maxlen,
        template_check_default_vs_production=("identical" if template_match else "DIFFERS"),
        note_thinking="enable_thinking=False 生效，但 Qwen3.5 模板仍渲染空 <think>\n\n</think>；strict #### 打分不受影响",
        why_rebuilt="按本地模型的分词器和生产模板重新编码",
        gpu_inference_executed=False,
    )
    # 修改：从同目录读取原版评分器，拒绝覆盖已生成或已冻结的文件。
    outputs = {
        "full-inputs.json": payload,
        "full-tasks.json": (json.dumps(tasks, ensure_ascii=False) + "\n").encode(),
        "provenance.json": (json.dumps(prov, ensure_ascii=False, indent=1) + "\n").encode(),
        "grading.py": Path(__file__).with_name("grading.py").read_bytes(),
    }
    OUT.mkdir(parents=True, exist_ok=True)
    if any((OUT / name).exists() for name in outputs):
        raise FileExistsError("输出文件已存在，请指定新的输出目录")
    for name, data in outputs.items():
        with (OUT / name).open("xb") as stream:
            stream.write(data)

    print(json.dumps({k: prov[k] for k in ("n_tasks","max_prompt_tokens","input_sha256",
          "template_check_default_vs_production","tokenizer_vocab")}, ensure_ascii=False, indent=1))
    print("written to", OUT)


if __name__ == "__main__":
    main()
