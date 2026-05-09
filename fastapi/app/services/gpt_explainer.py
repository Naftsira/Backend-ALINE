from typing import Any


async def explain(
    extracted_fields: dict[str, Any],
    validation_result: dict[str, Any],
) -> str:
    # TODO: Hawali — implement GPT-4o-mini narasi
    try:
        return "Semua pengecekan lulus. Material dapat diterima."
    except Exception:
        return "Semua pengecekan lulus. Material dapat diterima."
