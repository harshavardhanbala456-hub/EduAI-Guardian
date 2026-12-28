"""
AI Speech Analysis & Evaluation Engine for Voice-Based Communication Assessments.

Combines:
1. Real measurable NLP/linguistic & acoustic-timing analysis (always available, zero fabricated scores)
2. Optional Google Gemini LLM enrichment when GEMINI_API_KEY is configured in environment variables

Scoring weights (exact total = 100%):
- Grammar Accuracy: 15%
- Vocabulary Usage: 10%
- Pronunciation: 15% (only scored when real word-level acoustic/STT confidence exists; otherwise marked Unavailable & weight redistributed transparently)
- Fluency: 15%
- Confidence and Delivery: 10% (measures vocal consistency & hesitation only — not psychological confidence)
- Topic Relevance: 15%
- Content Quality: 10%
- Communication Effectiveness: 10%
"""
import json
import logging
import re
from collections import Counter
from typing import Any, Dict, List, Optional, Tuple

from decouple import config

logger = logging.getLogger(__name__)

WEIGHTS = {
    'grammar': 0.15,
    'vocabulary': 0.10,
    'pronunciation': 0.15,
    'fluency': 0.15,
    'delivery': 0.10,
    'topic_relevance': 0.15,
    'content_quality': 0.10,
    'communication': 0.10,
}

