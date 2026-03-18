"""Build contract PDF (live from DB data). Used by API and optionally by seed."""
import base64
import io
import re
from datetime import datetime
from typing import Any, Dict, List, Optional


def _strip_html(html: str) -> str:
    """Remove HTML tags and decode common entities for plain-text PDF rendering."""
    if not html:
        return ""
    text = re.sub(r"<[^>]+>", " ", html)
    text = text.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"')
    return re.sub(r"\s+", " ", text).strip()


def _html_to_paragraphs(html: str) -> List[str]:
    """Split HTML into plain-text paragraphs (e.g. from <p>...</p>)."""
    if not html or not html.strip():
        return []
    raw = html.strip()
    parts = re.split(r"</p>|<p[^>]*>", raw, flags=re.IGNORECASE)
    paragraphs = [_strip_html(p) for p in parts if _strip_html(p)]
    if not paragraphs and _strip_html(raw):
        return [_strip_html(raw)]
    return paragraphs


def _paragraph_is_heading(plain_text: str) -> bool:
    """True if this paragraph should be rendered in bold (WHEREAS, IN CONSIDERATION, "N. Title", or key labels)."""
    t = (plain_text or "").strip()
    if not t:
        return False
    if t.startswith("WHEREAS") or t.startswith("IN CONSIDERATION"):
        return True
    if re.match(r"^\d\.\s", t):  # 1. Employment, 2. Position, etc.
        return True
    if re.match(r"^(Position|Annual Salary|Start Date|End Date):", t, re.IGNORECASE):
        return True
    return False

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader


def _format_date_only(val: Any) -> Optional[str]:
    if val is None:
        return None
    if isinstance(val, datetime):
        d = val
    else:
        try:
            d = datetime.strptime(str(val)[:10], "%Y-%m-%d")
        except ValueError:
            return str(val)[:10]
    return d.strftime("%B %d, %Y")


def _year_from_date(val: Any) -> int:
    if isinstance(val, datetime):
        return val.year
    try:
        return datetime.strptime(str(val)[:10], "%Y-%m-%d").year
    except ValueError:
        return datetime.now().year


def _draw_signature_image(
    c: canvas.Canvas,
    data_url: Optional[str],
    x: float,
    y: float,
    max_width: float,
    max_height: float,
) -> None:
    if not data_url:
        return
    raw = str(data_url)
    m = re.match(r"data:image/png;base64,(.+)", raw)
    if not m:
        return
    try:
        b = base64.b64decode(m.group(1))
    except Exception:
        return
    try:
        img = ImageReader(io.BytesIO(b))
        iw, ih = img.getSize()
        scale = min(max_width / iw, max_height / ih, 1.0)
        w, h = iw * scale, ih * scale
        # Draw a white background rectangle so transparent PNGs don't render with a black box
        c.saveState()
        c.setFillColor(colors.white)
        c.rect(x, y, max_width, max_height, fill=1, stroke=0)
        c.drawImage(img, x, y, width=w, height=h, mask="auto")
        c.restoreState()
    except Exception:
        pass


