from typing import Any


async def extract_label(image_bytes: bytes) -> dict[str, Any]:
    # TODO: Hawali — implement Azure AI Document Intelligence
    return {
        "ocr_raw_data": {
            "text": "Stub OCR result",
            "provider": "azure_document_intelligence_stub",
        },
        "extracted_fields": {
            "material_name": "Stub Material",
            "batch_number": "BATCH-STUB-001",
            "expiry_date": "2027-12-31",
            "manufacturer": "Stub Manufacturer",
        },
        "field_confidences": {
            "material_name": 95.0,
            "batch_number": 95.0,
            "expiry_date": 95.0,
            "manufacturer": 95.0,
        },
        "confidence_score": 95.0,
    }
