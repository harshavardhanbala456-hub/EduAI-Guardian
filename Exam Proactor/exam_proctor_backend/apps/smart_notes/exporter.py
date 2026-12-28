"""
Real PDF (ReportLab) & DOCX (python-docx) Export Service for Smart Notes.
"""
import io
import re
from xml.sax.saxutils import escape

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Inches, Pt, RGBColor
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import (
    HRFlowable,
    ListFlowable,
    ListItem,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)


def _safe_filename(title: str, ext: str) -> str:
    clean = re.sub(r'[^A-Za-z0-9_-]+', '_', title or 'Smart_Notes').strip('_')[:64] or 'Smart_Notes'
    return f'{clean}.{ext}'


def _xml_safe(text: str) -> str:
    return escape(str(text or '')).replace('\n', '<br/>')


def export_note_to_pdf(note) -> tuple[bytes, str]:
    """Generate a professionally styled university-grade PDF from a SmartNote model instance."""
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=0.65 * inch,
        rightMargin=0.65 * inch,
        topMargin=0.65 * inch,
        bottomMargin=0.65 * inch,
        title=note.title,
    )

    styles = getSampleStyleSheet()
    charcoal = colors.HexColor('#111217')
    accent = colors.HexColor('#4d7c0f')
    lime_bg = colors.HexColor('#f4fce3')
    muted = colors.HexColor('#64748b')
    border = colors.HexColor('#e2e8f0')

    title_style = ParagraphStyle(
        'QGTitle', parent=styles['Title'], fontSize=20, leading=24,
        textColor=charcoal, alignment=0, spaceAfter=4, fontName='Helvetica-Bold',
    )
    meta_style = ParagraphStyle(
        'QGMeta', parent=styles['Normal'], fontSize=9, leading=12,
        textColor=muted, spaceAfter=10,
    )
    h1_style = ParagraphStyle(
        'QGH1', parent=styles['Heading1'], fontSize=13, leading=17,
        textColor=charcoal, spaceBefore=14, spaceAfter=6, fontName='Helvetica-Bold',
    )
    h2_style = ParagraphStyle(
        'QGH2', parent=styles['Heading2'], fontSize=10.5, leading=14,
        textColor=accent, spaceBefore=8, spaceAfter=3, fontName='Helvetica-Bold',
    )
    body_style = ParagraphStyle(
        'QGBody', parent=styles['Normal'], fontSize=9.5, leading=13.5,
        textColor=colors.HexColor('#1e293b'), spaceAfter=4,
    )
    bullet_style = ParagraphStyle(
        'QGBullet', parent=body_style, leftIndent=12, spaceAfter=2.5,
    )

    story = []
    story.append(Paragraph('QUANTUMGUARD AI SMART NOTES', ParagraphStyle(
        'QGBrand', parent=meta_style, fontSize=8, textColor=accent, fontName='Helvetica-Bold', spaceAfter=2,
    )))
    story.append(Paragraph(_xml_safe(note.title), title_style))
    meta_parts = [
        f'Subject: {note.subject or "General"}',
        f'Length: {note.get_summary_length_display()} (~{note.target_percentage}%)',
        f'Language: {note.language or "English"}',
        f'Original: {note.word_count_original} words',
    ]
    story.append(Paragraph(_xml_safe('  |  '.join(meta_parts)), meta_style))
    story.append(HRFlowable(width='100%', thickness=1.5, color=charcoal, spaceAfter=10))

    if note.overview:
        overview_tbl = Table([[Paragraph(_xml_safe(note.overview), body_style)]], colWidths=[doc.width])
        overview_tbl.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), lime_bg),
            ('BOX', (0, 0), (-1, -1), 0.75, accent),
            ('LEFTPADDING', (0, 0), (-1, -1), 10),
            ('RIGHTPADDING', (0, 0), (-1, -1), 10),
            ('TOPPADDING', (0, 0), (-1, -1), 8),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
        ]))
        story.append(overview_tbl)
        story.append(Spacer(1, 8))

    # A. Short Notes
    if note.short_notes:
        story.append(Paragraph('A. Short Notes', h1_style))
        for sec in note.short_notes:
            story.append(Paragraph(_xml_safe(sec.get('section_title', 'Section')), h2_style))
            if sec.get('summary'):
                story.append(Paragraph(_xml_safe(sec['summary']), body_style))
            pts = sec.get('points') or []
            if pts:
                items = [ListItem(Paragraph(_xml_safe(p), bullet_style)) for p in pts]
                story.append(ListFlowable(items, bulletType='bullet', leftIndent=14))

    # B. Important Topics
    if note.important_topics:
        story.append(Paragraph('B. Important Topics', h1_style))
        for topic in note.important_topics:
            story.append(Paragraph(_xml_safe(topic.get('topic', 'Topic')), h2_style))
            if topic.get('definition'):
                story.append(Paragraph(f'<b>Definition:</b> {_xml_safe(topic["definition"])}', body_style))
            if topic.get('core_concept'):
                story.append(Paragraph(f'<b>Core Concept:</b> {_xml_safe(topic["core_concept"])}', body_style))
            if topic.get('explanation'):
                story.append(Paragraph(_xml_safe(topic['explanation']), body_style))
            facts = topic.get('key_facts') or []
            if facts:
                items = [ListItem(Paragraph(_xml_safe(f), bullet_style)) for f in facts]
                story.append(ListFlowable(items, bulletType='bullet', leftIndent=14))

    # C. Key Points
    kp = note.key_points or {}
    if kp.get('bullets') or kp.get('keywords') or kp.get('formulas_dates_terms'):
        story.append(Paragraph('C. Key Points & Important Terms', h1_style))
        if kp.get('bullets'):
            items = [ListItem(Paragraph(_xml_safe(b), bullet_style)) for b in kp['bullets']]
            story.append(ListFlowable(items, bulletType='bullet', leftIndent=14))
        if kp.get('keywords'):
            story.append(Paragraph('Key Terms & Definitions', h2_style))
            rows = [['Keyword', 'Meaning']]
            for kw in kp['keywords']:
                if isinstance(kw, dict):
                    rows.append([Paragraph(_xml_safe(kw.get('term', '')), body_style), Paragraph(_xml_safe(kw.get('meaning', '')), body_style)])
                else:
                    rows.append([Paragraph(_xml_safe(str(kw)), body_style), Paragraph('', body_style)])
            tbl = Table(rows, colWidths=[doc.width * 0.30, doc.width * 0.70], repeatRows=1)
            tbl.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), charcoal),
                ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
                ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
                ('FONTSIZE', (0, 0), (-1, 0), 9),
                ('GRID', (0, 0), (-1, -1), 0.5, border),
                ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ('LEFTPADDING', (0, 0), (-1, -1), 6),
                ('RIGHTPADDING', (0, 0), (-1, -1), 6),
                ('TOPPADDING', (0, 0), (-1, -1), 5),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
            ]))
            story.append(tbl)
            story.append(Spacer(1, 6))
        if kp.get('formulas_dates_terms'):
            story.append(Paragraph('Formulas, Dates & Technical Terms', h2_style))
            items = [ListItem(Paragraph(_xml_safe(t), bullet_style)) for t in kp['formulas_dates_terms']]
            story.append(ListFlowable(items, bulletType='bullet', leftIndent=14))

    # D. Important Questions
    iq = note.important_questions or {}
    if iq.get('short_answer') or iq.get('long_answer'):
        story.append(Paragraph('D. Important Exam Questions & Answers', h1_style))
        if iq.get('short_answer'):
            story.append(Paragraph('Short-Answer Questions', h2_style))
            for i, qa in enumerate(iq['short_answer'], start=1):
                story.append(Paragraph(f'<b>Q{i}. {_xml_safe(qa.get("question", ""))}</b>', body_style))
                story.append(Paragraph(f'<i>Answer:</i> {_xml_safe(qa.get("answer", ""))}', bullet_style))
        if iq.get('long_answer'):
            story.append(Paragraph('Long-Answer Questions', h2_style))
            for i, qa in enumerate(iq['long_answer'], start=1):
                story.append(Paragraph(f'<b>Q{i}. {_xml_safe(qa.get("question", ""))}</b>', body_style))
                story.append(Paragraph(f'<i>Answer:</i> {_xml_safe(qa.get("answer", ""))}', bullet_style))

    # E. Quick Revision
    qr = note.quick_revision or {}
    if qr.get('rapid_points') or qr.get('checklist') or qr.get('memory_tips'):
        story.append(Paragraph('E. Quick Revision Sheet', h1_style))
        if qr.get('rapid_points'):
            story.append(Paragraph('Rapid Revision Points', h2_style))
            items = [ListItem(Paragraph(_xml_safe(r), bullet_style)) for r in qr['rapid_points']]
            story.append(ListFlowable(items, bulletType='bullet', leftIndent=14))
        if qr.get('checklist'):
            story.append(Paragraph('Final Quick-Revision Checklist', h2_style))
            for c in qr['checklist']:
                story.append(Paragraph(f'☐  {_xml_safe(c)}', bullet_style))
        if qr.get('memory_tips'):
            story.append(Paragraph('Memory Tips', h2_style))
            items = [ListItem(Paragraph(_xml_safe(m), bullet_style)) for m in qr['memory_tips']]
            story.append(ListFlowable(items, bulletType='bullet', leftIndent=14))

    def _add_page_footer(canvas, doc_obj):
        canvas.saveState()
        canvas.setFont('Helvetica', 8)
        canvas.setFillColor(muted)
        canvas.drawString(0.65 * inch, 0.4 * inch, 'Generated by QuantumGuard AI Smart Notes — Grounded in uploaded material')
        canvas.drawRightString(A4[0] - 0.65 * inch, 0.4 * inch, f'Page {doc_obj.page}')
        canvas.restoreState()

    doc.build(story, onFirstPage=_add_page_footer, onLaterPages=_add_page_footer)
    return buffer.getvalue(), _safe_filename(note.title, 'pdf')