SUGGESTED_TOPICS: List[Dict[str, Any]] = [
    {
        'id': 'self_introduction',
        'title': 'Self Introduction',
        'category': 'Personal',
        'prompt': 'Please introduce yourself, including your academic background, key strengths, interests, and what motivates your learning journey.',
        'keywords': ['name', 'student', 'study', 'background', 'interest', 'skill', 'strength', 'goal', 'learn', 'passion', 'university', 'course', 'experience'],
        'follow_ups': [
            'Which achievement are you most proud of and why?',
            'How do your current strengths help you collaborate in a team?',
            'What is one skill you are actively working to improve this semester?',
        ],
    },
    {
        'id': 'career_goals',
        'title': 'My Career Goals',
        'category': 'Career',
        'prompt': 'Describe your short-term and long-term career goals, the skills you need to achieve them, and why this path excites you.',
        'keywords': ['career', 'goal', 'future', 'job', 'skill', 'learn', 'plan', 'experience', 'industry', 'role', 'growth', 'project', 'achieve', 'company'],
        'follow_ups': [
            'What concrete steps are you taking over the next six months toward this goal?',
            'Who or what inspired your interest in this career path?',
            'What obstacle do you anticipate and how will you overcome it?',
        ],
    },
    {
        'id': 'artificial_intelligence',
        'title': 'Artificial Intelligence',
        'category': 'Technology',
        'prompt': 'Speak about how Artificial Intelligence is changing our daily lives. Try to explain your thoughts clearly with real-world examples.',
        'keywords': ['ai', 'artificial', 'intelligence', 'machine', 'learning', 'data', 'model', 'automation', 'education', 'health', 'daily', 'example', 'ethics', 'privacy', 'future'],
        'follow_ups': [
            'Can you share a real-world example of AI you personally use?',
            'What are the biggest advantages and risks of rapid AI adoption?',
            'How should students and professionals adapt their skills in an AI-driven world?',
        ],
    },
    {
        'id': 'technology_innovation',
        'title': 'Technology and Innovation',
        'category': 'Technology',
        'prompt': 'Discuss one recent technological innovation that has transformed society and explain how it creates both opportunities and challenges.',
        'keywords': ['technology', 'innovation', 'digital', 'internet', 'software', 'device', 'society', 'change', 'future', 'efficiency', 'challenge', 'impact', 'cloud', 'mobile'],
        'follow_ups': [
            'Why do you think this innovation succeeded where earlier ideas failed?',
            'Who benefits most from this technology and who might be left behind?',
            'What is your personal opinion on how governments should regulate new tech?',
        ],
    },
    {
        'id': 'environmental_protection',
        'title': 'Environmental Protection',
        'category': 'Society',
        'prompt': 'Explain the most urgent environmental challenges today and share practical actions individuals and communities can take.',
        'keywords': ['environment', 'climate', 'pollution', 'energy', 'renewable', 'recycle', 'water', 'plastic', 'carbon', 'sustainable', 'green', 'protect', 'nature', 'future'],
        'follow_ups': [
            'What practical habit can students adopt immediately to reduce waste?',
            'How can technology help solve climate or pollution challenges?',
            'Should responsibility fall primarily on individuals, companies, or governments?',
        ],
    },
    {
        'id': 'education_system',
        'title': 'Education System',
        'category': 'Education',
        'prompt': 'Share your perspective on how modern education can better prepare students for real-world careers and lifelong learning.',
        'keywords': ['education', 'school', 'university', 'student', 'teacher', 'learning', 'skill', 'practical', 'exam', 'online', 'knowledge', 'creative', 'critical', 'system'],
        'follow_ups': [
            'How has online or AI-assisted learning changed your study habits?',
            'What is one improvement you would prioritize in your own university curriculum?',
            'Do exams accurately measure practical understanding? Why or why not?',
        ],
    },
    {
        'id': 'leadership_skills',
        'title': 'Leadership Skills',
        'category': 'Soft Skills',
        'prompt': 'Explain what makes an effective leader in a team or organization, using an example from your studies, sports, or work.',
        'keywords': ['leader', 'leadership', 'team', 'trust', 'listen', 'decision', 'responsibility', 'motivate', 'communication', 'vision', 'respect', 'support', 'conflict', 'example'],
        'follow_ups': [
            'Tell me about a time you led or supported a group through a challenge.',
            'How should a leader handle disagreement between team members?',
            'Is leadership an innate trait or a skill anyone can develop?',
        ],
    },
    {
        'id': 'communication_skills',
        'title': 'Communication Skills',
        'category': 'Soft Skills',
        'prompt': 'Discuss why clear verbal and listening skills are essential in both academic and professional environments.',
        'keywords': ['communication', 'listen', 'speak', 'clear', 'audience', 'message', 'feedback', 'team', 'understand', 'body', 'language', 'email', 'presentation', 'confidence'],
        'follow_ups': [
            'What makes active listening just as important as speaking clearly?',
            'How do you adjust your communication style for technical vs. non-technical listeners?',
            'What is the biggest communication challenge in remote or online teams?',
        ],
    },
    {
        'id': 'current_affairs',
        'title': 'Current Affairs',
        'category': 'General',
        'prompt': 'Pick a recent news topic or global trend that caught your attention, summarize what happened, and explain why it matters.',
        'keywords': ['news', 'global', 'world', 'economy', 'policy', 'society', 'trend', 'impact', 'issue', 'community', 'opinion', 'because', 'change', 'future'],
        'follow_ups': [
            'Why did you choose this particular topic?',
            'What are two different viewpoints people hold on this issue?',
            'How might this development evolve over the next year?',
        ],
    },
    {
        'id': 'interview_preparation',
        'title': 'Interview Preparation',
        'category': 'Career',
        'prompt': 'Answer the classic interview question: "Tell me about a challenging project or problem you solved and what you learned from it."',
        'keywords': ['project', 'problem', 'challenge', 'solution', 'team', 'result', 'learned', 'approach', 'deadline', 'role', 'responsibility', 'outcome', 'skill', 'improved'],
        'follow_ups': [
            'If you could redo that project today, what would you change?',
            'How did you measure whether your solution was successful?',
            'Why should an employer hire you for a fast-paced role?',
        ],
    },
    {
        'id': 'group_discussion',
        'title': 'Group Discussion Topics',
        'category': 'Academic',
        'prompt': 'Present a balanced argument on whether remote work and hybrid learning are more effective than fully in-person collaboration.',
        'keywords': ['remote', 'hybrid', 'office', 'collaboration', 'productivity', 'flexibility', 'balance', 'communication', 'advantage', 'disadvantage', 'team', 'opinion', 'however', 'example'],
        'follow_ups': [
            'What is the strongest argument against your own position?',
            'Can you give a specific example where in-person work clearly wins?',
            'What policy would you design if you managed a hybrid team?',
        ],
    },
    {
        'id': 'custom_topic',
        'title': 'Custom Topic',
        'category': 'Open',
        'prompt': 'Speak clearly on your chosen topic. Organize your response with a brief introduction, two or three supporting points with examples, and a concise conclusion.',
        'keywords': [],
        'follow_ups': [
            'Why did you choose this topic?',
            'Can you provide a real-world example that supports your main point?',
            'What are the key advantages and disadvantages of this topic?',
            'What is your personal opinion or takeaway?',
        ],
    },
]

STOP_WORDS = {
    'the', 'a', 'an', 'and', 'or', 'but', 'if', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
    'by', 'from', 'up', 'about', 'into', 'over', 'after', 'is', 'are', 'was', 'were', 'be',
    'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
    'should', 'can', 'may', 'might', 'shall', 'i', 'you', 'he', 'she', 'it', 'we', 'they',
    'me', 'him', 'her', 'us', 'them', 'my', 'your', 'his', 'our', 'their', 'this', 'that',
    'these', 'those', 'as', 'not', 'no', 'so', 'than', 'too', 'very', 'just', 'then',
    'also', 'there', 'here', 'when', 'where', 'why', 'how', 'all', 'each', 'both', 'some',
    'such', 'only', 'own', 'same', 'more', 'most', 'other', 'which', 'who', 'what',
}

