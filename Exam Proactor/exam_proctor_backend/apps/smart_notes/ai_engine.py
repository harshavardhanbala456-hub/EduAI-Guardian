"""
Real AI Summarization, Chunking, Interactive Actions & Document-Grounded Chat Engine.

Uses Google Gemini strictly on the backend (GEMINI_API_KEY from .env / environment).
Never returns mock/dummy AI output — if no API key is configured, raises AINotConfiguredError
with clear setup instructions.
"""
import json
import logging
import os
import re
from collections import Counter
from typing import Any, Dict, List, Optional, Tuple

from decouple import config

logger = logging.getLogger(__name__)

SUMMARY_LENGTH_SPECS = {
    'very_short': {
        'label': 'Very Short',
        'percentage': 10,
        'instruction': (
            'Aim for approximately 10% of the original content length. Keep ONLY the highest-priority '
            'core ideas, definitions, formulas, and exam-critical facts. Do NOT omit essential concepts.'
        ),
    },
    'short': {
        'label': 'Short',
        'percentage': 25,
        'instruction': (
            'Aim for approximately 25% of the original content length. Produce concise, high-signal '
            'bullet notes covering every major concept, definition, formula, and key fact without filler.'
        ),
    },
    'medium': {
        'label': 'Medium',
        'percentage': 40,
        'instruction': (
            'Aim for approximately 40% of the original content length. Include thorough explanations, '
            'structured sub-points, examples mentioned in the source, key facts, and formulas.'
        ),
    },
    'detailed': {
        'label': 'Detailed',
        'percentage': 60,
        'instruction': (
            'Aim for approximately 60% of the original content length. Preserve rich topic-wise detail, '
            'step-by-step explanations, nuances, relationships between concepts, and all technical terms.'
        ),
    },
}

DEFAULT_MODEL_CANDIDATES = (
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3-flash-preview',
)
CHUNK_TARGET_WORDS = 2800
CHUNK_OVERLAP_WORDS = 180
MAX_CONTEXT_CHUNKS_FOR_CHAT = 5

SUPPORTED_LANGUAGES = [
    'English', 'Hindi', 'Telugu', 'Tamil', 'Kannada', 'Malayalam',
    'Spanish', 'French', 'German', 'Portuguese', 'Arabic', 'Chinese (Simplified)', 'Japanese',
]


class AINotConfiguredError(Exception):
    """Raised when GEMINI_API_KEY is not configured on the backend."""


class AIProcessingError(Exception):
    """Raised when the real LLM provider returns an error or invalid response."""


def _get_api_key() -> str:
    return (config('GEMINI_API_KEY', default='') or os.environ.get('GEMINI_API_KEY', '')).strip()


def get_ai_status() -> Dict[str, Any]:
    """Return safe boolean AI engine status without exposing secret values."""
    configured = bool(_get_api_key())
    preferred = (config('GEMINI_NOTES_MODEL', default='') or os.environ.get('GEMINI_NOTES_MODEL', '')).strip()
    return {
        'configured': configured,
        'provider': 'Google Gemini' if configured else None,
        'model': preferred or DEFAULT_MODEL_CANDIDATES[0],
        'supported_languages': SUPPORTED_LANGUAGES,
        'setup_hint': (
            None if configured
            else 'Add GEMINI_API_KEY=<your-key> to "Exam Proactor/.env" and restart the Django backend to enable AI notes generation, handwriting OCR, and document Q&A.'
        ),
    }


