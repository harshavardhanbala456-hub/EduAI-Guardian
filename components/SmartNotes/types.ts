export type SummaryLength = 'very_short' | 'short' | 'medium' | 'detailed';

export interface SmartNotesSystemStatus {
  ai: {
    configured: boolean;
    provider: string | null;
    model: string;
    supported_languages: string[];
    setup_hint: string | null;
  };
  ocr: {
    gemini_vision: boolean;
    tesseract: boolean;
    windows_ocr: boolean;
    available_engines: string[];
    handwriting_ready: boolean;
    any_available: boolean;
  };
  limits: {
    max_file_size_mb: number;
    allowed_extensions: string[];
  };
}

export interface PageExtractionMeta {
  page_number: number;
  char_count: number;
  word_count: number;
  method: string;
  warning?: string;
}

export interface StudyDocument {
  id: number;
  title: string;
  subject: string;
  source_type: 'pdf' | 'docx' | 'txt' | 'ppt' | 'pptx' | 'image' | 'text';
  original_filename: string;
  file_url?: string | null;
  file_size_bytes: number;
  page_count: number;
  word_count: number;
  char_count: number;
  extracted_text: string;
  extraction_metadata: {
    pages?: PageExtractionMeta[];
    ocr_pages?: number;
    unreadable_pages?: number[];
    engines_used?: string[];
    headings_detected?: number;
    tables_extracted?: number;
    slides_count?: number;
  };
  extraction_status: 'completed' | 'partial' | 'failed';
  extraction_warnings: string[];
  created_at: string;
  updated_at: string;
}

export interface ShortNoteSection {
  section_title: string;
  summary: string;
  points: string[];
}

export interface ImportantTopic {
  topic: string;
  definition: string;
  core_concept: string;
  explanation: string;
  key_facts: string[];
}

export interface QAPair {
  question: string;
  answer: string;
}

export interface SmartNote {
  id: number;
  document: number;
  title: string;
  subject: string;
  summary_length: SummaryLength;
  summary_length_label: string;
  target_percentage: number;
  language: string;
  overview: string;
  short_notes: ShortNoteSection[];
  important_topics: ImportantTopic[];
  key_points: {
    bullets: string[];
    keywords: { term: string; meaning: string }[];
    formulas_dates_terms: string[];
  };
  important_questions: {
    short_answer: QAPair[];
    long_answer: QAPair[];
  };
  quick_revision: {
    rapid_points: string[];
    checklist: string[];
    memory_tips: string[];
  };
  engine_used: string;
  chunks_processed: number;
  word_count_original: number;
  word_count_summary: number;
  is_saved: boolean;
  document_source_type?: string;
  document_filename?: string;
  document_page_count?: number;
  document_word_count?: number;
  document_extracted_text_preview?: string;
  document_warnings?: string[];
  created_at: string;
  updated_at: string;
}

export interface SmartNoteSummary {
  id: number;
  document: number;
  title: string;
  subject: string;
  summary_length: SummaryLength;
  summary_length_label: string;
  target_percentage: number;
  language: string;
  overview: string;
  engine_used: string;
  chunks_processed: number;
  word_count_original: number;
  word_count_summary: number;
  is_saved: boolean;
  document_source_type: string;
  document_filename: string;
  document_page_count: number;
  created_at: string;
  updated_at: string;
}

export interface ChatMsg {
  id: number;
  document: number;
  role: 'user' | 'assistant';
  content: string;
  found_in_document: boolean;
  created_at: string;
}

export const SUMMARY_LENGTH_OPTIONS: {
  value: SummaryLength;
  label: string;
  pct: string;
  description: string;
}[] = [
  { value: 'very_short', label: 'Very Short', pct: '~10%', description: 'Core ideas & exam-critical facts only' },
  { value: 'short', label: 'Short', pct: '~25%', description: 'Concise high-signal study bullets' },
  { value: 'medium', label: 'Medium', pct: '~40%', description: 'Balanced explanations & key facts' },
  { value: 'detailed', label: 'Detailed', pct: '~60%', description: 'Deep topic-wise coverage & nuances' },
];