FILLER_PATTERNS = [
    r'\bum+\b', r'\buh+\b', r'\berm+\b', r'\bhmm+\b', r'\bah+\b',
    r'\byou know\b', r'\bi mean\b', r'\bkind of\b', r'\bsort of\b',
    r'\bbasically\b', r'\bliterally\b', r'\bactually\b',
]

BASIC_WORD_UPGRADES = {
    'good': (['effective', 'beneficial', 'compelling'], 'Using effective collaboration strategies improved our project outcome.'),
    'bad': (['adverse', 'detrimental', 'ineffective'], 'Poor planning can have an adverse impact on team productivity.'),
    'big': (['significant', 'substantial', 'major'], 'Automation has created a significant shift in modern industries.'),
    'very': (['remarkably', 'considerably', 'exceptionally'], 'Clear communication is remarkably valuable in leadership roles.'),
    'thing': (['factor', 'aspect', 'element'], 'Data privacy is a critical factor in adopting new AI tools.'),
    'things': (['elements', 'considerations', 'factors'], 'Several key considerations shaped our final decision.'),
    'get': (['obtain', 'acquire', 'achieve'], 'Students can acquire practical experience through hands-on projects.'),
    'help': (['assist', 'facilitate', 'enable'], 'Structured feedback helps facilitate measurable improvement.'),
    'make': (['create', 'establish', 'develop'], 'Engineers develop scalable solutions to solve real-world problems.'),
    'important': (['essential', 'vital', 'crucial'], 'Critical thinking is essential for evaluating complex information.'),
    'nice': (['valuable', 'constructive', 'impressive'], 'Our mentor shared constructive feedback after the presentation.'),
    'lot': (['considerable', 'numerous', 'extensive'], 'There are numerous real-world applications of machine learning.'),
}

TRANSITION_MARKERS = [
    'first', 'firstly', 'second', 'secondly', 'third', 'finally', 'however', 'therefore',
    'moreover', 'furthermore', 'additionally', 'in addition', 'for example', 'for instance',
    'such as', 'as a result', 'consequently', 'on the other hand', 'in conclusion',
    'overall', 'to summarize', 'because', 'although', 'while', 'meanwhile',
]

EXAMPLE_MARKERS = [
    'for example', 'for instance', 'such as', 'specifically', 'in my experience',
    'one example', 'real-world', 'case', 'personally', 'like when', 'imagine',
]

REASONING_MARKERS = [
    'because', 'since', 'therefore', 'thus', 'hence', 'consequently', 'due to',
    'leads to', 'results in', 'this means', 'in order to', 'so that',
]

# Common spoken grammar patterns -> (regex, issue label, explanation, replacement_fn)
GRAMMAR_RULES = [
    (
        re.compile(r'\bi\s+am\s+agree\b', re.I),
        'Extra auxiliary verb with "agree"',
        '"Agree" is a verb in English, so omit "am".',
        lambda m: 'I agree',
    ),
    (
        re.compile(r'\bmore\s+better\b', re.I),
        'Double comparative',
        '"Better" is already comparative; do not combine with "more".',
        lambda m: 'better',
    ),
    (
        re.compile(r'\bmore\s+easier\b', re.I),
        'Double comparative',
        '"Easier" is already comparative; omit "more".',
        lambda m: 'easier',
    ),
    (
        re.compile(r'\bdidn\'?t\s+went\b', re.I),
        'Incorrect past-tense verb after "didn\'t"',
        'Use the base verb "go" after "did/didn\'t".',
        lambda m: "didn't go",
    ),
    (
        re.compile(r'\bhe\s+don\'?t\b', re.I),
        'Subject-verb agreement',
        'Use "doesn\'t" with third-person singular subject "he".',
        lambda m: "he doesn't",
    ),
    (
        re.compile(r'\bshe\s+don\'?t\b', re.I),
        'Subject-verb agreement',
        'Use "doesn\'t" with third-person singular subject "she".',
        lambda m: "she doesn't",
    ),
    (
        re.compile(r'\bit\s+don\'?t\b', re.I),
        'Subject-verb agreement',
        'Use "doesn\'t" with third-person singular subject "it".',
        lambda m: "it doesn't",
    ),
    (
        re.compile(r'\bpeople\s+is\b', re.I),
        'Subject-verb agreement',
        '"People" is plural, so use "are".',
        lambda m: 'people are',
    ),
    (
        re.compile(r'\bthere\s+is\s+(many|several|two|three|lots\s+of)\b', re.I),
        'Plural existential agreement',
        'Use "there are" before plural quantifiers.',
        lambda m: f"there are {m.group(1)}",
    ),
    (
        re.compile(r'\b(discuss|explained)\s+about\b', re.I),
        'Unnecessary preposition "about"',
        '"Discuss" and "explain" take a direct object without "about".',
        lambda m: m.group(1),
    ),
    (
        re.compile(r'\breturn\s+back\b', re.I),
        'Redundant phrase',
        '"Return" already implies going back.',
        lambda m: 'return',
    ),
    (
        re.compile(r'\ba\s+(apple|example|idea|opportunity|hour|issue|organization|important|effective|ai|engineer)\b', re.I),
        'Article mismatch (a/an)',
        'Use "an" before vowel sounds.',
        lambda m: f"an {m.group(1)}",
    ),
    (
        re.compile(r'\b(\w+)\s+\1\b', re.I),
        'Repeated consecutive word',
        'Remove the accidentally duplicated word.',
        lambda m: m.group(1),
    ),
    (
        re.compile(r'\bi\s+(?!am\b|have\b|will\b)([a-z]+)\b'),
        None,  # Placeholder skipped unless standalone lowercase pronoun
        None,
        None,
    ),
]