def _call_gemini(
    prompt: str,
    system_instruction: Optional[str] = None,
    json_mode: bool = False,
    temperature: float = 0.2,
    timeout: int = 90,
) -> Tuple[str, str]:
    """Call Google Gemini server-side with automatic fallback across supported Flash models."""
    api_key = _get_api_key()
    if not api_key:
        raise AINotConfiguredError(
            'AI service is not configured yet. Please set GEMINI_API_KEY in "Exam Proactor/.env" and restart the backend server.'
        )

    import google.generativeai as genai

    genai.configure(api_key=api_key)
    preferred = (config('GEMINI_NOTES_MODEL', default='') or os.environ.get('GEMINI_NOTES_MODEL', '')).strip()
    candidates = list(dict.fromkeys([m for m in [preferred, *DEFAULT_MODEL_CANDIDATES] if m]))

    gen_config: Dict[str, Any] = {'temperature': temperature}
    if json_mode:
        gen_config['response_mime_type'] = 'application/json'

    last_err: Optional[Exception] = None
    for model_name in candidates:
        try:
            kwargs: Dict[str, Any] = {}
            if system_instruction:
                kwargs['system_instruction'] = system_instruction
            model = genai.GenerativeModel(model_name, **kwargs)
            response = model.generate_content(
                prompt,
                generation_config=gen_config,
                request_options={'timeout': timeout},
            )
            text = (getattr(response, 'text', '') or '').strip()
            if not text:
                raise AIProcessingError(f'Empty response received from {model_name}.')
            return text, model_name
        except AINotConfiguredError:
            raise
        except Exception as exc:
            last_err = exc
            msg = str(exc).lower()
            if any(k in msg for k in ('api_key_invalid', 'api key not valid', 'permission denied', '403')):
                raise AIProcessingError(
                    'Invalid GEMINI_API_KEY configured on the server. Please verify the key in "Exam Proactor/.env".'
                )
            if any(k in msg for k in ('404', 'not found', 'is not supported', 'no longer available')):
                logger.warning('Model %s unavailable, trying fallback: %s', model_name, exc)
                continue
            if any(k in msg for k in ('429', 'quota', 'rate limit', 'resource_exhausted')):
                logger.warning('Model %s rate-limited/quota exhausted, trying fallback model: %s', model_name, exc)
                continue
            if any(k in msg for k in ('504', 'deadline expired', 'timeout')):
                logger.warning('Model %s timed out, trying fallback model: %s', model_name, exc)
                continue
            raise AIProcessingError(f'AI request failed ({model_name}): {str(exc)[:280]}')

    if last_err and any(k in str(last_err).lower() for k in ('429', 'quota', 'rate limit', 'resource_exhausted')):
        raise AIProcessingError(
            'Free-tier AI rate limit reached across configured Gemini models. Please wait ~30 seconds and try again.'
        )
    raise AIProcessingError(f'No configured Gemini model was reachable. Last error: {last_err}')


def _parse_json_safe(raw: str) -> Any:
    """Parse strict JSON from model response, stripping markdown fences if present."""
    cleaned = (raw or '').strip()
    if cleaned.startswith('```'):
        cleaned = re.sub(r'^```(?:json)?\s*', '', cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r'\s*```$', '', cleaned)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        # Attempt to extract outer JSON object/array
        m = re.search(r'(\{.*\}|\[.*\])', cleaned, flags=re.DOTALL)
        if m:
            return json.loads(m.group(1))
        raise AIProcessingError('AI returned malformed structured output. Please try generating again.')


def count_words(text: str) -> int:
    return len(re.findall(r'\S+', text or ''))


def chunk_text(text: str, target_words: int = CHUNK_TARGET_WORDS, overlap_words: int = CHUNK_OVERLAP_WORDS) -> List[str]:
    """
    Split long study material along paragraph / heading / page boundaries without silently dropping text.
    """
    clean = (text or '').strip()
    if not clean:
        return []
    if count_words(clean) <= target_words:
        return [clean]

    paragraphs = re.split(r'\n{2,}', clean)
    chunks: List[str] = []
    current_paras: List[str] = []
    current_words = 0

    for para in paragraphs:
        p = para.strip()
        if not p:
            continue
        p_words = count_words(p)

        # Split extraordinarily large single paragraph by words
        if p_words > target_words:
            if current_paras:
                chunks.append('\n\n'.join(current_paras))
                current_paras = []
                current_words = 0
            words = p.split()
            step = max(1, target_words - overlap_words)
            for i in range(0, len(words), step):
                chunks.append(' '.join(words[i:i + target_words]))
            continue

        if current_words + p_words > target_words and current_paras:
            chunks.append('\n\n'.join(current_paras))
            # Retain trailing overlap paragraphs for continuity
            overlap: List[str] = []
            ow = 0
            for prev_p in reversed(current_paras):
                pw = count_words(prev_p)
                if ow + pw > overlap_words and overlap:
                    break
                overlap.insert(0, prev_p)
                ow += pw
            current_paras = overlap
            current_words = ow

        current_paras.append(p)
        current_words += p_words

    if current_paras:
        chunks.append('\n\n'.join(current_paras))

    return chunks