def export_note_to_docx(note) -> tuple[bytes, str]:
    """Generate a cleanly formatted Microsoft Word (.docx) document from a SmartNote instance."""
    doc = Document()
    for section in doc.sections:
        section.top_margin = Inches(0.7)
        section.bottom_margin = Inches(0.7)
        section.left_margin = Inches(0.75)
        section.right_margin = Inches(0.75)

    brand = doc.add_paragraph()
    b_run = brand.add_run('QUANTUMGUARD AI SMART NOTES')
    b_run.bold = True
    b_run.font.size = Pt(8.5)
    b_run.font.color.rgb = RGBColor(0x4D, 0x7C, 0x0F)

    title_p = doc.add_heading(note.title, level=0)
    title_p.alignment = WD_ALIGN_PARAGRAPH.LEFT

    meta_p = doc.add_paragraph()
    m_run = meta_p.add_run(
        f'Subject: {note.subject or "General"}  |  '
        f'Length: {note.get_summary_length_display()} (~{note.target_percentage}%)  |  '
        f'Language: {note.language or "English"}  |  '
        f'Original: {note.word_count_original} words'
    )
    m_run.font.size = Pt(9.5)
    m_run.font.color.rgb = RGBColor(0x64, 0x74, 0x8B)

    if note.overview:
        doc.add_heading('Overview', level=1)
        doc.add_paragraph(note.overview)

    if note.short_notes:
        doc.add_heading('A. Short Notes', level=1)
        for sec in note.short_notes:
            doc.add_heading(sec.get('section_title', 'Section'), level=2)
            if sec.get('summary'):
                doc.add_paragraph(sec['summary'])
            for pt in (sec.get('points') or []):
                doc.add_paragraph(str(pt), style='List Bullet')

    if note.important_topics:
        doc.add_heading('B. Important Topics', level=1)
        for topic in note.important_topics:
            doc.add_heading(topic.get('topic', 'Topic'), level=2)
            if topic.get('definition'):
                p = doc.add_paragraph()
                r = p.add_run('Definition: ')
                r.bold = True
                p.add_run(str(topic['definition']))
            if topic.get('core_concept'):
                p = doc.add_paragraph()
                r = p.add_run('Core Concept: ')
                r.bold = True
                p.add_run(str(topic['core_concept']))
            if topic.get('explanation'):
                doc.add_paragraph(str(topic['explanation']))
            for fact in (topic.get('key_facts') or []):
                doc.add_paragraph(str(fact), style='List Bullet')

    kp = note.key_points or {}
    if kp.get('bullets') or kp.get('keywords') or kp.get('formulas_dates_terms'):
        doc.add_heading('C. Key Points & Important Terms', level=1)
        for b in (kp.get('bullets') or []):
            doc.add_paragraph(str(b), style='List Bullet')
        if kp.get('keywords'):
            doc.add_heading('Key Terms & Definitions', level=2)
            table = doc.add_table(rows=1, cols=2)
            table.style = 'Light Grid Accent 1'
            hdr = table.rows[0].cells
            hdr[0].text = 'Keyword'
            hdr[1].text = 'Meaning'
            for kw in kp['keywords']:
                row = table.add_row().cells
                if isinstance(kw, dict):
                    row[0].text = str(kw.get('term', ''))
                    row[1].text = str(kw.get('meaning', ''))
                else:
                    row[0].text = str(kw)
        if kp.get('formulas_dates_terms'):
            doc.add_heading('Formulas, Dates & Technical Terms', level=2)
            for t in kp['formulas_dates_terms']:
                doc.add_paragraph(str(t), style='List Bullet')

    iq = note.important_questions or {}
    if iq.get('short_answer') or iq.get('long_answer'):
        doc.add_heading('D. Important Exam Questions & Answers', level=1)
        if iq.get('short_answer'):
            doc.add_heading('Short-Answer Questions', level=2)
            for i, qa in enumerate(iq['short_answer'], start=1):
                p = doc.add_paragraph()
                r = p.add_run(f'Q{i}. {qa.get("question", "")}')
                r.bold = True
                a_p = doc.add_paragraph()
                a_r = a_p.add_run('Answer: ')
                a_r.italic = True
                a_p.add_run(str(qa.get('answer', '')))
        if iq.get('long_answer'):
            doc.add_heading('Long-Answer Questions', level=2)
            for i, qa in enumerate(iq['long_answer'], start=1):
                p = doc.add_paragraph()
                r = p.add_run(f'Q{i}. {qa.get("question", "")}')
                r.bold = True
                a_p = doc.add_paragraph()
                a_r = a_p.add_run('Answer: ')
                a_r.italic = True
                a_p.add_run(str(qa.get('answer', '')))

    qr = note.quick_revision or {}
    if qr.get('rapid_points') or qr.get('checklist') or qr.get('memory_tips'):
        doc.add_heading('E. Quick Revision Sheet', level=1)
        if qr.get('rapid_points'):
            doc.add_heading('Rapid Revision Points', level=2)
            for r in qr['rapid_points']:
                doc.add_paragraph(str(r), style='List Bullet')
        if qr.get('checklist'):
            doc.add_heading('Final Quick-Revision Checklist', level=2)
            for c in qr['checklist']:
                doc.add_paragraph(f'☐ {c}')
        if qr.get('memory_tips'):
            doc.add_heading('Memory Tips', level=2)
            for m in qr['memory_tips']:
                doc.add_paragraph(str(m), style='List Bullet')

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue(), _safe_filename(note.title, 'docx')