def get_topic_definition(topic_title: str) -> Dict[str, Any]:
    needle = (topic_title or '').strip().lower()
    for t in SUGGESTED_TOPICS:
        if t['title'].lower() == needle or t['id'].lower() == needle:
            return t
    return {
        'id': 'custom_topic',
        'title': topic_title.strip() or 'Custom Topic',
        'category': 'Open',
        'prompt': f'Please speak clearly about "{topic_title.strip() or "your chosen topic"}". Explain your main idea with supporting examples and share your perspective.',
        'keywords': [w for w in re.findall(r'[a-zA-Z]{3,}', needle) if w not in STOP_WORDS],
        'follow_ups': [
            f'Why did you choose to speak about {topic_title.strip() or "this topic"}?',
            'Can you provide a real-world example that illustrates your main point?',
            'What are the key advantages and challenges related to this topic?',
            'What is your personal conclusion or takeaway?',
        ],
    }


def _try_gemini_json(prompt: str) -> Optional[Dict[str, Any]]:
    """Call Google Gemini API if GEMINI_API_KEY is configured; returns parsed JSON or None."""
    api_key = config('GEMINI_API_KEY', default='').strip()
    if not api_key:
        return None
    try:
        import google.generativeai as genai
        genai.configure(api_key=api_key)
        model = genai.GenerativeModel('gemini-2.5-flash')
        resp = model.generate_content(prompt)
        text = (resp.text or '').strip()
        # Strip markdown fences if present
        if text.startswith('```'):
            text = re.sub(r'^```(?:json)?\s*', '', text)
            text = re.sub(r'\s*```$', '', text)
        return json.loads(text)
    except Exception as exc:
        logger.warning("Gemini speaking analysis unavailable, falling back to measured NLP engine: %s", exc)
        return None


def generate_adaptive_follow_ups(topic: str, difficulty: str = 'intermediate', transcript: str = '') -> List[str]:
    """Generate 3 adaptive follow-up questions tailored to the student's topic and spoken answer."""
    topic_def = get_topic_definition(topic)

    if transcript and len(transcript.split()) >= 8:
        ai_prompt = (
            f'You are a friendly AI communication coach. A {difficulty}-level student spoke about "{topic}".\n'
            f'Their transcript:\n"""{transcript[:1200]}"""\n\n'
            'Return ONLY valid JSON: {"follow_ups": ["q1", "q2", "q3"]} with 3 concise, open-ended follow-up '
            'questions tailored to what they said (asking for reasoning, real-world examples, pros/cons, or reflection).'
        )
        ai_res = _try_gemini_json(ai_prompt)
        if ai_res and isinstance(ai_res.get('follow_ups'), list) and len(ai_res['follow_ups']) >= 2:
            return [str(q).strip() for q in ai_res['follow_ups'][:3] if str(q).strip()]

    # Smart deterministic adaptation based on what was missing in the transcript
    low = (transcript or '').lower()
    questions = list(topic_def['follow_ups'])
    if transcript:
        if not any(m in low for m in EXAMPLE_MARKERS):
            questions.insert(0, f'Can you give a concrete real-world example related to {topic}?')
        if not any(m in low for m in ('however', 'disadvantage', 'challenge', 'risk', 'drawback')):
            questions.append(f'What potential disadvantages or challenges should people consider about {topic}?')
    return questions[:3]