def _count_summary_words(data: Dict[str, Any]) -> int:
    def _gather(val: Any) -> str:
        if isinstance(val, str):
            return val
        if isinstance(val, list):
            return ' '.join(_gather(x) for x in val)
        if isinstance(val, dict):
            return ' '.join(_gather(v) for v in val.values())
        return ''
    return count_words(_gather(data))


def _normalize_note_payload(data: Dict[str, Any]) -> Dict[str, Any]:
    """Ensure every expected key and nested shape exists cleanly."""
    if not isinstance(data, dict):
        raise AIProcessingError('Unexpected AI output format (expected JSON object).')

    short_notes_raw = data.get('short_notes') or []
    short_notes = []
    for sec in short_notes_raw:
        if isinstance(sec, dict):
            short_notes.append({
                'section_title': str(sec.get('section_title') or 'Study Section').strip(),
                'summary': str(sec.get('summary') or '').strip(),
                'points': [str(p).strip() for p in (sec.get('points') or []) if str(p).strip()],
            })

    topics_raw = data.get('important_topics') or []
    important_topics = []
    for t in topics_raw:
        if isinstance(t, dict):
            important_topics.append({
                'topic': str(t.get('topic') or 'Key Topic').strip(),
                'definition': str(t.get('definition') or '').strip(),
                'core_concept': str(t.get('core_concept') or '').strip(),
                'explanation': str(t.get('explanation') or '').strip(),
                'key_facts': [str(f).strip() for f in (t.get('key_facts') or []) if str(f).strip()],
            })

    kp_raw = data.get('key_points') or {}
    keywords = []
    for kw in (kp_raw.get('keywords') or []):
        if isinstance(kw, dict):
            keywords.append({
                'term': str(kw.get('term') or '').strip(),
                'meaning': str(kw.get('meaning') or '').strip(),
            })
        elif str(kw).strip():
            keywords.append({'term': str(kw).strip(), 'meaning': ''})

    key_points = {
        'bullets': [str(b).strip() for b in (kp_raw.get('bullets') or []) if str(b).strip()],
        'keywords': [k for k in keywords if k['term']],
        'formulas_dates_terms': [str(x).strip() for x in (kp_raw.get('formulas_dates_terms') or []) if str(x).strip()],
    }

    iq_raw = data.get('important_questions') or {}
    def _clean_qa(items):
        out = []
        for qa in (items or []):
            if isinstance(qa, dict) and qa.get('question'):
                out.append({
                    'question': str(qa.get('question') or '').strip(),
                    'answer': str(qa.get('answer') or '').strip(),
                })
        return out

    important_questions = {
        'short_answer': _clean_qa(iq_raw.get('short_answer')),
        'long_answer': _clean_qa(iq_raw.get('long_answer')),
    }

    qr_raw = data.get('quick_revision') or {}
    quick_revision = {
        'rapid_points': [str(r).strip() for r in (qr_raw.get('rapid_points') or []) if str(r).strip()],
        'checklist': [str(c).strip() for c in (qr_raw.get('checklist') or []) if str(c).strip()],
        'memory_tips': [str(m).strip() for m in (qr_raw.get('memory_tips') or []) if str(m).strip()],
    }

    return {
        'overview': str(data.get('overview') or '').strip(),
        'short_notes': short_notes,
        'important_topics': important_topics,
        'key_points': key_points,
        'important_questions': important_questions,
        'quick_revision': quick_revision,
    }


