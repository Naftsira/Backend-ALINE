from typing import Any


def validate(
    extracted_fields: dict[str, Any],
    po_data: dict[str, Any],
    coa_data: dict[str, Any],
) -> dict[str, Any]:
    # TODO: Hawali — implement 5 validation rules
    return {
        "initial_status": "match",
        "status": "match",
        "is_quarantined": False,
        "rule_results": [
            {
                "rule": "stub",
                "passed": True,
                "severity": "error",
                "detail": "Stub validator — always match",
            }
        ],
    }
