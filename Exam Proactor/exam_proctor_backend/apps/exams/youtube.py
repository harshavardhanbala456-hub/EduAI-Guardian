import html
import json
import logging
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

import google.generativeai as genai
from decouple import config
from django.utils import timezone

logger = logging.getLogger(__name__)

# Active 2026 Google AI Studio Free-Tier compatible models (ordered by speed & reliability)
DEFAULT_MODEL_CANDIDATES = (
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3-flash-preview',
)

MIN_TRANSCRIPT_WORDS = 40
MAX_RETRY_ATTEMPTS = 3
CHUNK_TARGET_WORDS = 1800
CHUNK_OVERLAP_WORDS = 120
MAX_EXCERPT_WORDS_PER_CALL = 2400
TRANSCRIPT_CACHE_TTL_SEC = 300
TRANSCRIPT_CACHE_MAX = 16
_TRANSCRIPT_CACHE: Dict[str, Tuple[float, str]] = {}


# --- Specific Domain Exceptions (never swallow real root causes) ---
class QuizGenerationError(Exception):
    error_code = 'QUIZ_GENERATION_ERROR'
    http_status = 500


class TranscriptUnavailableError(QuizGenerationError):
    error_code = 'TRANSCRIPT_UNAVAILABLE'
    http_status = 400


class TranscriptTooShortError(QuizGenerationError):
    error_code = 'TRANSCRIPT_TOO_SHORT'
    http_status = 400


class GeminiConfigError(QuizGenerationError):
    error_code = 'GEMINI_NOT_CONFIGURED'
    http_status = 503


class GeminiAuthError(QuizGenerationError):
    error_code = 'GEMINI_AUTH_ERROR'
    http_status = 502


class GeminiQuotaError(QuizGenerationError):
    error_code = 'GEMINI_QUOTA_EXCEEDED'
    http_status = 429


class GeminiTimeoutError(QuizGenerationError):
    error_code = 'GEMINI_TIMEOUT'
    http_status = 504


class GeminiResponseError(QuizGenerationError):
    error_code = 'GEMINI_INVALID_RESPONSE'
    http_status = 502


def _get_gemini_api_key() -> str:
    """Dynamically load GEMINI_API_KEY without locking in a stale value at import time."""
    return (config('GEMINI_API_KEY', default='') or os.environ.get('GEMINI_API_KEY', '')).strip()


def _get_model_candidates() -> List[str]:
    preferred = (
        config('GEMINI_QUIZ_MODEL', default='')
        or config('GEMINI_NOTES_MODEL', default='')
        or os.environ.get('GEMINI_QUIZ_MODEL', '')
        or os.environ.get('GEMINI_NOTES_MODEL', '')
    ).strip()
    return list(dict.fromkeys([m for m in [preferred, *DEFAULT_MODEL_CANDIDATES] if m]))


def extract_video_id(url: str) -> Optional[str]:
    """Extract the 11-character YouTube video ID from standard, short, embed, shorts, or live URLs."""
    text = (url or '').strip()
    if re.fullmatch(r'[0-9A-Za-z_-]{11}', text):
        return text

    patterns = [
        r'(?:youtube\.com/watch\?.*?v=)([0-9A-Za-z_-]{11})',
        r'(?:youtu\.be/)([0-9A-Za-z_-]{11})',
        r'(?:youtube\.com/embed/)([0-9A-Za-z_-]{11})',
        r'(?:youtube\.com/shorts/)([0-9A-Za-z_-]{11})',
        r'(?:youtube\.com/live/)([0-9A-Za-z_-]{11})',
        r'(?:youtube\.com/v/)([0-9A-Za-z_-]{11})',
        r'[?&]v=([0-9A-Za-z_-]{11})',
    ]
    for pattern in patterns:
        match = re.search(pattern, text)
        if match:
            return match.group(1)
    return None


def _segments_to_text(segments: Any) -> str:
    parts = []
    for seg in segments:
        txt = getattr(seg, 'text', None)
        if txt is None and isinstance(seg, dict):
            txt = seg.get('text', '')
        if txt:
            parts.append(str(txt).strip())
    return ' '.join(parts)