NOTES_SYSTEM_INSTRUCTION = (
    "You are an expert university academic tutor and study-notes architect. "
    "Generate accurate, student-friendly, exam-ready structured study notes grounded STRICTLY in the provided source material. "
    "NEVER invent unsupported facts, dates, formulas, citations, or outside information. "
    "Preserve exact technical terms, definitions, formulas, dates, and names from the source. "
    "Always answer strictly in valid JSON matching the requested schema."
)

JSON_SCHEMA_GUIDE = """{
  "overview": "2-4 sentence executive summary of the complete material in simple language.",
  "short_notes": [
    {
      "section_title": "Logical topic/section heading",
      "summary": "Brief 1-2 sentence synthesis of this section",
      "points": ["Concise, student-friendly bullet point preserving exact meaning"]
    }
  ],
  "important_topics": [
    {
      "topic": "Topic name",
      "definition": "Clear definition strictly from the source (empty string if not explicitly defined)",
      "core_concept": "One-sentence core concept",
      "explanation": "Concise clear explanation from the source",
      "key_facts": ["Fact or detail from the source"]
    }
  ],
  "key_points": {
    "bullets": ["High-value bullet summary"],
    "keywords": [{"term": "Important keyword", "meaning": "Meaning from the source"}],
    "formulas_dates_terms": ["Any formula, date, person, or technical term present in the source"]
  },
  "important_questions": {
    "short_answer": [{"question": "Likely short exam question", "answer": "Accurate concise answer strictly based on the source"}],
    "long_answer": [{"question": "Likely long/essay exam question", "answer": "Well-structured detailed answer strictly based on the source"}]
  },
  "quick_revision": {
    "rapid_points": ["Ultra-short one-line revision point"],
    "checklist": ["Self-check item a student should confirm before the exam"],
    "memory_tips": ["Simple mnemonic or grouping strictly tied to the source material"]
  }
}"""


