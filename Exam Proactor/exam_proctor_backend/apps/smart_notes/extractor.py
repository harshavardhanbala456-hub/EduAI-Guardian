"""
Real Document & Image Text Extraction + Multi-Engine OCR Service.

Supported inputs:
- PDF (native text with layout/heading/list preservation + auto-OCR on scanned/image-only pages via PyMuPDF)
- DOCX (headings, paragraphs, lists, tables in document order via python-docx)
- PPTX (slide titles, text frames, bullets, tables, speaker notes via python-pptx)
- PPT (converted via LibreOffice if available, otherwise returns a clear actionable error)
- TXT / MD (multi-encoding safe decoding)
- Images: PNG, JPG, JPEG, WEBP, BMP, TIFF (3-tier real OCR pipeline)

OCR Engine Priority:
1. Gemini Vision OCR (if GEMINI_API_KEY is configured — best for handwritten notes & formulas)
2. Tesseract OCR (if tesseract binary is installed)
3. Windows Native OCR (Windows.Media.Ocr.OcrEngine — built-in offline OCR on Windows)
"""
import io
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
from typing import Any, Dict, List, Optional, Tuple

from decouple import config
from PIL import Image, ImageEnhance, ImageOps

logger = logging.getLogger(__name__)

MAX_FILE_SIZE_BYTES = 30 * 1024 * 1024  # 30 MB
MAX_PDF_OCR_PAGES = 40  # Safety guard to avoid runaway OCR timeouts on huge scanned PDFs

IMAGE_EXTENSIONS = {'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tiff', 'tif'}
TEXT_EXTENSIONS = {'txt', 'md'}
ALLOWED_EXTENSIONS = {'pdf', 'docx', 'ppt', 'pptx'} | IMAGE_EXTENSIONS | TEXT_EXTENSIONS

MAGIC_PREFIXES = {
    'pdf': (b'%PDF',),
    'docx': (b'PK\x03\x04', b'PK\x05\x06', b'PK\x07\x08'),
    'pptx': (b'PK\x03\x04', b'PK\x05\x06', b'PK\x07\x08'),
    'ppt': (b'\xd0\xcf\x11\xe0',),
    'png': (b'\x89PNG\r\n\x1a\n',),
    'jpg': (b'\xff\xd8\xff',),
    'jpeg': (b'\xff\xd8\xff',),
    'bmp': (b'BM',),
    'tiff': (b'II*\x00', b'MM\x00*'),
    'tif': (b'II*\x00', b'MM\x00*'),
    'webp': (b'RIFF',),
}


def _get_gemini_api_key() -> str:
    return (config('GEMINI_API_KEY', default='') or os.environ.get('GEMINI_API_KEY', '')).strip()


def _is_tesseract_available() -> bool:
    if shutil.which('tesseract'):
        return True
    common_paths = [
        r'C:\Program Files\Tesseract-OCR\tesseract.exe',
        r'C:\Program Files (x86)\Tesseract-OCR\tesseract.exe',
    ]
    return any(os.path.exists(p) for p in common_paths)


def _is_windows_ocr_available() -> bool:
    return sys.platform.startswith('win') and shutil.which('powershell') is not None


def _is_libreoffice_available() -> Optional[str]:
    return shutil.which('soffice') or shutil.which('libreoffice')


def get_ocr_status() -> Dict[str, Any]:
    """Return available real OCR engines without exposing any secret values."""
    gemini = bool(_get_gemini_api_key())
    tesseract = _is_tesseract_available()
    windows_ocr = _is_windows_ocr_available()
    engines = []
    if gemini:
        engines.append('gemini_vision')
    if tesseract:
        engines.append('tesseract')
    if windows_ocr:
        engines.append('windows_ocr')
    return {
        'gemini_vision': gemini,
        'tesseract': tesseract,
        'windows_ocr': windows_ocr,
        'available_engines': engines,
        'handwriting_ready': gemini,
        'any_available': bool(engines),
    }