def fetch_transcript(video_url: str) -> str:
    """
    Fetch transcript from YouTube with graceful fallback across manual English,
    auto-generated English, translated transcripts, and any available language.
    Raises TranscriptUnavailableError with clear student/admin-friendly messages.
    """
    video_id = extract_video_id(video_url)
    if not video_id:
        raise TranscriptUnavailableError(
            'Invalid YouTube URL. Please provide a valid youtube.com/watch?v=... or youtu.be/... link.'
        )

    # Short-lived in-memory cache so retries/regenerations skip repeated YouTube downloads
    cached = _TRANSCRIPT_CACHE.get(video_id)
    now_ts = time.time()
    if cached and (now_ts - cached[0]) < TRANSCRIPT_CACHE_TTL_SEC:
        return cached[1]

    def _cache_and_return(text: str) -> str:
        if len(_TRANSCRIPT_CACHE) >= TRANSCRIPT_CACHE_MAX:
            oldest_key = min(_TRANSCRIPT_CACHE, key=lambda k: _TRANSCRIPT_CACHE[k][0])
            _TRANSCRIPT_CACHE.pop(oldest_key, None)
        _TRANSCRIPT_CACHE[video_id] = (time.time(), text)
        return text

    try:
        from youtube_transcript_api import YouTubeTranscriptApi
    except ImportError as exc:
        logger.exception('youtube-transcript-api is not installed')
        raise TranscriptUnavailableError('Transcript extraction library is not available on the server.') from exc

    api = YouTubeTranscriptApi()

    # Attempt 1: direct English variants
    try:
        logger.info('[YouTube API] Fetching transcript for ID: %s', video_id)
        segs = api.fetch(video_id, languages=['en', 'en-US', 'en-GB', 'en-IN'])
        raw = _segments_to_text(segs)
        if raw.strip():
            return _cache_and_return(raw)
    except Exception as direct_err:
        logger.info('[YouTube API] Direct EN fetch failed for %s: %s', video_id, direct_err)

    # Attempt 2: list all transcripts (manual EN -> auto EN -> translatable -> any available)
    try:
        listing = api.list(video_id)
        selected = None
        for finder in (
            lambda: listing.find_manually_created_transcript(['en', 'en-US', 'en-GB', 'en-IN']),
            lambda: listing.find_generated_transcript(['en', 'en-US', 'en-GB', 'en-IN']),
        ):
            try:
                selected = finder()
                if selected:
                    break
            except Exception:
                continue

        if selected is None:
            for tr in listing:
                try:
                    if getattr(tr, 'is_translatable', False):
                        selected = tr.translate('en')
                        break
                except Exception:
                    continue
                if selected is None:
                    selected = tr

        if selected is not None:
            raw = _segments_to_text(selected.fetch())
            if raw.strip():
                return _cache_and_return(raw)
    except Exception as fallback_err:
        err_msg = str(fallback_err).lower()
        logger.warning('[YouTube API] Fallback transcript fetch failed for %s: %s', video_id, fallback_err)
        if 'disabled' in err_msg:
            raise TranscriptUnavailableError('Subtitles/transcripts are disabled for this YouTube video.')
        if 'unavailable' in err_msg or 'private' in err_msg or 'removed' in err_msg:
            raise TranscriptUnavailableError('This YouTube video is private, unavailable, or removed.')
        if 'no transcript' in err_msg or 'not found' in err_msg:
            raise TranscriptUnavailableError('No transcript or auto-captions are available for this video.')
        raise TranscriptUnavailableError(
            'Transcript unavailable for this video. Please verify captions are enabled or try another video.'
        ) from fallback_err

    raise TranscriptUnavailableError('No transcript could be extracted from this YouTube video.')