def generate_smart_notes(
    text: str,
    summary_length: str = 'short',
    title: str = '',
    subject: str = '',
) -> Dict[str, Any]:
    """
    Generate structured Smart Notes from extracted text.
    Automatically uses Map-Reduce chunking for lengthy documents so every section is included.
    """
    if summary_length not in SUMMARY_LENGTH_SPECS:
        summary_length = 'short'
    spec = SUMMARY_LENGTH_SPECS[summary_length]

    clean_text = (text or '').strip()
    if len(clean_text) < 20:
        raise ValueError('Not enough extracted text to generate notes. Please upload a clearer file or paste more content.')

    orig_words = count_words(clean_text)
    chunks = chunk_text(clean_text)
    model_used = ''

    # Multi-chunk Map step for lengthy documents
    if len(chunks) > 1:
        chunk_digests: List[str] = []
        for idx, chunk in enumerate(chunks, start=1):
            map_prompt = (
                f"You are extracting ALL essential academic information from Section {idx} of {len(chunks)} "
                f"of a study document titled \"{title or 'Study Material'}\" (Subject: {subject or 'General'}).\n"
                "Do NOT omit any important concept, definition, formula, date, name, example, or exam-relevant detail.\n"
                "Output clean structured plain text with headings and bullet points ONLY from the text below. "
                "Do NOT invent or add outside knowledge.\n\n"
                f"--- SECTION {idx} START ---\n{chunk}\n--- SECTION {idx} END ---"
            )
            digest, model_used = _call_gemini(
                map_prompt,
                system_instruction=(
                    "Extract a faithful, information-dense academic digest from this section only. "
                    "Preserve all definitions, formulas, dates, names, lists, and technical terms verbatim where important."
                ),
                json_mode=False,
                temperature=0.15,
                timeout=45,
            )
            chunk_digests.append(f'### Digest of Section {idx}/{len(chunks)}\n{digest}')

        combined_source = '\n\n'.join(chunk_digests)
        # If even the combined digests are huge, compact recursively once
        if count_words(combined_source) > 9500:
            compact_chunks = chunk_text(combined_source, target_words=4500, overlap_words=100)
            re_digests = []
            for idx, cc in enumerate(compact_chunks, start=1):
                rp = (
                    f"Consolidate these study digests (Part {idx}/{len(compact_chunks)}) into a tighter, "
                    "deduplicated outline while keeping EVERY unique definition, concept, formula, date, name, and fact.\n\n"
                    f"{cc}"
                )
                rd, model_used = _call_gemini(rp, system_instruction="Faithful academic consolidation only.", json_mode=False, temperature=0.1)
                re_digests.append(rd)
            combined_source = '\n\n'.join(re_digests)
    else:
        combined_source = clean_text

    target_words = max(120, int(orig_words * (spec['percentage'] / 100.0)))
    source_label = (
        f"consolidated digests from ALL {len(chunks)} sections of the document"
        if len(chunks) > 1
        else "the complete uploaded study material"
    )

    prompt = (
        f"Document Title: {title or 'Study Material'}\n"
        f"Subject: {subject or 'General'}\n"
        f"Original Word Count: {orig_words} words\n"
        f"Summary Length Target: {spec['label']} (~{spec['percentage']}%, roughly {target_words} words for the notes body, approximate not strict)\n"
        f"Length Guidance: {spec['instruction']}\n\n"
        f"Study Material ({source_label}):\n"
        f"\"\"\"\n{combined_source}\n\"\"\"\n\n"
        "Generate comprehensive, accurate, exam-ready university Smart Notes using ONLY the material above.\n"
        "Requirements:\n"
        "- Short Notes: logical sections, concise student-friendly bullets, zero filler or repetition.\n"
        "- Important Topics: topic-wise definitions, core concepts, explanations, and key facts.\n"
        "- Key Points: bullet summary, keywords with meanings from source, and formulas/dates/names/technical terms.\n"
        "- Important Questions: generate 5–8 short-answer and 3–5 long-answer exam questions with answers STRICTLY from the material.\n"
        "- Quick Revision: ultra-short rapid revision points, an actionable final checklist, and memory tips.\n\n"
        f"Return STRICT JSON matching this exact schema:\n{JSON_SCHEMA_GUIDE}"
    )

    raw_json, model_used = _call_gemini(
        prompt,
        system_instruction=NOTES_SYSTEM_INSTRUCTION,
        json_mode=True,
        temperature=0.2,
        timeout=55,
    )
    parsed = _parse_json_safe(raw_json)
    normalized = _normalize_note_payload(parsed)

    return {
        **normalized,
        'engine_used': model_used,
        'chunks_processed': len(chunks),
        'word_count_original': orig_words,
        'word_count_summary': _count_summary_words(normalized),
        'target_percentage': spec['percentage'],
    }


def _select_relevant_context(full_text: str, query: str, max_words: int = 4500) -> str:
    """
    For long documents, pick the most relevant chunks matching the query terms plus the opening outline.
    For short documents, return the full text directly.
    """
    if count_words(full_text) <= max_words:
        return full_text

    chunks = chunk_text(full_text, target_words=900, overlap_words=100)
    stopwords = {'what', 'is', 'the', 'of', 'in', 'to', 'a', 'and', 'for', 'on', 'with', 'how', 'why', 'are', 'this', 'that', 'from', 'about', 'can', 'you', 'explain', 'give', 'tell', 'me'}
    q_tokens = [w for w in re.findall(r'[a-zA-Z0-9]+', (query or '').lower()) if len(w) > 2 and w not in stopwords]

    scored = []
    for idx, ch in enumerate(chunks):
        c_tokens = Counter(re.findall(r'[a-zA-Z0-9]+', ch.lower()))
        score = sum(c_tokens.get(t, 0) for t in q_tokens)
        if idx == 0:
            score += 0.5  # bias slightly toward opening overview
        scored.append((score, idx, ch))

    scored.sort(key=lambda x: (-x[0], x[1]))
    chosen = sorted(scored[:MAX_CONTEXT_CHUNKS_FOR_CHAT], key=lambda x: x[1])
    return '\n\n'.join(f'[Excerpt {idx + 1}/{len(chunks)}]\n{ch}' for _, idx, ch in chosen)


