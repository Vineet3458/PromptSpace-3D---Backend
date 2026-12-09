#!/usr/bin/env python3
"""Convert a Markdown step report into a styled HTML document and render a PDF via headless Chrome."""

from __future__ import annotations

import html
import re
import subprocess
import sys
import tempfile
from pathlib import Path


def render_inline(text: str) -> str:
    escaped = html.escape(text)
    escaped = re.sub(r"`([^`]+)`", r"<code>\1</code>", escaped)
    escaped = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", escaped)
    escaped = re.sub(r"\*([^*]+)\*", r"<em>\1</em>", escaped)
    return escaped


def markdown_to_html(md_text: str) -> str:
    lines = md_text.splitlines()
    out: list[str] = []
    in_code = False
    in_ul = False
    in_ol = False
    in_table = False

    def close_lists() -> None:
        nonlocal in_ul, in_ol
        if in_ul:
            out.append("</ul>")
            in_ul = False
        if in_ol:
            out.append("</ol>")
            in_ol = False

    def close_table() -> None:
        nonlocal in_table
        if in_table:
            out.append("</tbody></table>")
            in_table = False

    for line in lines:
        stripped = line.strip()

        if stripped.startswith("```"):
            close_lists()
            close_table()
            if not in_code:
                in_code = True
                out.append("<pre><code>")
            else:
                in_code = False
                out.append("</code></pre>")
            continue

        if in_code:
            out.append(html.escape(line))
            continue

        if not stripped:
            close_lists()
            close_table()
            continue

        if stripped.startswith("|") and stripped.endswith("|"):
            close_lists()
            cells = [c.strip() for c in stripped.strip("|").split("|")]
            if all(re.fullmatch(r":?-{2,}:?", c) for c in cells):
                continue
            if not in_table:
                in_table = True
                out.append("<table><thead><tr>")
                for cell in cells:
                    out.append(f"<th>{render_inline(cell)}</th>")
                out.append("</tr></thead><tbody>")
            else:
                out.append("<tr>")
                for cell in cells:
                    out.append(f"<td>{render_inline(cell)}</td>")
                out.append("</tr>")
            continue

        close_table()

        if stripped in ("---", "***"):
            close_lists()
            out.append("<hr />")
            continue

        heading_match = re.match(r"^(#{1,4})\s+(.+)$", stripped)
        if heading_match:
            close_lists()
            level = len(heading_match.group(1))
            content = render_inline(heading_match.group(2))
            out.append(f"<h{level}>{content}</h{level}>")
            continue

        ul_match = re.match(r"^[-*]\s+(.+)$", stripped)
        if ul_match:
            if in_ol:
                out.append("</ol>")
                in_ol = False
            if not in_ul:
                in_ul = True
                out.append("<ul>")
            out.append(f"<li>{render_inline(ul_match.group(1))}</li>")
            continue

        ol_match = re.match(r"^\d+\.\s+(.+)$", stripped)
        if ol_match:
            if in_ul:
                out.append("</ul>")
                in_ul = False
            if not in_ol:
                in_ol = True
                out.append("<ol>")
            out.append(f"<li>{render_inline(ol_match.group(1))}</li>")
            continue

        close_lists()
        if stripped.startswith("> "):
            out.append(f"<blockquote>{render_inline(stripped[2:])}</blockquote>")
        else:
            out.append(f"<p>{render_inline(stripped)}</p>")

    close_lists()
    close_table()
    if in_code:
        out.append("</code></pre>")

    return "\n".join(out)


def build_document(body_html: str, title: str) -> str:
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>{html.escape(title)}</title>
  <style>
    @page {{
      size: A4;
      margin: 18mm 16mm 18mm 16mm;
    }}
    body {{
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 10.5pt;
      line-height: 1.5;
      color: #18181b;
    }}
    h1 {{
      font-size: 18pt;
      border-bottom: 2px solid #0f766e;
      padding-bottom: 6px;
      margin-top: 0;
      color: #0f172a;
    }}
    h2 {{
      font-size: 13pt;
      margin-top: 18px;
      margin-bottom: 6px;
      color: #0f766e;
      border-bottom: 1px solid #e4e4e7;
      padding-bottom: 2px;
      page-break-after: avoid;
    }}
    h3 {{
      font-size: 11pt;
      margin-top: 12px;
      margin-bottom: 4px;
      color: #1e293b;
      page-break-after: avoid;
    }}
    p, ul, ol, pre, table, blockquote {{
      margin-top: 0;
      margin-bottom: 8px;
    }}
    ul, ol {{
      padding-left: 20px;
    }}
    li {{
      margin-bottom: 3px;
    }}
    code {{
      font-family: "JetBrains Mono", "Fira Code", Consolas, monospace;
      font-size: 9pt;
      background: #f4f4f5;
      padding: 1px 4px;
      border-radius: 3px;
    }}
    pre {{
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 10px 12px;
      white-space: pre-wrap;
      word-break: break-word;
      page-break-inside: avoid;
    }}
    pre code {{
      background: transparent;
      padding: 0;
      font-size: 8.5pt;
    }}
    table {{
      width: 100%;
      border-collapse: collapse;
      font-size: 9.2pt;
      page-break-inside: avoid;
    }}
    th, td {{
      border: 1px solid #d4d4d8;
      padding: 5px 8px;
      text-align: left;
      vertical-align: top;
    }}
    th {{
      background: #f1f5f9;
      font-weight: 600;
    }}
    blockquote {{
      border-left: 3px solid #0f766e;
      padding: 4px 10px;
      color: #334155;
      background: #f8fafc;
    }}
    hr {{
      border: none;
      border-top: 1px solid #e4e4e7;
      margin: 12px 0;
    }}
  </style>
</head>
<body>
{body_html}
</body>
</html>
"""


def main() -> int:
    if len(sys.argv) != 3:
        print("Usage: generate-report-pdf.py <input.md> <output.pdf>", file=sys.stderr)
        return 1

    input_path = Path(sys.argv[1]).resolve()
    output_path = Path(sys.argv[2]).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    md_text = input_path.read_text(encoding="utf-8")
    body_html = markdown_to_html(md_text)
    full_html = build_document(body_html, input_path.stem)

    with tempfile.NamedTemporaryFile("w", suffix=".html", encoding="utf-8", delete=False) as tmp:
        tmp.write(full_html)
        tmp_html_path = Path(tmp.name)

    try:
        cmd = [
            "google-chrome",
            "--headless",
            "--disable-gpu",
            "--no-sandbox",
            "--no-pdf-header-footer",
            f"--print-to-pdf={output_path}",
            tmp_html_path.as_uri(),
        ]
        result = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if result.returncode != 0 or not output_path.exists():
            print(f"Chrome PDF generation failed: {result.stderr}", file=sys.stderr)
            return 1
    finally:
        tmp_html_path.unlink(missing_ok=True)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