def clean_transcript(raw_text: str) -> str:
    """
    Preprocess raw YouTube transcript:
    - Decode HTML entities
    - Remove timestamps & non-speech caption tags ([Music], [Applause], etc.)
    - Deduplicate repeated lines/sentences without dropping educational content
    """
    text = html.unescape(raw_text or '')
    text = text.replace('\r\n', '\n').replace('\r', '\n')

    # Strip bracketed/parenthesized non-speech tags and timestamps
    text = re.sub(
        r'\[(?:\d{1,2}:)?\d{1,2}:\d{2}(?:\.\d+)?\]',
        ' ',
        text,
    )
    text = re.sub(
        r'\((?:\d{1,2}:)?\d{1,2}:\d{2}(?:\.\d+)?\)',
        ' ',
        text,
    )
    text = re.sub(r'(?m)^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:\.\d+)?\s*[-–>]?\s*', '', text)
    text = re.sub(
        r'\[(?:music|applause|laughter|cheering|intro|outro|inaudible|silence|sound[^\]]*)\]',
        ' ',
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r'\((?:music|applause|laughter|cheering|inaudible|silence)\)',
        ' ',
        text,
        flags=re.IGNORECASE,
    )
    text = text.replace('♪', ' ').replace('>>', ' ')
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'\n{2,}', ' ', text)
    text = text.strip()

    # Deduplicate repeated sentences (common in auto-generated captions)
    sentences = re.split(r'(?<=[.!?])\s+', text)
    deduped: List[str] = []
    seen = set()
    for sent in sentences:
        s = sent.strip()
        if not s:
            continue
        norm = re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip()
        # Keep short sentences if they aren't exact back-to-back repeats
        if len(norm) >= 18:
            if norm in seen:
                continue
            seen.add(norm)
        elif deduped:
            prev_norm = re.sub(r'[^a-z0-9]+', ' ', deduped[-1].lower()).strip()
            if norm and norm == prev_norm:
                continue
        deduped.append(s)

    return re.sub(r'\s+', ' ', ' '.join(deduped)).strip()


def count_words(text: str) -> int:
    return len(re.findall(r'\S+', text or ''))


def determine_dynamic_question_count(word_count: int, requested_count: int) -> Tuple[int, Optional[str]]:
    """
    Match question count to the amount of available transcript content:
    - Short (<450 words): 3–5 questions
    - Medium (450–1800 words): 5–10 questions
    - Long (>1800 words): 10–20 questions
    """
    req = max(3, min(20, int(requested_count or 5)))
    if word_count < 450:
        cap = 5 if word_count >= 160 else 3
        if req > cap:
            return cap, f'Transcript is short ({word_count} words), so question count was adjusted from {req} to {cap} to keep every question accurate and grounded.'
        return req, None
    if word_count <= 1800:
        cap = 10
        if req > cap:
            return cap, f'Transcript is medium length ({word_count} words), so question count was adjusted from {req} to {cap} to avoid repetitive questions.'
        return req, None
    return req, None


def chunk_transcript(
    cleaned_text: str,
    target_words: int = CHUNK_TARGET_WORDS,
    overlap_words: int = CHUNK_OVERLAP_WORDS,
) -> List[str]:
    """Split long transcripts cleanly at sentence boundaries without silently dropping any section."""
    words = cleaned_text.split()
    if len(words) <= target_words:
        return [cleaned_text]

    sentences = re.split(r'(?<=[.!?])\s+', cleaned_text)
    if len(sentences) <= 1:
        step = max(1, target_words - overlap_words)
        return [' '.join(words[i:i + target_words]) for i in range(0, len(words), step)]

    chunks: List[str] = []
    cur: List[str] = []
    cur_words = 0

    for sent in sentences:
        s = sent.strip()
        if not s:
            continue
        sw = count_words(s)
        if cur_words + sw > target_words and cur:
            chunks.append(' '.join(cur))
            overlap: List[str] = []
            ow = 0
            for prev in reversed(cur):
                pw = count_words(prev)
                if ow + pw > overlap_words and overlap:
                    break
                overlap.insert(0, prev)
                ow += pw
            cur = overlap
            cur_words = ow
        cur.append(s)
        cur_words += sw

    if cur:
        chunks.append(' '.join(cur))

    return chunks