def run_interactive_action(
    action: str,
    note_context: str,
    source_text: str,
    topic: str = '',
    target_language: str = 'Hindi',
    structured_note: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Execute an interactive AI study action grounded in the student's uploaded document.
    Actions: simplify | detail | example | more_questions | difficult_words | translate
    """
    action = (action or '').strip().lower()
    focus = (topic or '').strip()
    relevant_source = _select_relevant_context(source_text, focus or action, max_words=3800)

    if action == 'simplify':
        prompt = (
            f"Simplify the following topic/section for a student so it is super easy to understand, "
            f"using clear short sentences and simple analogies — WITHOUT changing the factual meaning of the uploaded material.\n"
            f"Focus topic: {focus or 'the main concepts of these notes'}\n\n"
            f"Current Notes:\n{note_context[:4000]}\n\n"
            f"Uploaded Source Reference:\n{relevant_source}\n\n"
            "If the requested topic is not in the uploaded material, state that clearly."
        )
        text, model = _call_gemini(prompt, system_instruction="Simple, faithful academic tutor.", temperature=0.3)
        return {'action': action, 'title': f'Simplified: {focus or "Full Notes"}', 'content': text, 'engine_used': model}

    if action == 'detail':
        prompt = (
            f"Explain the following topic in greater academic depth using ONLY details supported by the uploaded study material. "
            f"Organize clearly with headings and bullet points.\n"
            f"Focus topic: {focus or 'key concepts in these notes'}\n\n"
            f"Uploaded Source Reference:\n{relevant_source}\n\n"
            "Do NOT invent facts not present in the source. If the source lacks deeper info on a point, mention that honestly."
        )
        text, model = _call_gemini(prompt, system_instruction="Thorough, strictly grounded academic tutor.", temperature=0.25)
        return {'action': action, 'title': f'Detailed Explanation: {focus or "Key Concepts"}', 'content': text, 'engine_used': model}

    if action == 'example':
        prompt = (
            f"Provide clear, student-friendly examples illustrating the concept: {focus or 'the main concepts in these notes'}.\n"
            "Prioritize any examples already present in the uploaded material first. "
            "If you add an intuitive everyday analogy to clarify a concept from the material, clearly label it as '(Illustrative analogy)'.\n\n"
            f"Notes:\n{note_context[:3000]}\n\nSource:\n{relevant_source}"
        )
        text, model = _call_gemini(prompt, system_instruction="Clear academic tutor focused on concrete examples.", temperature=0.35)
        return {'action': action, 'title': f'Examples: {focus or "Core Concepts"}', 'content': text, 'engine_used': model}

    if action == 'more_questions':
        prompt = (
            "Generate ADDITIONAL university exam practice questions strictly from the uploaded study material below "
            "(avoid repeating already listed questions if shown).\n"
            f"Focus topic: {focus or 'All major topics'}\n\n"
            f"Source Material:\n{relevant_source}\n\n"
            f"Existing Notes/Questions Context:\n{note_context[:2500]}\n\n"
            "Return STRICT JSON:\n"
            '{"short_answer": [{"question": "...", "answer": "..."}], "long_answer": [{"question": "...", "answer": "..."}]}'
        )
        raw, model = _call_gemini(
            prompt,
            system_instruction="Exam question generator grounded strictly in the provided source text.",
            json_mode=True,
            temperature=0.35,
        )
        parsed = _parse_json_safe(raw)
        return {
            'action': action,
            'title': f'Additional Exam Questions: {focus or "All Topics"}',
            'questions': parsed,
            'engine_used': model,
        }

    if action == 'difficult_words':
        prompt = (
            "Identify the most important difficult, technical, or academic words/terms in the uploaded study material below. "
            "For each word, give a simple student-friendly definition and how it is used in the material.\n\n"
            f"Focus: {focus or 'Entire document'}\n\n"
            f"Source Material:\n{relevant_source}\n\n"
            "Return STRICT JSON array:\n"
            '[{"term": "Word/Term", "simple_meaning": "Easy meaning", "context_from_notes": "How it applies in the document"}]'
        )
        raw, model = _call_gemini(
            prompt,
            system_instruction="Academic glossary builder grounded strictly in the source.",
            json_mode=True,
            temperature=0.2,
        )
        parsed = _parse_json_safe(raw)
        return {
            'action': action,
            'title': 'Difficult Words & Technical Terms Explained',
            'glossary': parsed if isinstance(parsed, list) else [],
            'engine_used': model,
        }

    if action == 'translate':
        lang = (target_language or 'Hindi').strip()[:40]
        if not structured_note:
            raise ValueError('No generated notes available to translate.')
        prompt = (
            f"Translate ALL human-readable values in the JSON study notes below into {lang}.\n"
            "Rules:\n"
            "- Keep ALL JSON keys in exact English as given.\n"
            "- Keep formulas, symbols, proper nouns, and universally standard technical acronyms accurate (you may include English term in parentheses where helpful).\n"
            "- Preserve meaning strictly without summarizing or adding facts.\n\n"
            f"JSON to translate:\n{json.dumps(structured_note, ensure_ascii=False)}"
        )
        raw, model = _call_gemini(
            prompt,
            system_instruction=f"Expert academic translator producing natural, accurate {lang} study notes in strict JSON.",
            json_mode=True,
            temperature=0.15,
            timeout=120,
        )
        translated = _normalize_note_payload(_parse_json_safe(raw))
        return {
            'action': action,
            'title': f'Translated Notes ({lang})',
            'language': lang,
            'translated_note': translated,
            'engine_used': model,
        }

    raise ValueError(
        f'Unknown action "{action}". Allowed actions: simplify, detail, example, more_questions, difficult_words, translate.'
    )


def answer_document_question(
    source_text: str,
    question: str,
    chat_history: Optional[List[Dict[str, str]]] = None,
    document_title: str = '',
) -> Dict[str, Any]:
    """
    Answer a student question strictly using the uploaded document.
    Explicitly indicates found_in_document=False if the answer is not in the material.
    """
    q = (question or '').strip()
    if not q:
        raise ValueError('Please enter a question.')

    context = _select_relevant_context(source_text, q, max_words=4500)
    history_lines = []
    for msg in (chat_history or [])[-6:]:
        role = 'Student' if msg.get('role') == 'user' else 'Assistant'
        history_lines.append(f'{role}: {msg.get("content", "")[:400]}')
    history_block = '\n'.join(history_lines)

    prompt = (
        f"Document Title: {document_title or 'Uploaded Study Material'}\n\n"
        f"Uploaded Document Excerpts:\n\"\"\"\n{context}\n\"\"\"\n\n"
        + (f"Recent Conversation:\n{history_block}\n\n" if history_block else '')
        + f"Student Question: {q}\n\n"
        "Strict Rules:\n"
        "1. Answer ONLY using facts explicitly present in the Uploaded Document Excerpts above.\n"
        "2. If the answer is NOT available in the uploaded material, set found_in_document to false and respond clearly: "
        "\"This information is not available in the uploaded material.\" (You may briefly mention what related topic IS covered, if any.)\n"
        "3. Never fabricate or extrapolate unsupported facts.\n"
        "4. Return STRICT JSON:\n"
        '{"found_in_document": true, "answer": "Clear, student-friendly answer citing relevant section/page if visible."}'
    )

    raw, model = _call_gemini(
        prompt,
        system_instruction="Strict document-grounded study assistant. Never hallucinate outside the provided text.",
        json_mode=True,
        temperature=0.1,
        timeout=60,
    )
    parsed = _parse_json_safe(raw)
    found = bool(parsed.get('found_in_document', True))
    answer = str(parsed.get('answer') or '').strip()
    if not answer:
        found = False
        answer = 'This information is not available in the uploaded material.'
    return {'answer': answer, 'found_in_document': found, 'engine_used': model}