def validate_upload(uploaded_file) -> Tuple[str, str]:
    """
    Validate file extension, size, and basic magic bytes.
    Returns (ext, source_type). Raises ValueError with student-friendly messages.
    """
    if not uploaded_file:
        raise ValueError('No file provided.')

    filename = uploaded_file.name or ''
    if '.' not in filename:
        raise ValueError('Uploaded file must have a valid extension (PDF, DOCX, PPTX, TXT, or image).')

    ext = filename.rsplit('.', 1)[-1].lower().strip()
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError(
            f'Unsupported file type ".{ext}". Allowed formats: PDF, DOCX, PPTX, PPT, TXT, MD, PNG, JPG, WEBP, BMP, TIFF.'
        )

    size = getattr(uploaded_file, 'size', 0) or 0
    if size <= 0:
        raise ValueError('The uploaded file is empty (0 bytes).')
    if size > MAX_FILE_SIZE_BYTES:
        mb = MAX_FILE_SIZE_BYTES // (1024 * 1024)
        raise ValueError(f'File size exceeds the {mb} MB limit. Please upload a smaller or compressed file.')

    # Basic magic-byte check (prevents renamed executables masquerading as PDFs/images)
    if ext in MAGIC_PREFIXES:
        pos = uploaded_file.tell() if hasattr(uploaded_file, 'tell') else 0
        header = uploaded_file.read(16)
        if hasattr(uploaded_file, 'seek'):
            uploaded_file.seek(pos)
        if not any(header.startswith(prefix) for prefix in MAGIC_PREFIXES[ext]):
            raise ValueError(f'The file content does not match the ".{ext}" format. Please verify the file is not corrupted.')

    if ext == 'pdf':
        source_type = 'pdf'
    elif ext == 'docx':
        source_type = 'docx'
    elif ext == 'pptx':
        source_type = 'pptx'
    elif ext == 'ppt':
        source_type = 'ppt'
    elif ext in IMAGE_EXTENSIONS:
        source_type = 'image'
    else:
        source_type = 'txt'

    return ext, source_type


def _count_words(text: str) -> int:
    return len(re.findall(r'\S+', text or ''))


def _normalize_whitespace(text: str) -> str:
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text.strip()


def _preprocess_image_bytes(image_bytes: bytes) -> Tuple[bytes, Image.Image]:
    """Fix EXIF rotation, ensure RGB, upscale tiny images, and gently boost contrast for OCR."""
    img = Image.open(io.BytesIO(image_bytes))
    img = ImageOps.exif_transpose(img)
    if img.mode not in ('RGB', 'L'):
        img = img.convert('RGB')

    w, h = img.size
    # Upscale very small images so OCR engines read characters accurately
    if max(w, h) < 1200 and max(w, h) > 0:
        scale = min(2.0, 1400.0 / max(w, h))
        img = img.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)

    # Cap gigantic images to keep OCR fast & memory safe
    if max(img.size) > 3200:
        img.thumbnail((3200, 3200), Image.Resampling.LANCZOS)

    enhanced = ImageEnhance.Contrast(img).enhance(1.2)
    buf = io.BytesIO()
    enhanced.save(buf, format='PNG')
    return buf.getvalue(), enhanced