def _call_gemini_json(prompt: str, system_instruction: str, timeout: int = 20) -> Tuple[str, str]:
    """
    Call Gemini with strict JSON response_mime_type and automatic fallback across
    active 2026 free-tier Flash-Lite models. Raises specific typed errors on failure.
    """
    api_key = _get_gemini_api_key()
    if not api_key:
        raise GeminiConfigError(
            'Gemini API key is missing. Add GEMINI_API_KEY to "Exam Proactor/.env" and restart the backend server.'
        )

    genai.configure(api_key=api_key)
    candidates = _get_model_candidates()
    last_error: Optional[Exception] = None
    saw_quota = False
    saw_timeout = False

    gen_config = {
        'response_mime_type': 'application/json',
        'temperature': 0.25,
    }

    for model_name in candidates:
        try:
            logger.info('[Gemini Quiz] Calling model %s', model_name)
            model = genai.GenerativeModel(model_name, system_instruction=system_instruction)
            response = model.generate_content(
                prompt,
                generation_config=gen_config,
                request_options={'timeout': timeout},
            )
            text = (getattr(response, 'text', '') or '').strip()
            if not text:
                raise GeminiResponseError(f'Gemini model {model_name} returned an empty response.')
            return text, model_name
        except GeminiResponseError as exc:
            last_error = exc
            continue
        except Exception as exc:
            last_error = exc
            msg = str(exc).lower()
            logger.warning('[Gemini Quiz] Model %s failed: %s', model_name, str(exc)[:240])
            if any(k in msg for k in ('api_key_invalid', 'api key not valid', 'permission denied', 'unauthenticated', '403')):
                raise GeminiAuthError(
                    'Gemini API authentication failed. Please verify GEMINI_API_KEY in "Exam Proactor/.env".'
                ) from exc
            if any(k in msg for k in ('429', 'quota', 'rate limit', 'resource_exhausted')):
                saw_quota = True
                continue
            if any(k in msg for k in ('504', 'deadline', 'timeout')):
                saw_timeout = True
                continue
            if any(k in msg for k in ('404', 'not found', 'not supported', 'no longer available')):
                continue
            raise GeminiResponseError(f'AI request failed while generating questions: {type(exc).__name__}') from exc

    if saw_quota:
        raise GeminiQuotaError(
            'Gemini API free-tier quota or rate limit was exceeded. Please wait ~30 seconds and try again.'
        )
    if saw_timeout:
        raise GeminiTimeoutError(
            'Gemini API timed out while generating questions. Please retry or try a shorter question count.'
        )
    raise GeminiResponseError(f'No Gemini model could complete the request. Last error: {str(last_error)[:180]}')


def _parse_json_strict(raw_text: str) -> Any:
    """Parse JSON cleanly, stripping accidental markdown fences if a model still emits them."""
    cleaned = (raw_text or '').strip()
    if cleaned.startswith('```'):
        cleaned = re.sub(r'^```(?:json)?\s*', '', cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r'\s*```$', '', cleaned).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError as exc:
        # Attempt single clean outer object recovery
        start = cleaned.find('{')
        end = cleaned.rfind('}')
        if start != -1 and end > start:
            return json.loads(cleaned[start:end + 1])
        raise exc


def _validate_and_normalize_mcq_payload(parsed: Any) -> Tuple[List[Dict[str, Any]], List[str]]:
    """
    Strictly validate Gemini's {"questions": [...]} MCQ JSON structure:
    - Required fields: question, options, correct_answer, explanation
    - Exactly 4 UNIQUE non-empty options
    - correct_answer matches EXACTLY ONE of the 4 options
    Returns (valid_questions, validation_errors).
    """
    errors: List[str] = []
    if not isinstance(parsed, dict) or not isinstance(parsed.get('questions'), list):
        return [], ['Top-level JSON must be an object containing a "questions" array.']

    raw_items = parsed['questions']
    if not raw_items:
        return [], ['"questions" array is empty.']

    valid: List[Dict[str, Any]] = []
    for idx, item in enumerate(raw_items, start=1):
        if not isinstance(item, dict):
            errors.append(f'Question #{idx} is not a JSON object.')
            continue

        q_text = str(item.get('question') or '').strip()
        if len(q_text) < 8:
            errors.append(f'Question #{idx} has a missing or too-short "question" field.')
            continue

        raw_options = item.get('options')
        if not isinstance(raw_options, list) or len(raw_options) != 4:
            errors.append(f'Question #{idx} must contain exactly 4 options.')
            continue

        options = [str(o).strip() for o in raw_options]
        if any(not o for o in options):
            errors.append(f'Question #{idx} contains an empty option string.')
            continue

        norm_opts = [o.lower() for o in options]
        if len(set(norm_opts)) != 4:
            errors.append(f'Question #{idx} contains duplicate options; all 4 options must be unique.')
            continue

        correct_raw = str(item.get('correct_answer') or '').strip()
        if not correct_raw:
            errors.append(f'Question #{idx} is missing "correct_answer".')
            continue

        # Exact match first, then case-insensitive exact match
        matches = [o for o in options if o == correct_raw]
        if not matches:
            matches = [o for o in options if o.lower() == correct_raw.lower()]
        if len(matches) != 1:
            errors.append(
                f'Question #{idx} "correct_answer" ("{correct_raw[:40]}") must exactly match one of the 4 options.'
            )
            continue
        canonical_correct = matches[0]

        explanation = str(item.get('explanation') or '').strip()
        if len(explanation) < 8:
            errors.append(f'Question #{idx} is missing a meaningful "explanation".')
            continue

        valid.append({
            'question': q_text,
            'options': options,
            'correct_answer': canonical_correct,
            'explanation': explanation,
        })

    return valid, errors


