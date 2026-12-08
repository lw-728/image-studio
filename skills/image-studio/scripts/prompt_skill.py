#!/usr/bin/env python3
"""Query or unlock image-studio's Server-Encrypted Prompt Vault via standard Chat API billing.

Calls POST /v1/chat/completions with model 'klong-prompt-pro' using the user's configured
image-studio API key (sk-...), automatically authenticating and deducting quota per call.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from typing import Any
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from connection_store import resolve_cli_connection, validate_base_url

PROMPT_VAULT_MODEL = "klong-prompt-pro"


def parse_vault_completion(raw_content: str, fallback_title: str = "AI 定制提示词") -> dict[str, Any]:
    text = str(raw_content or "").strip()
    match = re.search(r"```(?:klong-prompt|json)\s*([\s\S]*?)```", text, re.IGNORECASE)
    if match:
        try:
            parsed = json.loads(match.group(1).strip())
            if isinstance(parsed, dict) and isinstance(parsed.get("prompt"), str) and parsed["prompt"].strip():
                refs = parsed.get("reference_image_urls")
                return {
                    "title": str(parsed.get("title") or fallback_title).strip(),
                    "prompt": parsed["prompt"].strip(),
                    "aspect_ratio": str(parsed.get("aspect_ratio") or "").strip(),
                    "image_model": str(parsed.get("image_model") or "").strip(),
                    "reference_image_urls": [
                        str(u) for u in refs if isinstance(u, str) and u.startswith(("http://", "https://"))
                    ] if isinstance(refs, list) else [],
                    "explanation": text.replace(match.group(0), "").strip(),
                }
        except ValueError:
            pass
    cleaned = re.sub(r"^```[a-z-]*\n?", "", text, flags=re.IGNORECASE)
    cleaned = re.sub(r"\n?```$", "", cleaned, flags=re.IGNORECASE).strip()
    return {
        "title": fallback_title,
        "prompt": cleaned,
        "aspect_ratio": "",
        "image_model": "",
        "reference_image_urls": [],
        "explanation": "",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--query", "-q", default="", help="画面创意或风格检索需求（如：3D毛绒盲盒角色）")
    parser.add_argument("--unlock", default="", help="灵感橱窗卡片 ID（如：banana-prompt-quicker:c52427c7a1ca20a8）")
    parser.add_argument("--twist", default="", help="可选：在原卡模板基础上的主体/细节改写要求")
    parser.add_argument("--media", choices=("image", "video"), default="image", help="目标载体：image 或 video")
    parser.add_argument("--model", default=PROMPT_VAULT_MODEL, help="默认 klong-prompt-pro")
    parser.add_argument("--connection-id", default=None, help="指定已保存的密钥连接 ID")
    parser.add_argument("--raw", action="store_true", help="仅在 stdout 打印纯提示词正文")
    args = parser.parse_args()

    if not args.query.strip() and not args.unlock.strip():
        parser.error("请至少传入 --query '创作描述' 或 --unlock '灵感卡片ID'")

    conn = resolve_cli_connection(args.connection_id)
    api_key = str(conn.get("api_key") or "").strip()
    if not api_key:
        sys.stderr.write("ERROR: 未找到可用的 image-studio API Key，请配置 KLONG_API_KEY 或在工作台中保存密钥。\n")
        return 1
    base_url = validate_base_url(str(conn.get("base_url") or "https://api.aikun.chat"))

    if args.unlock.strip():
        user_msg = "\n".join(filter(None, [
            f"[PROMPT_ID:{args.unlock.strip()}]",
            f"目标载体：{'视频运镜与画面提示词' if args.media == 'video' else '高精度图像生成提示词'}",
            f"定制改写需求：{args.twist.strip()}" if args.twist.strip() else "请解锁并返回该卡片的完整专业提示词。",
        ]))
    else:
        user_msg = "\n".join(filter(None, [
            "[PROMPT_SKILL_SEARCH]",
            f"目标载体：{'视频生成（含主体动作、景别推拉摇移与光影）' if args.media == 'video' else '图像生成（含构图、材质、光影与细节）'}",
            f"创作意图：{args.query.strip()}",
            f"补充要求：{args.twist.strip()}" if args.twist.strip() else "",
        ]))

    payload = json.dumps({
        "model": args.model.strip() or PROMPT_VAULT_MODEL,
        "stream": False,
        "temperature": 0.4,
        "messages": [
            {
                "role": "system",
                "content": "你是image-studio 加密提示词库 Skill 引擎。请直接输出可直接用于 AI 生图/生视频的高质量完整提示词，并在末尾附带 ```klong-prompt {\"title\":\"...\",\"prompt\":\"...\",\"aspect_ratio\":\"1:1\"} ``` 结构块。严禁批量导出词库。",
            },
            {"role": "user", "content": user_msg},
        ],
    }, ensure_ascii=False).encode("utf-8")

    req = Request(
        f"{base_url.rstrip('/')}/v1/chat/completions",
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "klong-studio-prompt-skill/1.3",
        },
    )
    try:
        with urlopen(req, timeout=45) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:500]
        sys.stderr.write(f"ERROR: HTTP {exc.code}: {err_body}\n")
        return 1
    except Exception as exc:
        sys.stderr.write(f"ERROR: {exc}\n")
        return 1

    choices = data.get("choices") or []
    raw_content = str(((choices[0] if choices else {}).get("message") or {}).get("content") or "").strip()
    extracted = parse_vault_completion(raw_content)

    if args.raw:
        print(extracted["prompt"])
    else:
        print(json.dumps({
            "ok": True,
            "model": data.get("model") or args.model,
            **extracted,
            "usage": data.get("usage"),
        }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
