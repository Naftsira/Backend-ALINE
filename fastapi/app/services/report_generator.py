from pathlib import Path
from typing import Any

from jinja2 import Environment, FileSystemLoader, select_autoescape
from weasyprint import HTML


TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "templates"


def generate_report(session_data: dict[str, Any]) -> bytes:
    env = Environment(
        loader=FileSystemLoader(TEMPLATE_DIR),
        autoescape=select_autoescape(["html", "xml"]),
    )
    template = env.get_template("report_base.html")
    html = template.render(**session_data)

    return HTML(string=html, base_url=str(TEMPLATE_DIR)).write_pdf()