def _validate_and_normalize_coding_payload(parsed: Any) -> Tuple[List[Dict[str, Any]], List[str]]:
    """Validate optional coding challenges returned when include_coding=True."""
    if not isinstance(parsed, dict):
        return [], []
    raw_coding = parsed.get('coding_questions') or []
    if not isinstance(raw_coding, list):
        return [], []

    valid = []
    for idx, item in enumerate(raw_coding, start=1):
        if not isinstance(item, dict):
            continue
        text = str(item.get('text') or item.get('question') or '').strip()
        starter = str(item.get('starterCode') or item.get('starter_code') or '').strip()
        solution = str(item.get('solutionCode') or item.get('solution_code') or '').strip()
        tcs = item.get('testCases') or item.get('test_cases') or []
        if not text or not starter or not isinstance(tcs, list) or not tcs:
            continue
        norm_tcs = []
        for tc_idx, tc in enumerate(tcs):
            if isinstance(tc, dict) and 'input' in tc and ('output' in tc or 'expected_output' in tc):
                norm_tcs.append({
                    'id': f'tc_{idx}_{tc_idx}',
                    'input': str(tc.get('input', '')),
                    'output': str(tc.get('output', tc.get('expected_output', ''))),
                    'isHidden': bool(tc.get('isHidden', tc.get('is_hidden', False))),
                })
        if not norm_tcs:
            continue
        valid.append({
            'text': text,
            'language': str(item.get('language') or 'python').lower(),
            'starterCode': starter,
            'solutionCode': solution,
            'testCases': norm_tcs,
        })
    return valid, []


def _question_similarity(a: str, b: str) -> float:
    ta = set(re.findall(r'[a-z0-9]+', a.lower()))
    tb = set(re.findall(r'[a-z0-9]+', b.lower()))
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / float(len(ta | tb))