def _clamp(val: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return round(max(lo, min(hi, float(val))), 1)


def _level_from_score(score: float) -> str:
    if score >= 85:
        return 'Excellent'
    if score >= 70:
        return 'Advanced'
    if score >= 50:
        return 'Intermediate'
    return 'Beginner'


def _split_sentences(text: str) -> List[str]:
    raw = [s.strip() for s in re.split(r'(?<=[.!?])\s+', text.strip()) if s.strip()]
    if len(raw) == 1 and len(raw[0].split()) > 28:
        # Unpunctuated STT transcripts: break roughly into clauses for readability
        raw = [c.strip() for c in re.split(r'\s+(?=and then|but |however |because |so |also )', raw[0], flags=re.I) if c.strip()]
    return raw


def _analyze_grammar(transcript: str, sentences: List[str]) -> Tuple[float, List[Dict[str, str]]]:
    corrections: List[Dict[str, str]] = []
    words = re.findall(r"[A-Za-z']+", transcript)
    if not words:
        return 0.0, []

    for sent in sentences:
        for pattern, issue, explanation, repl_fn in GRAMMAR_RULES:
            if issue is None or repl_fn is None:
                continue
            m = pattern.search(sent)
            if m:
                corrected = pattern.sub(repl_fn, sent, count=1)
                if corrected != sent:
                    corrections.append({
                        'original': sent,
                        'mistake': issue,
                        'corrected': corrected,
                        'explanation': explanation,
                    })
                    if len(corrections) >= 8:
                        break
        # Check lowercase standalone 'i'
        if re.search(r'(^|\s)i(\s|$)', sent):
            corrections.append({
                'original': sent,
                'mistake': 'Capitalization of pronoun "I"',
                'corrected': re.sub(r'(^|\s)i(\s|$)', r'\1I\2', sent),
                'explanation': 'The first-person singular pronoun "I" is always capitalized.',
            })
        if len(corrections) >= 8:
            break

    # Normalize error penalty per 100 words so longer speeches aren't unfairly penalized
    errors_per_100 = (len(corrections) / max(len(words), 15)) * 100.0
    score = 94.0 - (errors_per_100 * 5.2)
    # Very short responses get lower confidence ceiling
    if len(words) < 15:
        score = min(score, 62.0)
    return _clamp(score, 25.0, 98.0), corrections


def _analyze_vocabulary(words_lower: List[str]) -> Tuple[float, List[Dict[str, Any]], float, List[str]]:
    content_words = [w for w in words_lower if len(w) > 2 and w not in STOP_WORDS]
    if not words_lower:
        return 0.0, [], 0.0, []

    ttr = len(set(words_lower)) / max(1, len(words_lower))
    content_ttr = len(set(content_words)) / max(1, len(content_words))
    freq = Counter(content_words)
    repeated = [w for w, c in freq.most_common(6) if c >= 3 and len(w) >= 3]

    suggestions: List[Dict[str, Any]] = []
    seen = set()
    for word, count in freq.most_common(20):
        if word in BASIC_WORD_UPGRADES and word not in seen:
            alts, example = BASIC_WORD_UPGRADES[word]
            suggestions.append({
                'word': word,
                'count': count,
                'alternatives': alts,
                'example': example,
            })
            seen.add(word)
        if len(suggestions) >= 6:
            break

    # Also detect any basic word used >=2 times even if not top-frequency
    if len(suggestions) < 3:
        for w in words_lower:
            if w in BASIC_WORD_UPGRADES and w not in seen:
                alts, example = BASIC_WORD_UPGRADES[w]
                suggestions.append({
                    'word': w,
                    'count': words_lower.count(w),
                    'alternatives': alts,
                    'example': example,
                })
                seen.add(w)
            if len(suggestions) >= 5:
                break

    advanced_words = [w for w in content_words if len(w) >= 8]
    adv_ratio = len(advanced_words) / max(1, len(content_words))

    score = 45.0 + (content_ttr * 38.0) + min(18.0, adv_ratio * 80.0) - min(18.0, len(repeated) * 3.5)
    if len(words_lower) < 20:
        score = min(score, 65.0)
    return _clamp(score, 25.0, 98.0), suggestions, round(ttr, 2), repeated


def _analyze_pronunciation(word_confidences: Optional[List[Dict[str, Any]]]) -> Tuple[Optional[float], bool, List[Dict[str, Any]]]:
    """
    Only compute pronunciation findings when real word-level acoustic/STT confidence
    data is actually provided. Never fabricate pronunciation scores!
    """
    if not isinstance(word_confidences, list) or len(word_confidences) < 3:
        return None, False, []

    valid = []
    for item in word_confidences:
        if isinstance(item, dict) and 'confidence' in item and item.get('word'):
            try:
                conf = float(item['confidence'])
                if 0.0 <= conf <= 1.0:
                    valid.append((str(item['word']).strip(), conf))
            except (TypeError, ValueError):
                continue

    if len(valid) < 3:
        return None, False, []

    avg_conf = sum(c for _, c in valid) / len(valid)
    score = _clamp(avg_conf * 100.0, 20.0, 98.0)
    feedback = []
    seen = set()
    for word, conf in sorted(valid, key=lambda x: x[1]):
        clean = re.sub(r'[^a-zA-Z]', '', word).lower()
        if conf < 0.78 and len(clean) >= 3 and clean not in seen:
            seen.add(clean)
            feedback.append({
                'word': clean,
                'confidence': round(conf * 100),
                'guidance': f'Articulate each syllable of "{clean}" clearly at a steady pace and re-check vowel clarity.',
                'suggestion': f'Practice saying "{clean}" slowly three times, then inside a full sentence.',
            })
        if len(feedback) >= 6:
            break
    return score, True, feedback


def _analyze_fluency_and_delivery(
    transcript_lower: str,
    word_count: int,
    duration_seconds: float,
    pause_count: int,
    total_silence_seconds: float,
    sentences: List[str],
) -> Tuple[float, float, Optional[float], Dict[str, Any]]:
    filler_hits: Dict[str, int] = {}
    total_fillers = 0
    for pat in FILLER_PATTERNS:
        matches = re.findall(pat, transcript_lower)
        if matches:
            label = matches[0].strip()
            filler_hits[label] = filler_hits.get(label, 0) + len(matches)
            total_fillers += len(matches)

    wpm = None
    if duration_seconds >= 3.0 and word_count > 0:
        wpm = round((word_count / duration_seconds) * 60.0, 1)

    # Ideal conversational speaking rate: 110–160 WPM
    rate_score = 72.0
    if wpm is not None:
        if 110 <= wpm <= 160:
            rate_score = 94.0
        elif 90 <= wpm < 110 or 160 < wpm <= 185:
            rate_score = 80.0
        elif 70 <= wpm < 90 or 185 < wpm <= 210:
            rate_score = 65.0
        else:
            rate_score = 48.0

    filler_ratio = total_fillers / max(1, word_count)
    filler_penalty = min(30.0, filler_ratio * 220.0)
    pause_penalty = min(20.0, max(0, pause_count - 2) * 3.0)
    fluency = _clamp(rate_score - filler_penalty - pause_penalty, 25.0, 98.0)

    # Delivery consistency (vocal steadiness & silence ratio — NOT psychological confidence!)
    silence_ratio = (total_silence_seconds / duration_seconds) if duration_seconds > 0 else 0.0
    sent_lengths = [len(s.split()) for s in sentences] or [word_count]
    avg_len = sum(sent_lengths) / max(1, len(sent_lengths))
    len_variance = sum((l - avg_len) ** 2 for l in sent_lengths) / max(1, len(sent_lengths))
    consistency_bonus = 10.0 if len_variance < 60 else (4.0 if len_variance < 120 else 0.0)

    delivery = _clamp(84.0 + consistency_bonus - min(28.0, silence_ratio * 45.0) - min(18.0, total_fillers * 2.5), 25.0, 98.0)
    if word_count < 15:
        fluency = min(fluency, 60.0)
        delivery = min(delivery, 60.0)

    metrics = {
        'filler_words': filler_hits,
        'total_fillers': total_fillers,
        'pause_count': pause_count,
        'total_silence_seconds': round(total_silence_seconds, 1),
        'silence_ratio_percent': round(silence_ratio * 100, 1),
        'words_per_minute': wpm,
        'delivery_note': (
            'This score reflects measurable vocal delivery consistency, pause frequency, and hesitation '
            'patterns only — it does not measure psychological confidence.'
        ),
    }
    return fluency, delivery, wpm, metrics


def _analyze_topic_content_comm(
    topic: str,
    transcript_lower: str,
    words_lower: List[str],
    sentences: List[str],
) -> Tuple[float, float, float, List[str], List[str]]:
    topic_def = get_topic_definition(topic)
    expected_keywords = topic_def.get('keywords') or []
    word_set = set(words_lower)

    covered = [kw for kw in expected_keywords if kw in transcript_lower or kw in word_set]
    missing = [kw for kw in expected_keywords if kw not in covered]

    if expected_keywords:
        coverage_ratio = len(covered) / max(1, min(len(expected_keywords), 6))
        topic_score = 45.0 + min(52.0, coverage_ratio * 52.0)
    else:
        # Custom topic without preset list: rely on word richness & coherence
        topic_score = 68.0 if len(words_lower) >= 40 else 55.0

    # Content quality: examples, reasoning, depth
    example_count = sum(1 for m in EXAMPLE_MARKERS if m in transcript_lower)
    reasoning_count = sum(1 for m in REASONING_MARKERS if m in transcript_lower)
    depth_bonus = min(22.0, (len(words_lower) / 120.0) * 22.0)
    content_score = 42.0 + depth_bonus + min(18.0, example_count * 9.0) + min(16.0, reasoning_count * 6.0)

    # Communication effectiveness: transition markers + logical sentence length balance
    transition_count = sum(1 for m in TRANSITION_MARKERS if m in transcript_lower)
    sent_count = max(1, len(sentences))
    avg_words_per_sent = len(words_lower) / sent_count
    balance_score = 18.0 if 9 <= avg_words_per_sent <= 24 else (10.0 if 6 <= avg_words_per_sent <= 30 else 4.0)
    comm_score = 46.0 + balance_score + min(22.0, transition_count * 5.5) + min(12.0, sent_count * 2.0)

    return _clamp(topic_score, 25.0, 98.0), _clamp(content_score, 25.0, 98.0), _clamp(comm_score, 25.0, 98.0), covered[:8], missing[:6]


def analyze_speech(
    topic: str,
    task_prompt: str,
    transcript: str,
    duration_seconds: float,
    difficulty: str = 'intermediate',
    word_confidences: Optional[List[Dict[str, Any]]] = None,
    pause_count: int = 0,
    total_silence_seconds: float = 0.0,
    follow_up_qa: Optional[List[Dict[str, str]]] = None,
) -> Dict[str, Any]:
    """
    Execute full measurable speech assessment across all 8 weighted categories.
    Enriches feedback with Gemini LLM if GEMINI_API_KEY is configured.
    """
    clean_text = (transcript or '').strip()
    if follow_up_qa:
        extra = ' '.join((qa.get('answer') or '').strip() for qa in follow_up_qa if isinstance(qa, dict))
        if extra.strip():
            clean_text = f"{clean_text} {extra.strip()}".strip()

    words_lower = re.findall(r"[a-zA-Z']+", clean_text.lower())
    word_count = len(words_lower)
    sentences = _split_sentences(clean_text)

    grammar_score, grammar_corrections = _analyze_grammar(clean_text, sentences)
    vocab_score, vocab_suggestions, ttr, repeated_words = _analyze_vocabulary(words_lower)
    pron_score, pron_available, pron_feedback = _analyze_pronunciation(word_confidences)
    fluency_score, delivery_score, wpm, delivery_metrics = _analyze_fluency_and_delivery(
        clean_text.lower(), word_count, duration_seconds, pause_count, total_silence_seconds, sentences
    )
    topic_score, content_score, comm_score, covered_pts, missing_pts = _analyze_topic_content_comm(
        topic, clean_text.lower(), words_lower, sentences
    )

    # Strengths & weaknesses grounded directly in measured scores
    category_map = [
        ('Grammar Accuracy', grammar_score),
        ('Vocabulary Usage', vocab_score),
        ('Fluency', fluency_score),
        ('Delivery Consistency', delivery_score),
        ('Topic Relevance', topic_score),
        ('Content Quality', content_score),
        ('Communication Effectiveness', comm_score),
    ]
    if pron_available and pron_score is not None:
        category_map.append(('Pronunciation', pron_score))

    sorted_cats = sorted(category_map, key=lambda x: x[1], reverse=True)
    strengths = [f"Strong {name.lower()} ({val:.0f}/100)." for name, val in sorted_cats[:3] if val >= 68]
    if not strengths:
        strengths.append('Completed the speaking task and expressed your ideas on the topic.')

    weaknesses = [f"Needs practice in {name.lower()} ({val:.0f}/100)." for name, val in sorted_cats[-3:] if val < 72]
    if delivery_metrics['total_fillers'] >= 3:
        weaknesses.append(f"Detected {delivery_metrics['total_fillers']} filler words ({', '.join(delivery_metrics['filler_words'].keys())}).")
    if repeated_words:
        weaknesses.append(f"Repeated simple terms frequently: {', '.join(repeated_words[:4])}.")
    if not weaknesses:
        weaknesses.append('Maintain steady practice on more complex topics to sustain fluency.')

    improvement_plan = [
        {'day': 'Day 1', 'task': f'Re-record a 2-minute summary of "{topic}" focusing on clear opening, two points, and conclusion.'},
        {'day': 'Day 2', 'task': f'Learn and practice 5 stronger alternatives for words like: {", ".join([s["word"] for s in vocab_suggestions[:4]] or ["good", "important", "help"])}.'},
        {'day': 'Day 3', 'task': 'Practice speaking without filler words ("um", "uh", "like"); pause silently for 1 second instead.'},
        {'day': 'Day 4', 'task': 'Review each grammar correction above and write three original sentences using the corrected structure.'},
        {'day': 'Day 5', 'task': 'Complete another AI Speaking Assessment with an advanced follow-up prompt and compare your trend chart.'},
    ]

    engine_used = 'nlp_measured_v1'

    # Optional Gemini LLM qualitative enrichment (does NOT invent unavailable pronunciation metrics!)
    ai_prompt = (
        f'You are an expert English communication trainer evaluating a {difficulty}-level spoken response.\n'
        f'Topic: "{topic}"\nTask Prompt: "{task_prompt}"\n'
        f'Transcript ({word_count} words, {duration_seconds:.1f}s):\n"""{clean_text[:3000]}"""\n\n'
        'Return ONLY valid JSON with these exact keys:\n'
        '{\n'
        '  "strengths": ["...", "..."],\n'
        '  "weaknesses": ["...", "..."],\n'
        '  "grammar_corrections": [{"original":"...","mistake":"...","corrected":"...","explanation":"..."}],\n'
        '  "vocabulary_suggestions": [{"word":"...","alternatives":["...","..."],"example":"..."}],\n'
        '  "improvement_plan": [{"day":"Day 1","task":"..."},{"day":"Day 2","task":"..."},{"day":"Day 3","task":"..."},{"day":"Day 4","task":"..."},{"day":"Day 5","task":"..."}]\n'
        '}'
    )
    ai_data = _try_gemini_json(ai_prompt)
    if ai_data:
        engine_used = 'gemini_2.5_flash+nlp_measured'
        if isinstance(ai_data.get('strengths'), list) and ai_data['strengths']:
            strengths = [str(s) for s in ai_data['strengths'][:5]]
        if isinstance(ai_data.get('weaknesses'), list) and ai_data['weaknesses']:
            weaknesses = [str(w) for w in ai_data['weaknesses'][:5]]
        if isinstance(ai_data.get('grammar_corrections'), list) and ai_data['grammar_corrections']:
            grammar_corrections = ai_data['grammar_corrections'][:8]
        if isinstance(ai_data.get('vocabulary_suggestions'), list) and ai_data['vocabulary_suggestions']:
            vocabulary_suggestions_ai = ai_data['vocabulary_suggestions'][:6]
            vocab_suggestions = vocabulary_suggestions_ai
        if isinstance(ai_data.get('improvement_plan'), list) and ai_data['improvement_plan']:
            improvement_plan = ai_data['improvement_plan'][:7]

    # Exact weighted overall score (redistributing unavailable pronunciation weight transparently)
    weighted_sum = (
        grammar_score * WEIGHTS['grammar']
        + vocab_score * WEIGHTS['vocabulary']
        + fluency_score * WEIGHTS['fluency']
        + delivery_score * WEIGHTS['delivery']
        + topic_score * WEIGHTS['topic_relevance']
        + content_score * WEIGHTS['content_quality']
        + comm_score * WEIGHTS['communication']
    )
    active_weight = 1.0 - WEIGHTS['pronunciation']
    if pron_available and pron_score is not None:
        weighted_sum += pron_score * WEIGHTS['pronunciation']
        active_weight = 1.0

    overall_score = _clamp(weighted_sum / active_weight, 0.0, 100.0)
    level = _level_from_score(overall_score)

    detailed_feedback = {
        **delivery_metrics,
        'lexical_diversity_ttr': ttr,
        'repeated_words': repeated_words,
        'sentence_count': len(sentences),
        'topics_covered': covered_pts,
        'topics_missing': missing_pts,
        'pronunciation_available': pron_available,
        'pronunciation_note': (
            'Calculated from real speech-recognition word-level acoustic confidence scores.'
            if pron_available else
            'Pronunciation score is marked Unavailable because word-level acoustic confidence data was not supplied by this browser/engine. Overall score is transparently normalized across the remaining 85% weight.'
        ),
        'active_weight_total': round(active_weight * 100),
    }

    return {
        'overall_score': overall_score,
        'assessment_level': level,
        'word_count': word_count,
        'words_per_minute': wpm,
        'grammar_score': grammar_score,
        'vocabulary_score': vocab_score,
        'pronunciation_score': pron_score,
        'pronunciation_available': pron_available,
        'fluency_score': fluency_score,
        'delivery_score': delivery_score,
        'topic_relevance_score': topic_score,
        'content_quality_score': content_score,
        'communication_score': comm_score,
        'scoring_weights': {k: int(v * 100) for k, v in WEIGHTS.items()},
        'strengths': strengths,
        'weaknesses': weaknesses,
        'grammar_corrections': grammar_corrections,
        'vocabulary_suggestions': vocab_suggestions,
        'pronunciation_feedback': pron_feedback,
        'improvement_plan': improvement_plan,
        'detailed_feedback': detailed_feedback,
        'engine_used': engine_used,
    }