def _ocr_with_gemini(image_bytes: bytes, mime_type: str = 'image/png') -> Optional[str]:
    """Use Gemini Vision to accurately transcribe printed or handwritten study notes."""
    api_key = _get_gemini_api_key()
    if not api_key:
        return None
    try:
        import google.generativeai as genai
        genai.configure(api_key=api_key)
        preferred = (config('GEMINI_NOTES_MODEL', default='') or os.environ.get('GEMINI_NOTES_MODEL', '')).strip()
        candidates = [m for m in [preferred, 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3-flash-preview'] if m]

        prompt = (
            "Transcribe ALL text visible in this study note image verbatim and accurately.\n"
            "Rules:\n"
            "- Works for printed text, scanned pages, and handwritten notes.\n"
            "- Preserve headings using Markdown (#, ##), paragraphs, bullet points (- ), numbered lists, formulas, and tables.\n"
            "- If a word is truly illegible, write [illegible] rather than guessing.\n"
            "- Do NOT summarize, explain, or add commentary. Output ONLY the transcribed text."
        )

        last_err = None
        for model_name in dict.fromkeys(candidates):
            try:
                model = genai.GenerativeModel(model_name)
                response = model.generate_content(
                    [prompt, {'mime_type': mime_type, 'data': image_bytes}],
                    request_options={'timeout': 60},
                )
                text = (getattr(response, 'text', '') or '').strip()
                if text:
                    return text
            except Exception as exc:
                last_err = exc
                msg = str(exc).lower()
                if any(k in msg for k in ('404', 'not found', 'unsupported', 'no longer available', '429', 'quota', 'resource_exhausted', '504', 'deadline expired')):
                    continue
                raise
        if last_err:
            logger.warning('Gemini Vision OCR failed across candidates: %s', last_err)
    except Exception as exc:
        logger.warning('Gemini Vision OCR error: %s', exc)
    return None


def _ocr_with_tesseract(pil_image: Image.Image) -> Optional[str]:
    """Use Tesseract OCR if the binary is installed."""
    if not _is_tesseract_available():
        return None
    try:
        import pytesseract
        if not shutil.which('tesseract'):
            for p in (
                r'C:\Program Files\Tesseract-OCR\tesseract.exe',
                r'C:\Program Files (x86)\Tesseract-OCR\tesseract.exe',
            ):
                if os.path.exists(p):
                    pytesseract.pytesseract.tesseract_cmd = p
                    break
        gray = ImageOps.grayscale(pil_image)
        text = pytesseract.image_to_string(gray, config='--oem 3 --psm 6')
        return (text or '').strip() or None
    except Exception as exc:
        logger.warning('Tesseract OCR error: %s', exc)
        return None


def _ocr_with_windows_native(png_bytes: bytes) -> Optional[str]:
    """
    Use Windows built-in WinRT OCR (Windows.Media.Ocr.OcrEngine) completely offline.
    Writes a temporary PNG file and reads recognized lines preserving line breaks.
    """
    if not _is_windows_ocr_available():
        return None

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as tmp:
            tmp.write(png_bytes)
            tmp_path = tmp.name

        escaped_path = tmp_path.replace("'", "''")
        ps_script = f"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }})[0]
function Await($WinRtTask, $ResultType) {{
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}}
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('{escaped_path}')) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) {{
  $lang = [Windows.Globalization.Language]::new('en-US')
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
}}
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
foreach ($line in $result.Lines) {{
  Write-Output $line.Text
}}
$stream.Dispose()
"""
        proc = subprocess.run(
            ['powershell', '-NoProfile', '-NonInteractive', '-Command', ps_script],
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
            timeout=45,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout.strip()
        if proc.stderr:
            logger.warning('Windows OCR stderr: %s', proc.stderr[:300])
    except Exception as exc:
        logger.warning('Windows Native OCR error: %s', exc)
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
    return None


def run_image_ocr(image_bytes: bytes) -> Tuple[str, str, List[str]]:
    """
    Run multi-engine OCR on raw image bytes.
    Returns (extracted_text, engine_used, warnings).
    """
    warnings: List[str] = []
    png_bytes, pil_image = _preprocess_image_bytes(image_bytes)

    # Tier 1: Gemini Vision (best for handwriting & complex layouts)
    text = _ocr_with_gemini(png_bytes, mime_type='image/png')
    if text:
        return _normalize_whitespace(text), 'ocr:gemini_vision', warnings

    # Tier 2: Tesseract
    text = _ocr_with_tesseract(pil_image)
    if text:
        return _normalize_whitespace(text), 'ocr:tesseract', warnings

    # Tier 3: Windows Native OCR
    text = _ocr_with_windows_native(png_bytes)
    if text:
        warnings.append(
            'Extracted using offline Windows OCR. For best accuracy on handwritten notes or equations, configure GEMINI_API_KEY in backend .env.'
        )
        return _normalize_whitespace(text), 'ocr:windows_native', warnings

    warnings.append(
        'No readable text could be detected in this image. Ensure the image is clear, well-lit, and upright. '
        'For handwritten notes, configuring GEMINI_API_KEY significantly improves OCR accuracy.'
    )
    return '', 'ocr:none', warnings


def _format_pdf_page_structured(page) -> str:
    """Extract PDF page text preserving headings (font size heuristic), paragraphs, and bullet lists."""
    try:
        data = page.get_text('dict')
    except Exception:
        return (page.get_text('text') or '').strip()

    blocks = data.get('blocks', [])
    font_sizes: List[float] = []
    for blk in blocks:
        if blk.get('type') != 0:
            continue
        for line in blk.get('lines', []):
            for span in line.get('spans', []):
                txt = (span.get('text') or '').strip()
                if txt:
                    font_sizes.append(float(span.get('size', 11.0)))

    median_size = sorted(font_sizes)[len(font_sizes) // 2] if font_sizes else 11.0
    lines_out: List[str] = []

    for blk in blocks:
        if blk.get('type') != 0:
            continue
        blk_lines: List[str] = []
        blk_max_size = 0.0
        blk_is_bold = False
        for line in blk.get('lines', []):
            spans = line.get('spans', [])
            line_text = ''.join(s.get('text', '') for s in spans).strip()
            if not line_text:
                continue
            max_sz = max((float(s.get('size', median_size)) for s in spans), default=median_size)
            is_bold = any(('bold' in (s.get('font') or '').lower() or (s.get('flags', 0) & 16)) for s in spans)
            blk_max_size = max(blk_max_size, max_sz)
            if is_bold:
                blk_is_bold = True
            # Normalize bullet characters
            line_text = re.sub(r'^[•●▪▸◦·]\s*', '- ', line_text)
            blk_lines.append(line_text)

        if not blk_lines:
            continue

        joined = '\n'.join(blk_lines)
        # Heading detection based on relative font size & brevity
        if (
            len(joined) <= 140
            and len(blk_lines) <= 2
            and not joined.startswith('- ')
            and (blk_max_size >= median_size * 1.25 or (blk_is_bold and blk_max_size >= median_size * 1.1))
        ):
            if blk_max_size >= median_size * 1.55:
                lines_out.append(f'# {joined}')
            else:
                lines_out.append(f'## {joined}')
        else:
            lines_out.append(joined)

    return '\n\n'.join(lines_out).strip()


def extract_pdf(file_bytes: bytes) -> Dict[str, Any]:
    """Extract text from every page of a PDF, automatically running OCR on scanned/image-only pages."""
    import pymupdf as fitz  # PyMuPDF

    warnings: List[str] = []
    pages_meta: List[Dict[str, Any]] = []
    page_texts: List[str] = []
    ocr_pages_used = 0
    engines_used = set()
    unreadable_pages: List[int] = []

    try:
        doc = fitz.open(stream=file_bytes, filetype='pdf')
    except Exception as exc:
        raise ValueError(f'Unable to open PDF file. It may be corrupted or unsupported: {exc}')

    if doc.is_encrypted:
        if not doc.authenticate(''):
            raise ValueError('This PDF is password-protected. Please unlock/decrypt it before uploading.')

    total_pages = len(doc)
    if total_pages == 0:
        raise ValueError('The PDF contains 0 pages.')

    for idx in range(total_pages):
        page_num = idx + 1
        try:
            page = doc[idx]
            text = _format_pdf_page_structured(page)
            has_images = len(page.get_images(full=True)) > 0

            # If text is very sparse and page has images (or completely empty), attempt OCR
            if len(text.strip()) < 40 and (has_images or len(text.strip()) == 0):
                if ocr_pages_used < MAX_PDF_OCR_PAGES:
                    pix = page.get_pixmap(matrix=fitz.Matrix(2.0, 2.0), alpha=False)
                    img_bytes = pix.tobytes('png')
                    ocr_text, ocr_engine, ocr_warnings = run_image_ocr(img_bytes)
                    if ocr_text and len(ocr_text.strip()) > len(text.strip()):
                        text = ocr_text
                        method = ocr_engine
                        engines_used.add(ocr_engine)
                        ocr_pages_used += 1
                        for w in ocr_warnings:
                            if w not in warnings:
                                warnings.append(w)
                    elif text.strip():
                        method = 'text'
                        engines_used.add('pdf_text')
                    else:
                        method = 'unreadable'
                        unreadable_pages.append(page_num)
                else:
                    method = 'ocr_limit_reached'
                    unreadable_pages.append(page_num)
                    if f'OCR cap of {MAX_PDF_OCR_PAGES} scanned pages reached.' not in warnings:
                        warnings.append(
                            f'OCR cap of {MAX_PDF_OCR_PAGES} scanned pages reached. Remaining scanned pages were flagged for review.'
                        )
            else:
                method = 'text'
                engines_used.add('pdf_text')

            if text.strip():
                page_texts.append(f'=== Page {page_num} ===\n{text.strip()}')
                pages_meta.append({
                    'page_number': page_num,
                    'char_count': len(text),
                    'word_count': _count_words(text),
                    'method': method,
                })
            else:
                unreadable_pages.append(page_num) if page_num not in unreadable_pages else None
                pages_meta.append({
                    'page_number': page_num,
                    'char_count': 0,
                    'word_count': 0,
                    'method': method,
                    'warning': 'No readable text found on this page.',
                })
        except Exception as exc:
            logger.warning('Error extracting PDF page %s: %s', page_num, exc)
            unreadable_pages.append(page_num)
            pages_meta.append({
                'page_number': page_num,
                'char_count': 0,
                'word_count': 0,
                'method': 'error',
                'warning': str(exc)[:200],
            })

    doc.close()

    if unreadable_pages:
        preview_list = ', '.join(str(p) for p in unreadable_pages[:10])
        suffix = f' (and {len(unreadable_pages) - 10} more)' if len(unreadable_pages) > 10 else ''
        warnings.append(f'Pages with little or no readable text: {preview_list}{suffix}.')

    full_text = _normalize_whitespace('\n\n'.join(page_texts))
    if not full_text:
        status = 'failed'
    elif unreadable_pages:
        status = 'partial'
    else:
        status = 'completed'

    return {
        'extracted_text': full_text,
        'page_count': total_pages,
        'word_count': _count_words(full_text),
        'char_count': len(full_text),
        'extraction_status': status,
        'warnings': warnings,
        'metadata': {
            'pages': pages_meta,
            'ocr_pages': ocr_pages_used,
            'unreadable_pages': unreadable_pages,
            'engines_used': sorted(engines_used),
            'headings_detected': len(re.findall(r'^#{1,3}\s+', full_text, flags=re.MULTILINE)),
        },
    }


def extract_docx(file_bytes: bytes) -> Dict[str, Any]:
    """Extract DOCX content preserving headings, paragraphs, lists, and tables in document order."""
    from docx import Document
    from docx.oxml.text.paragraph import CT_P
    from docx.oxml.table import CT_Tbl
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    try:
        doc = Document(io.BytesIO(file_bytes))
    except Exception as exc:
        raise ValueError(f'Unable to read DOCX file. It may be corrupted: {exc}')

    sections: List[str] = []
    headings = 0
    tables_count = 0

    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            para = Paragraph(child, doc)
            text = (para.text or '').strip()
            if not text:
                continue
            style_name = (para.style.name if para.style else '').lower()
            if style_name.startswith('heading 1') or style_name == 'title':
                sections.append(f'# {text}')
                headings += 1
            elif style_name.startswith('heading 2') or style_name == 'subtitle':
                sections.append(f'## {text}')
                headings += 1
            elif style_name.startswith('heading'):
                sections.append(f'### {text}')
                headings += 1
            elif 'list' in style_name or 'bullet' in style_name:
                sections.append(f'- {text}')
            else:
                # Check XML numbering property for bullet/numbered lists
                pPr = child.find('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}pPr')
                if pPr is not None and pPr.find('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}numPr') is not None:
                    sections.append(f'- {text}')
                else:
                    sections.append(text)
        elif isinstance(child, CT_Tbl):
            table = Table(child, doc)
            tables_count += 1
            rows_text = []
            for row in table.rows:
                cells = [c.text.strip().replace('\n', ' ') for c in row.cells]
                if any(cells):
                    rows_text.append(' | '.join(cells))
            if rows_text:
                sections.append('\n'.join(rows_text))

    full_text = _normalize_whitespace('\n\n'.join(sections))
    warnings = []
    if not full_text:
        warnings.append('No text was found in the DOCX document (it may contain only embedded images).')

    return {
        'extracted_text': full_text,
        'page_count': max(1, (len(full_text) // 2500) + 1) if full_text else 1,
        'word_count': _count_words(full_text),
        'char_count': len(full_text),
        'extraction_status': 'completed' if full_text else 'failed',
        'warnings': warnings,
        'metadata': {
            'engines_used': ['python-docx'],
            'headings_detected': headings,
            'tables_extracted': tables_count,
            'pages': [{'page_number': 1, 'word_count': _count_words(full_text), 'char_count': len(full_text), 'method': 'docx'}],
        },
    }


def extract_pptx(file_bytes: bytes) -> Dict[str, Any]:
    """Extract PPTX slide titles, text content, bullets, tables, and speaker notes."""
    from pptx import Presentation

    try:
        prs = Presentation(io.BytesIO(file_bytes))
    except Exception as exc:
        raise ValueError(f'Unable to read PPTX file. It may be corrupted: {exc}')

    slides_out: List[str] = []
    pages_meta: List[Dict[str, Any]] = []
    warnings: List[str] = []
    unreadable_slides: List[int] = []

    for idx, slide in enumerate(prs.slides, start=1):
        parts: List[str] = []
        title_text = ''
        if slide.shapes.title and slide.shapes.title.has_text_frame:
            title_text = slide.shapes.title.text_frame.text.strip()
            if title_text:
                parts.append(f'## Slide {idx}: {title_text}')
        if not title_text:
            parts.append(f'## Slide {idx}')

        for shape in slide.shapes:
            if shape == slide.shapes.title:
                continue
            if shape.has_text_frame:
                for p in shape.text_frame.paragraphs:
                    txt = (p.text or '').strip()
                    if not txt:
                        continue
                    indent = '  ' * min(p.level or 0, 3)
                    parts.append(f'{indent}- {txt}' if p.level and p.level > 0 else txt)
            elif shape.has_table:
                for row in shape.table.rows:
                    cells = [c.text.strip().replace('\n', ' ') for c in row.cells]
                    if any(cells):
                        parts.append(' | '.join(cells))

        if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                parts.append(f'Speaker Notes: {notes}')

        slide_text = '\n'.join(parts).strip()
        body_only = '\n'.join(parts[1:]).strip()
        if not body_only and not title_text:
            unreadable_slides.append(idx)
        slides_out.append(slide_text)
        pages_meta.append({
            'page_number': idx,
            'word_count': _count_words(slide_text),
            'char_count': len(slide_text),
            'method': 'pptx',
        })

    if unreadable_slides:
        warnings.append(f'Slides with no extractable text (possibly image-only): {", ".join(map(str, unreadable_slides[:10]))}.')

    full_text = _normalize_whitespace('\n\n'.join(slides_out))
    return {
        'extracted_text': full_text,
        'page_count': max(1, len(prs.slides)),
        'word_count': _count_words(full_text),
        'char_count': len(full_text),
        'extraction_status': 'partial' if unreadable_slides and full_text else ('completed' if full_text else 'failed'),
        'warnings': warnings,
        'metadata': {
            'pages': pages_meta,
            'engines_used': ['python-pptx'],
            'slides_count': len(prs.slides),
            'unreadable_pages': unreadable_slides,
        },
    }


def extract_ppt_legacy(file_bytes: bytes) -> Dict[str, Any]:
    """Convert legacy binary .ppt to .pptx via LibreOffice if available, otherwise return clear guidance."""
    soffice = _is_libreoffice_available()
    if not soffice:
        raise ValueError(
            'Legacy binary ".ppt" files require LibreOffice on the server to convert. '
            'Please open the presentation in PowerPoint / Google Slides and export it as ".pptx" or ".pdf", then upload again.'
        )

    with tempfile.TemporaryDirectory() as tmpdir:
        in_path = os.path.join(tmpdir, 'input.ppt')
        with open(in_path, 'wb') as f:
            f.write(file_bytes)
        proc = subprocess.run(
            [soffice, '--headless', '--convert-to', 'pptx', '--outdir', tmpdir, in_path],
            capture_output=True,
            text=True,
            timeout=60,
        )
        out_path = os.path.join(tmpdir, 'input.pptx')
        if proc.returncode != 0 or not os.path.exists(out_path):
            raise ValueError('Failed to convert legacy ".ppt" file. Please save it as ".pptx" or ".pdf" and try again.')
        with open(out_path, 'rb') as f:
            return extract_pptx(f.read())


def extract_plain_text(file_bytes: bytes) -> Dict[str, Any]:
    """Decode plain text / markdown files safely across common encodings."""
    decoded = None
    used_encoding = 'utf-8'
    for enc in ('utf-8-sig', 'utf-8', 'utf-16', 'cp1252', 'latin-1'):
        try:
            decoded = file_bytes.decode(enc)
            used_encoding = enc
            break
        except UnicodeDecodeError:
            continue
    if decoded is None:
        raise ValueError('Unable to decode text file encoding.')

    full_text = _normalize_whitespace(decoded)
    return {
        'extracted_text': full_text,
        'page_count': max(1, (len(full_text) // 2500) + 1) if full_text else 1,
        'word_count': _count_words(full_text),
        'char_count': len(full_text),
        'extraction_status': 'completed' if full_text else 'failed',
        'warnings': [] if full_text else ['The text file is empty.'],
        'metadata': {
            'engines_used': [f'text:{used_encoding}'],
            'pages': [{'page_number': 1, 'word_count': _count_words(full_text), 'char_count': len(full_text), 'method': 'text'}],
        },
    }


def extract_image(file_bytes: bytes) -> Dict[str, Any]:
    """Extract handwritten or printed text from an image using the multi-engine OCR pipeline."""
    text, engine, warnings = run_image_ocr(file_bytes)
    return {
        'extracted_text': text,
        'page_count': 1,
        'word_count': _count_words(text),
        'char_count': len(text),
        'extraction_status': 'completed' if text and not warnings else ('partial' if text else 'failed'),
        'warnings': warnings,
        'metadata': {
            'engines_used': [engine],
            'ocr_pages': 1,
            'pages': [{'page_number': 1, 'word_count': _count_words(text), 'char_count': len(text), 'method': engine}],
        },
    }


def extract_from_file(uploaded_file, source_type: str) -> Dict[str, Any]:
    """Dispatch extraction by validated source type."""
    if hasattr(uploaded_file, 'seek'):
        uploaded_file.seek(0)
    file_bytes = uploaded_file.read()
    if hasattr(uploaded_file, 'seek'):
        uploaded_file.seek(0)

    if source_type == 'pdf':
        return extract_pdf(file_bytes)
    if source_type == 'docx':
        return extract_docx(file_bytes)
    if source_type == 'pptx':
        return extract_pptx(file_bytes)
    if source_type == 'ppt':
        return extract_ppt_legacy(file_bytes)
    if source_type == 'image':
        return extract_image(file_bytes)
    return extract_plain_text(file_bytes)


def extract_from_raw_text(raw_text: str) -> Dict[str, Any]:
    """Normalize direct pasted text input."""
    full_text = _normalize_whitespace(raw_text or '')
    if not full_text:
        raise ValueError('Please paste or type some study material before extracting.')
    return {
        'extracted_text': full_text,
        'page_count': max(1, (len(full_text) // 2500) + 1),
        'word_count': _count_words(full_text),
        'char_count': len(full_text),
        'extraction_status': 'completed',
        'warnings': [],
        'metadata': {
            'engines_used': ['direct_input'],
            'pages': [{'page_number': 1, 'word_count': _count_words(full_text), 'char_count': len(full_text), 'method': 'direct_input'}],
        },
    }