def build_contract_pdf(
    contract: Dict[str, Any],
    processed_signatories: List[Dict[str, Any]],
    viewer_email: Optional[str] = None,
) -> bytes:
    """Generate contract PDF bytes. contract has employee_*, processed_signatories have order_index, signatory_name, signatory_email, signature_data (optional)."""
    buf = io.BytesIO()
    page_width, page_height = letter
    c = canvas.Canvas(buf, pagesize=letter)
    c.setTitle(contract.get("title", "Contract"))

    # Colors
    muted = colors.HexColor("#596073")
    primary = colors.HexColor("#2b88f0")
    dark = colors.HexColor("#1e293b")
    light_bg = colors.HexColor("#f2f6fc")
    line_color = colors.HexColor("#ccd1d9")

    end_date = contract.get("end_date")
    contract_year = _year_from_date(end_date) if end_date else datetime.now().year

    # Header
    c.setFillColor(light_bg)
    c.rect(0, page_height - 62, page_width, 62, fill=1, stroke=0)
    c.setFillColor(primary)
    c.setFont("Helvetica-Bold", 16)
    c.drawString(40, page_height - 38, "GLEENT INC")
    c.setFillColor(muted)
    c.setFont("Helvetica", 10)
    c.drawString(40, page_height - 56, f"Employment Contract • {contract_year}")

    def fmt_date(date_val: Any) -> str:
        if not date_val:
            return "—"
        s = _format_date_only(date_val)
        return s if s else str(date_val)[:10]

    position = contract.get("employee_position") or ""
    line_down = 16 if position else 0
    body_text_raw = (contract.get("body_text") or "").strip() if isinstance(contract.get("body_text"), str) else ""
    paragraphs = _html_to_paragraphs(body_text_raw) if body_text_raw else []
    use_full_document = len(paragraphs) > 0

    if not use_full_document:
        start_fmt = fmt_date(contract.get("start_date"))
        end_fmt = fmt_date(contract.get("end_date"))
        salary_str = f"{contract.get('currency', 'PHP')} {int(contract.get('salary_cents', 0)) / 100:,.2f}"
        c.setFillColor(dark)
        c.setFont("Helvetica-Bold", 18)
        c.drawString(40, page_height - 102, (contract.get("title") or "Contract")[:80])
        c.setFont("Helvetica", 11)
        c.drawString(40, page_height - 130, f"Employee: {contract.get('employee_name', '')}")
        if position:
            c.drawString(40, page_height - 146, f"Position: {position}")
        c.drawString(40, page_height - 162 - (0 if position else 0), f"Contract Type: {contract.get('contract_type', '')}")
        c.drawString(40, page_height - 178 - line_down, f"Status: {contract.get('status', '')}")
        c.drawString(40, page_height - 194 - line_down, f"Start Date: {start_fmt}")
        c.drawString(40, page_height - 210 - line_down, f"End Date: {end_fmt}")
        c.drawString(40, page_height - 226 - line_down, f"Annual Salary: {salary_str}")
        c.setFillColor(muted)
        c.setFont("Helvetica", 10.5)

    if paragraphs:
        if use_full_document:
            c.setFillColor(dark)
            c.setFont("Helvetica", 10)
        margin_x = 40
        width_pts = page_width - margin_x * 2
        # Professional spacing: readable line height with clear separation between sections
        line_height = 10
        heading_line_height = 11
        para_spacing = 5
        heading_spacing = 8
        y = page_height - 82 if use_full_document else page_height - 264 - line_down
        bottom_limit = 218
        max_chars_per_line = int(width_pts / 5.7)  # slightly more chars per line
        for paragraph in paragraphs:
            is_heading = _paragraph_is_heading(paragraph)
            if is_heading:
                c.setFont("Helvetica-Bold", 10)
                y -= 2
            words = paragraph.replace("\r", "").replace("\n", " ").split()
            line = []
            lh = heading_line_height if is_heading else line_height
            for word in words:
                candidate = " ".join(line + [word]) if line else word
                if len(candidate) <= max_chars_per_line:
                    line.append(word)
                else:
                    if line:
                        c.drawString(margin_x, y, " ".join(line)[:max_chars_per_line])
                        y -= lh
                        if y < bottom_limit:
                            c.showPage()
                            y = page_height - 60
                            c.setFillColor(dark)
                            c.setFont("Helvetica-Bold" if is_heading else "Helvetica", 10)
                    line = [word] if len(word) <= max_chars_per_line else [word[:max_chars_per_line]]
            if line:
                c.drawString(margin_x, y, " ".join(line)[:max_chars_per_line])
                y -= lh
            if y < bottom_limit:
                c.showPage()
                y = page_height - 60
                c.setFillColor(dark)
                c.setFont("Helvetica", 10)
            if is_heading:
                y -= heading_spacing
                c.setFont("Helvetica", 10)
            else:
                y -= para_spacing
    else:
        c.drawString(40, page_height - 264 - line_down, "This PDF is generated live from the database and is used for contract preview in SprintHR.")

    # Signature blocks: up to 5 signatories (2 columns per row), then Employee.
    #
    # IMPORTANT: The contract body can span multiple pages. To prevent overlapping content,
    # always render signatures on a fresh page.
    c.showPage()
    # Re-apply base text style after page break
    c.setFillColor(dark)
    c.setFont("Helvetica", 10)

    sig_block_offset = 0
    sorted_sigs = sorted(
        [s for s in processed_signatories if s.get("signatory_name")],
        key=lambda s: s.get("order_index") or 0,
    )[:5]
    # On the dedicated signature page, place blocks higher so Employee details
    # never render off-page even with 5 signatories.
    base_y = page_height - 160
    row_height = 110

    for idx, sig in enumerate(sorted_sigs):
        row = idx // 2
        col = idx % 2
        x_start = 40 if col == 0 else 320
        x_end = 240 if col == 0 else 520
        y_sig = base_y - row * row_height

        c.setStrokeColor(line_color)
        c.setLineWidth(1)
        c.line(x_start, y_sig, x_end, y_sig)
        c.setFillColor(muted)
        c.setFont("Helvetica", 9)
        label = f"Signatory {sig.get('order_index') or (idx + 1)}"
        c.drawString(x_start, y_sig - 14, label)

        c.setFillColor(dark)
        c.drawString(x_start, y_sig - 28, sig.get("signatory_name", ""))

        # Optional signatory position (role), if provided
        pos = (sig.get("signatory_position") or "").strip()
        email = (sig.get("signatory_email") or "").strip()
        line_y = y_sig - 42
        if pos:
            c.setFillColor(muted)
            c.setFont("Helvetica", 8)
            c.drawString(x_start, line_y, pos)
            line_y -= 14
        if email:
            c.setFillColor(muted)
            c.setFont("Helvetica", 8)
            c.drawString(x_start, line_y, email)

        if sig.get("signature_data"):
            _draw_signature_image(c, sig.get("signature_data"), x_start, y_sig + 4, 180, 40)

    # Place the Employee block below all signatory rows
    rows_of_signatories = (len(sorted_sigs) + 1) // 2  # 2 signatories per row
    # Start from base_y, move down one row per signatory row, then add extra spacing.
    # Note: base_y already includes sig_block_offset, so don't subtract it again.
    y_emp = base_y - rows_of_signatories * row_height - 40
    c.setStrokeColor(line_color)
    c.line(40, y_emp, 240, y_emp)
    c.setFillColor(muted)
    c.setFont("Helvetica", 9)
    c.drawString(40, y_emp - 14, "Employee")
    c.setFillColor(dark)
    c.drawString(40, y_emp - 28, contract.get("employee_name", ""))
    if contract.get("employee_email"):
        c.setFillColor(muted)
        c.setFont("Helvetica", 8)
        c.drawString(40, y_emp - 42, contract.get("employee_email", ""))
    if contract.get("employee_signature_data"):
        _draw_signature_image(c, contract.get("employee_signature_data"), 40, y_emp + 4, 180, 40)

    c.save()
    buf.seek(0)
    return buf.read()