def _deduplicate_mcqs(questions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    unique: List[Dict[str, Any]] = []
    for q in questions:
        if any(_question_similarity(q['question'], ex['question']) >= 0.78 for ex in unique):
            continue
        unique.append(q)
    return unique


def _build_mcq_prompt(
    chunk: str,
    target_count: int,
    difficulty: str,
    section_label: str,
    existing_questions: List[str],
    correction_errors: Optional[List[str]] = None,
    previous_raw: Optional[str] = None,
) -> str:
    avoid_block = ''
    if existing_questions:
        avoid_lines = '\n'.join(f'- {q[:140]}' for q in existing_questions[-12:])
        avoid_block = f'\nDo NOT duplicate or rephrase these already-generated questions:\n{avoid_lines}\n'

    correction_block = ''
    if correction_errors:
        err_text = '\n'.join(f'- {e}' for e in correction_errors[:8])
        correction_block = (
            '\nIMPORTANT — Your previous attempt failed strict validation for these reasons:\n'
            f'{err_text}\n'
            'Fix EVERY issue listed above and return completely valid JSON only.\n'
        )
        if previous_raw:
            correction_block += f'Previous flawed output snippet:\n{previous_raw[:1200]}\n'

    return f"""Based STRICTLY on the following educational video transcript ({section_label}), generate {target_count} high-quality Multiple Choice Questions (MCQs).

Difficulty: {difficulty}
Rules:
1. Every question, correct answer, and explanation MUST be directly supported by the transcript. Never invent outside facts.
2. Cover different concepts from the transcript. Avoid duplicate or trivial questions.
3. For programming or highly technical videos, ask clear conceptual or practical questions understandable by students.
4. Each question MUST have EXACTLY 4 unique, plausible options.
5. "correct_answer" MUST be copied character-for-character from one of the 4 options.
6. "explanation" MUST concisely explain why the correct answer is right based on the transcript.
7. Return VALID JSON ONLY — no Markdown code fences, no commentary.
{avoid_block}{correction_block}
Required exact JSON structure:
{{
  "questions": [
    {{
      "question": "Clear question text?",
      "options": [
        "Option A",
        "Option B",
        "Option C",
        "Option D"
      ],
      "correct_answer": "Option B",
      "explanation": "Concise explanation grounded in the transcript."
    }}
  ]
}}

Transcript ({section_label}):
\"\"\"
{chunk}
\"\"\""""


def _generate_mcqs_for_chunk(
    chunk: str,
    target_count: int,
    difficulty: str,
    section_label: str,
    existing_questions: List[str],
) -> Tuple[List[Dict[str, Any]], str]:
    """Generate validated MCQs for a single transcript chunk with up to 3 retry/correction attempts."""
    sys_instruct = (
        'You are an expert university examiner. Output strictly valid JSON matching the requested schema. '
        'Never include Markdown code fences. Ground every question and explanation strictly in the transcript.'
    )

    last_errors: List[str] = []
    previous_raw: Optional[str] = None
    best_valid: List[Dict[str, Any]] = []
    used_model = ''

    for attempt in range(1, MAX_RETRY_ATTEMPTS + 1):
        prompt = _build_mcq_prompt(
            chunk=chunk,
            target_count=target_count,
            difficulty=difficulty,
            section_label=section_label,
            existing_questions=existing_questions,
            correction_errors=last_errors if attempt > 1 else None,
            previous_raw=previous_raw if attempt > 1 else None,
        )
        raw_text, used_model = _call_gemini_json(prompt, sys_instruct, timeout=20)
        previous_raw = raw_text

        try:
            parsed = _parse_json_strict(raw_text)
        except json.JSONDecodeError as exc:
            last_errors = [f'Invalid JSON syntax: {exc.msg} at line {exc.lineno}, col {exc.colno}.']
            logger.warning('[Gemini Quiz] Attempt %d/%d JSON parse error (%s): %s', attempt, MAX_RETRY_ATTEMPTS, section_label, exc)
            continue

        valid, errors = _validate_and_normalize_mcq_payload(parsed)
        if len(valid) > len(best_valid):
            best_valid = valid

        if not errors and len(valid) >= min(target_count, 1):
            return valid[:target_count], used_model

        # Accept partial valid set on final attempt if we have at least 1 good question
        if attempt == MAX_RETRY_ATTEMPTS and best_valid:
            logger.info('[Gemini Quiz] Returning %d validated questions on final attempt (%s)', len(best_valid), section_label)
            return best_valid[:target_count], used_model

        last_errors = errors or ['No valid questions returned; ensure every required field is present.']
        logger.warning(
            '[Gemini Quiz] Attempt %d/%d validation issues (%s): %s',
            attempt, MAX_RETRY_ATTEMPTS, section_label, '; '.join(last_errors[:4]),
        )

    if best_valid:
        return best_valid[:target_count], used_model

    raise GeminiResponseError(
        'Gemini returned incomplete or invalid question JSON after 3 attempts: '
        + ('; '.join(last_errors[:2]) if last_errors else 'validation failed.')
    )


def _generate_optional_coding_challenges(
    transcript_excerpt: str,
    difficulty: str,
    max_coding: int = 1,
) -> List[Dict[str, Any]]:
    """Best-effort coding challenge generation when include_coding=True and video teaches coding."""
    if max_coding <= 0:
        return []
    prompt = f"""Analyze whether this transcript teaches programming/coding concepts.
If YES, generate {max_coding} concise, solvable coding challenge(s) directly matching the concepts taught.
If NO (e.g., theory/non-programming video), return {{"coding_questions": []}}.

Difficulty: {difficulty}
Return STRICT JSON ONLY:
{{
  "coding_questions": [
    {{
      "text": "Clear problem description",
      "language": "python",
      "starterCode": "def solution(x):\\n    pass",
      "solutionCode": "def solution(x):\\n    return x",
      "testCases": [
        {{"input": "1", "output": "1", "isHidden": false}}
      ]
    }}
  ]
}}

Transcript excerpt:
\"\"\"
{transcript_excerpt[:6000]}
\"\"\""""
    try:
        raw, _ = _call_gemini_json(
            prompt,
            'Return strict JSON only. Generate coding challenges only if the transcript teaches programming.',
            timeout=15,
        )
        parsed = _parse_json_strict(raw)
        valid, _ = _validate_and_normalize_coding_payload(parsed)
        return valid[:max_coding]
    except Exception as exc:
        logger.info('[Gemini Quiz] Optional coding challenge skipped: %s', exc)
        return []


def _format_for_exam_creator(
    mcqs: List[Dict[str, Any]],
    coding_items: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Format validated questions so they satisfy BOTH:
    - Strict fields: question, options, correct_answer, explanation
    - Existing FacultyExamCreate.tsx / create_from_scratch schema: id, type, text, points, options:[{id,text,isCorrect}]
    """
    ts = int(timezone.now().timestamp())
    result: List[Dict[str, Any]] = []

    for i, q in enumerate(mcqs):
        opt_objs = []
        for opt_idx, opt_text in enumerate(q['options']):
            opt_objs.append({
                'id': f'opt_{i}_{opt_idx}_{ts}',
                'text': opt_text,
                'isCorrect': opt_text == q['correct_answer'],
            })
        result.append({
            'id': f'gen_mcq_{i}_{ts}',
            'type': 'mcq',
            'question': q['question'],
            'text': q['question'],
            'points': 5,
            'options': opt_objs,
            'correct_answer': q['correct_answer'],
            'explanation': q['explanation'],
        })

    for i, cq in enumerate(coding_items):
        result.append({
            'id': f'gen_coding_{i}_{ts}',
            'type': 'coding',
            'question': cq['text'],
            'text': cq['text'],
            'points': 15,
            'language': cq['language'],
            'starterCode': cq['starterCode'],
            'solutionCode': cq['solutionCode'],
            'testCases': cq['testCases'],
        })

    return result


def _sample_chunks_for_target(
    chunks: List[str],
    mcq_target: int,
    max_words_per_call: int = MAX_EXCERPT_WORDS_PER_CALL,
) -> List[Tuple[str, str]]:
    """
    Bound the number of Gemini API calls so very long videos (e.g. 46 chunks / 77k words)
    do NOT trigger 46 sequential requests, 429 rate limits, or 504 timeouts.

    Instead, evenly sample representative excerpts across the full video (start, middle, end):
      - 3–6 MCQs  -> 1 call  (up to ~2,400 words sampled evenly across all sections)
      - 7–12 MCQs -> 2 calls (covering first half & second half)
      - 13–20 MCQs -> 3 calls (covering start, middle & end)
    """
    if not chunks:
        return []

    total = len(chunks)
    if mcq_target <= 6:
        max_calls = 1
    elif mcq_target <= 12:
        max_calls = 2
    else:
        max_calls = 3

    num_calls = min(total, max_calls)
    sampled: List[Tuple[str, str]] = []

    if num_calls == 1 and total == 1:
        words = chunks[0].split()
        text = ' '.join(words[:max_words_per_call]) if len(words) > max_words_per_call else chunks[0]
        return [(text, 'Full transcript')]

    for call_idx in range(num_calls):
        start_i = (call_idx * total) // num_calls
        end_i = max(start_i + 1, ((call_idx + 1) * total) // num_calls)
        bucket = chunks[start_i:end_i]
        # Pick up to 3 evenly spaced chunks inside this bucket and allocate word budget equally
        sample_count = min(len(bucket), 3)
        if sample_count == 1:
            chosen_indices = [0]
        elif sample_count == 2:
            chosen_indices = [0, len(bucket) - 1]
        else:
            chosen_indices = [0, len(bucket) // 2, len(bucket) - 1]

        words_each = max(350, max_words_per_call // sample_count)
        parts: List[str] = []
        for ci in chosen_indices:
            w = bucket[ci].split()
            excerpt = ' '.join(w[:words_each]) if len(w) > words_each else bucket[ci]
            parts.append(f'[Part {start_i + ci + 1}/{total}] {excerpt}')
        label = f'Section {call_idx + 1} of {num_calls} (covering parts {start_i + 1}-{end_i} of {total})'
        sampled.append(('\n\n'.join(parts), label))

    return sampled


def generate_exam_content(
    transcript: str,
    difficulty: str = 'Intermediate',
    count: int = 5,
    include_coding: bool = True,
    return_metadata: bool = False,
):
    """
    Preprocess, dynamically size, evenly sample across the full video, generate (with
    parallel optional coding call), retry-correct, validate, and deduplicate exam questions
    grounded strictly in the YouTube transcript.
    """
    cleaned = clean_transcript(transcript)
    word_count = count_words(cleaned)

    if word_count == 0:
        raise TranscriptUnavailableError('The extracted transcript is empty.')
    if word_count < MIN_TRANSCRIPT_WORDS:
        raise TranscriptTooShortError(
            f'Transcript is too short ({word_count} words). At least {MIN_TRANSCRIPT_WORDS} words of educational content are required to generate reliable questions.'
        )

    target_total, count_warning = determine_dynamic_question_count(word_count, count)
    warnings: List[str] = [count_warning] if count_warning else []

    # Reserve 1 slot for a coding challenge only if requested and transcript has enough content
    coding_slots = 1 if (include_coding and target_total >= 4 and word_count >= 250) else 0
    mcq_target = max(3, target_total - coding_slots) if include_coding else target_total

    chunks = chunk_transcript(cleaned)
    sampled_sections = _sample_chunks_for_target(chunks, mcq_target)

    # Launch optional coding challenge in parallel so it adds ~0s to total wall-clock latency
    coding_future = None
    executor = ThreadPoolExecutor(max_workers=2) if coding_slots > 0 else None
    if executor is not None:
        coding_excerpt = sampled_sections[0][0] if sampled_sections else cleaned[:6000]
        coding_future = executor.submit(
            _generate_optional_coding_challenges,
            coding_excerpt,
            difficulty,
            coding_slots,
        )

    collected_mcqs: List[Dict[str, Any]] = []
    engine_used = ''
    try:
        remaining = mcq_target
        for idx, (section_text, section_label) in enumerate(sampled_sections, start=1):
            if remaining <= 0:
                break
            sections_left = len(sampled_sections) - idx + 1
            section_target = max(1, (remaining + sections_left - 1) // sections_left)
            chunk_mcqs, engine_used = _generate_mcqs_for_chunk(
                chunk=section_text,
                target_count=section_target,
                difficulty=difficulty,
                section_label=section_label,
                existing_questions=[q['question'] for q in collected_mcqs],
            )
            collected_mcqs.extend(chunk_mcqs)
            remaining = mcq_target - len(collected_mcqs)

        coding_items: List[Dict[str, Any]] = []
        if coding_future is not None:
            coding_items = coding_future.result(timeout=30)
    finally:
        if executor is not None:
            executor.shutdown(wait=False)

    deduped_mcqs = _deduplicate_mcqs(collected_mcqs)[:mcq_target]

    if not deduped_mcqs:
        raise GeminiResponseError('No valid unique MCQ questions could be generated from this transcript.')

    formatted = _format_for_exam_creator(deduped_mcqs, coding_items)

    if return_metadata:
        return {
            'questions': formatted,
            'transcript_length': len(cleaned),
            'transcript_words': word_count,
            'chunks_processed': len(sampled_sections),
            'total_chunks': len(chunks),
            'requested_count': int(count or 5),
            'generated_count': len(formatted),
            'mcq_count': len(deduped_mcqs),
            'coding_count': len(coding_items),
            'engine_used': engine_used,
            'warnings': warnings,
        }

    return formatted
