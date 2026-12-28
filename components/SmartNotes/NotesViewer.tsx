import React, { useState } from 'react';
import {
  FileText,
  Bookmark,
  ListChecks,
  HelpCircle,
  Zap,
  Download,
  Copy,
  Check,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Pencil,
  Loader2,
  Globe,
  Sigma,
  Sparkles,
} from 'lucide-react';
import { smartNotesAPI } from '../../services/apiService';
import { SmartNote, SummaryLength, SUMMARY_LENGTH_OPTIONS } from './types';

interface NotesViewerProps {
  note: SmartNote;
  onNoteUpdated: (note: SmartNote) => void;
  onRegenerate: (length: SummaryLength) => Promise<void>;
  isRegenerating: boolean;
  onSelectTopicForAI?: (topic: string) => void;
}

type TabKey = 'short_notes' | 'important_topics' | 'key_points' | 'questions' | 'quick_revision';

const buildPlainText = (note: SmartNote): string => {
  const lines: string[] = [
    note.title,
    `Subject: ${note.subject || 'General'} | Length: ${note.summary_length_label} (${note.target_percentage}%) | Language: ${note.language}`,
    '',
    note.overview ? `OVERVIEW\n${note.overview}\n` : '',
  ];
  if (note.short_notes?.length) {
    lines.push('=== A. SHORT NOTES ===');
    note.short_notes.forEach((sec) => {
      lines.push(`\n## ${sec.section_title}`);
      if (sec.summary) lines.push(sec.summary);
      (sec.points || []).forEach((p) => lines.push(`- ${p}`));
    });
    lines.push('');
  }
  if (note.important_topics?.length) {
    lines.push('=== B. IMPORTANT TOPICS ===');
    note.important_topics.forEach((t) => {
      lines.push(`\n## ${t.topic}`);
      if (t.definition) lines.push(`Definition: ${t.definition}`);
      if (t.core_concept) lines.push(`Core Concept: ${t.core_concept}`);
      if (t.explanation) lines.push(t.explanation);
      (t.key_facts || []).forEach((f) => lines.push(`- ${f}`));
    });
    lines.push('');
  }
  const kp = note.key_points;
  if (kp && (kp.bullets?.length || kp.keywords?.length || kp.formulas_dates_terms?.length)) {
    lines.push('=== C. KEY POINTS ===');
    (kp.bullets || []).forEach((b) => lines.push(`- ${b}`));
    if (kp.keywords?.length) {
      lines.push('\nKeywords:');
      kp.keywords.forEach((k) => lines.push(`- ${k.term}: ${k.meaning}`));
    }
    if (kp.formulas_dates_terms?.length) {
      lines.push('\nFormulas, Dates & Technical Terms:');
      kp.formulas_dates_terms.forEach((f) => lines.push(`- ${f}`));
    }
    lines.push('');
  }
  const iq = note.important_questions;
  if (iq && (iq.short_answer?.length || iq.long_answer?.length)) {
    lines.push('=== D. IMPORTANT EXAM QUESTIONS ===');
    if (iq.short_answer?.length) {
      lines.push('\nShort-Answer Questions:');
      iq.short_answer.forEach((qa, i) => lines.push(`Q${i + 1}. ${qa.question}\nA: ${qa.answer}\n`));
    }
    if (iq.long_answer?.length) {
      lines.push('\nLong-Answer Questions:');
      iq.long_answer.forEach((qa, i) => lines.push(`Q${i + 1}. ${qa.question}\nA: ${qa.answer}\n`));
    }
  }
  const qr = note.quick_revision;
  if (qr && (qr.rapid_points?.length || qr.checklist?.length)) {
    lines.push('=== E. QUICK REVISION ===');
    (qr.rapid_points || []).forEach((r) => lines.push(`- ${r}`));
    if (qr.checklist?.length) {
      lines.push('\nQuick-Revision Checklist:');
      qr.checklist.forEach((c) => lines.push(`[ ] ${c}`));
    }
  }
  return lines.join('\n').trim();
};

export const NotesViewer: React.FC<NotesViewerProps> = ({
  note,
  onNoteUpdated,
  onRegenerate,
  isRegenerating,
  onSelectTopicForAI,
}) => {
  const [activeTab, setActiveTab] = useState<TabKey>('short_notes');
  const [copied, setCopied] = useState(false);
  const [downloadingFmt, setDownloadingFmt] = useState<'pdf' | 'docx' | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [openAnswers, setOpenAnswers] = useState<Record<string, boolean>>({});
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});
  const [isRenaming, setIsRenaming] = useState(false);
  const [editTitle, setEditTitle] = useState(note.title);
  const [editSubject, setEditSubject] = useState(note.subject || '');
  const [savingMeta, setSavingMeta] = useState(false);

  const toggleAnswer = (key: string) =>
    setOpenAnswers((prev) => ({ ...prev, [key]: !prev[key] }));

  const revealAllAnswers = (reveal: boolean) => {
    const next: Record<string, boolean> = {};
    (note.important_questions?.short_answer || []).forEach((_, i) => { next[`s-${i}`] = reveal; });
    (note.important_questions?.long_answer || []).forEach((_, i) => { next[`l-${i}`] = reveal; });
    setOpenAnswers(next);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(buildPlainText(note));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = buildPlainText(note);
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownload = async (fmt: 'pdf' | 'docx') => {
    setDownloadError(null);
    setDownloadingFmt(fmt);
    try {
      await smartNotesAPI.downloadExport(note.id, fmt, note.title);
    } catch (err: any) {
      setDownloadError(err?.message || `Failed to download ${fmt.toUpperCase()}`);
    } finally {
      setDownloadingFmt(null);
    }
  };

  const handleSaveMeta = async () => {
    if (!editTitle.trim()) return;
    setSavingMeta(true);
    try {
      const updated = await smartNotesAPI.updateNote(note.id, {
        title: editTitle.trim(),
        subject: editSubject.trim(),
        is_saved: true,
      });
      onNoteUpdated({ ...note, ...updated });
      setIsRenaming(false);
    } finally {
      setSavingMeta(false);
    }
  };

  const tabs: { key: TabKey; label: string; icon: React.ReactNode; count?: number }[] = [
    { key: 'short_notes', label: 'Short Notes', icon: <FileText className="w-3.5 h-3.5" />, count: note.short_notes?.length || 0 },
    { key: 'important_topics', label: 'Important Topics', icon: <Bookmark className="w-3.5 h-3.5" />, count: note.important_topics?.length || 0 },
    { key: 'key_points', label: 'Key Points', icon: <Sigma className="w-3.5 h-3.5" />, count: note.key_points?.bullets?.length || 0 },
    {
      key: 'questions',
      label: 'Exam Questions',
      icon: <HelpCircle className="w-3.5 h-3.5" />,
      count: (note.important_questions?.short_answer?.length || 0) + (note.important_questions?.long_answer?.length || 0),
    },
    { key: 'quick_revision', label: 'Quick Revision', icon: <Zap className="w-3.5 h-3.5" />, count: note.quick_revision?.rapid_points?.length || 0 },
  ];

  const compressionPct = note.word_count_original > 0
    ? Math.round((note.word_count_summary / note.word_count_original) * 100)
    : note.target_percentage;

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      {/* Header & Toolbar */}
      <div className="p-6 border-b border-slate-100 bg-slate-50/70 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            {isRenaming ? (
              <div className="flex flex-col sm:flex-row gap-2 max-w-2xl">
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold"
                  placeholder="Note Title"
                />
                <input
                  value={editSubject}
                  onChange={(e) => setEditSubject(e.target.value)}
                  className="sm:w-48 px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
                  placeholder="Subject"
                />
                <button
                  type="button"
                  onClick={handleSaveMeta}
                  disabled={savingMeta}
                  className="px-4 py-2 rounded-xl bg-charcoal text-primary text-xs font-bold"
                >
                  {savingMeta ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={() => { setIsRenaming(false); setEditTitle(note.title); setEditSubject(note.subject || ''); }}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div>
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <span className="px-2 py-0.5 rounded-full bg-charcoal text-primary text-[10px] font-mono font-black uppercase">
                    {note.subject || 'General'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-lime-100 text-lime-800 border border-lime-300 text-[10px] font-mono font-bold">
                    {note.summary_length_label || `${note.target_percentage}%`}
                  </span>
                  {note.language && note.language !== 'English' && (
                    <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold flex items-center gap-1">
                      <Globe className="w-3 h-3" /> {note.language}
                    </span>
                  )}
                  <span className="text-[11px] text-slate-500 font-medium">
                    {note.word_count_original.toLocaleString()}w → {note.word_count_summary.toLocaleString()}w ({compressionPct}%)
                    {note.chunks_processed > 1 ? ` • ${note.chunks_processed} sections merged` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <h2 className="text-xl sm:text-2xl font-black font-display text-slate-900 truncate">
                    {note.title}
                  </h2>
                  <button
                    type="button"
                    onClick={() => { setEditTitle(note.title); setEditSubject(note.subject || ''); setIsRenaming(true); }}
                    className="p-1.5 text-slate-400 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors shrink-0"
                    title="Rename or edit subject"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Export / Copy Actions */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-100 flex items-center gap-1.5 transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied!' : 'Copy Notes'}
            </button>
            <button
              type="button"
              onClick={() => handleDownload('pdf')}
              disabled={downloadingFmt !== null}
              className="px-3.5 py-2 rounded-xl bg-charcoal text-primary text-xs font-bold hover:bg-slate-800 flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              {downloadingFmt === 'pdf' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              PDF
            </button>
            <button
              type="button"
              onClick={() => handleDownload('docx')}
              disabled={downloadingFmt !== null}
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-900 text-slate-900 text-xs font-bold hover:bg-slate-100 flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              {downloadingFmt === 'docx' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              DOCX
            </button>
          </div>
        </div>

        {downloadError && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2">
            {downloadError}
          </div>
        )}

        {/* Regenerate with another summary length */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70">
          <span className="text-[10px] font-mono font-black uppercase tracking-wider text-slate-400 flex items-center gap-1 mr-1">
            <RefreshCw className={`w-3 h-3 ${isRegenerating ? 'animate-spin' : ''}`} />
            Regenerate Length:
          </span>
          {SUMMARY_LENGTH_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              disabled={isRegenerating}
              onClick={() => onRegenerate(opt.value)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all disabled:opacity-50 ${
                note.summary_length === opt.value
                  ? 'bg-primary text-charcoal border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
              }`}
            >
              {opt.label} ({opt.pct})
            </button>
          ))}
        </div>

        {/* Executive Overview Box */}
        {note.overview && (
          <div className="bg-primary/15 border border-lime-400/70 rounded-xl p-4">
            <p className="text-[10px] font-mono font-black uppercase tracking-wider text-lime-900 mb-1">
              Executive Overview
            </p>
            <p className="text-sm leading-relaxed text-slate-800">{note.overview}</p>
          </div>
        )}
      </div>

      {/* Section Tabs */}
      <div className="px-6 pt-3 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto custom-scrollbar bg-white">
        {tabs.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`px-3.5 py-2.5 text-xs font-bold flex items-center gap-1.5 border-b-2 whitespace-nowrap transition-all ${
                active
                  ? 'border-charcoal text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              {tab.icon}
              {tab.label}
              {typeof tab.count === 'number' && tab.count > 0 && (
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${active ? 'bg-charcoal text-primary' : 'bg-slate-100 text-slate-500'}`}>
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active Tab Content */}
      <div className="p-6 space-y-5">
        {activeTab === 'short_notes' && (
          <div className="space-y-4">
            {(note.short_notes || []).length === 0 && (
              <p className="text-sm text-slate-500">No short note sections generated.</p>
            )}
            {(note.short_notes || []).map((sec, idx) => (
              <div key={idx} className="p-5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-base font-extrabold font-display text-slate-900">
                    {idx + 1}. {sec.section_title}
                  </h3>
                  {onSelectTopicForAI && (
                    <button
                      type="button"
                      onClick={() => onSelectTopicForAI(sec.section_title)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-600 hover:bg-charcoal hover:text-primary transition-colors flex items-center gap-1 shrink-0"
                    >
                      <Sparkles className="w-3 h-3" /> Ask AI
                    </button>
                  )}
                </div>
                {sec.summary && <p className="text-sm text-slate-600 leading-relaxed">{sec.summary}</p>}
                {sec.points && sec.points.length > 0 && (
                  <ul className="space-y-1.5 pt-1">
                    {sec.points.map((pt, pi) => (
                      <li key={pi} className="text-sm text-slate-800 flex items-start gap-2.5 leading-relaxed">
                        <span className="w-1.5 h-1.5 rounded-full bg-charcoal mt-2 shrink-0" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}

        {activeTab === 'important_topics' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {(note.important_topics || []).map((topic, idx) => (
              <div key={idx} className="p-5 rounded-2xl border border-slate-200 bg-white hover:border-slate-400 transition-all space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-base font-extrabold font-display text-slate-900">{topic.topic}</h3>
                  {onSelectTopicForAI && (
                    <button
                      type="button"
                      onClick={() => onSelectTopicForAI(topic.topic)}
                      className="px-2 py-1 rounded-lg bg-slate-100 text-[10px] font-bold text-slate-700 hover:bg-charcoal hover:text-primary shrink-0"
                    >
                      Explore
                    </button>
                  )}
                </div>
                {topic.definition && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs leading-relaxed text-slate-700">
                    <span className="font-black uppercase text-[10px] tracking-wider text-slate-500 block mb-0.5">Definition</span>
                    {topic.definition}
                  </div>
                )}
                {topic.core_concept && (
                  <p className="text-xs font-semibold text-lime-900 bg-primary/20 px-3 py-2 rounded-lg">
                    Core Concept: {topic.core_concept}
                  </p>
                )}
                {topic.explanation && <p className="text-sm text-slate-700 leading-relaxed">{topic.explanation}</p>}
                {topic.key_facts && topic.key_facts.length > 0 && (
                  <ul className="space-y-1 pt-1">
                    {topic.key_facts.map((fact, fi) => (
                      <li key={fi} className="text-xs text-slate-600 flex items-start gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                        <span>{fact}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}

        {activeTab === 'key_points' && (
          <div className="space-y-6">
            {note.key_points?.bullets?.length > 0 && (
              <div>
                <h3 className="text-sm font-extrabold font-display text-slate-900 mb-3">High-Value Bullet Summary</h3>
                <ul className="space-y-2">
                  {note.key_points.bullets.map((b, i) => (
                    <li key={i} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-800 flex items-start gap-2.5">
                      <span className="px-1.5 py-0.5 rounded bg-charcoal text-primary text-[10px] font-mono font-black shrink-0 mt-0.5">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {note.key_points?.keywords?.length > 0 && (
              <div>
                <h3 className="text-sm font-extrabold font-display text-slate-900 mb-3">Important Keywords & Meanings</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {note.key_points.keywords.map((kw, i) => (
                    <div key={i} className="p-3.5 rounded-xl border border-slate-200 bg-white">
                      <p className="text-xs font-black text-slate-900 font-mono">{kw.term}</p>
                      {kw.meaning && <p className="text-xs text-slate-600 mt-1 leading-relaxed">{kw.meaning}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {note.key_points?.formulas_dates_terms?.length > 0 && (
              <div>
                <h3 className="text-sm font-extrabold font-display text-slate-900 mb-3">Formulas, Dates & Technical Terms</h3>
                <div className="flex flex-wrap gap-2">
                  {note.key_points.formulas_dates_terms.map((item, i) => (
                    <span
                      key={i}
                      className="px-3 py-1.5 rounded-xl bg-charcoal text-primary text-xs font-mono font-semibold"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'questions' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-500">All exam answers are generated strictly from the uploaded study material.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => revealAllAnswers(true)} className="text-[11px] font-bold text-slate-700 underline">
                  Show All
                </button>
                <button type="button" onClick={() => revealAllAnswers(false)} className="text-[11px] font-bold text-slate-500 underline">
                  Hide All
                </button>
              </div>
            </div>

            {note.important_questions?.short_answer?.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-sm font-extrabold font-display text-slate-900">Short-Answer Questions</h3>
                {note.important_questions.short_answer.map((qa, i) => {
                  const key = `s-${i}`;
                  const open = !!openAnswers[key];
                  return (
                    <div key={key} className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                      <button
                        type="button"
                        onClick={() => toggleAnswer(key)}
                        className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50"
                      >
                        <span className="text-sm font-bold text-slate-900">Q{i + 1}. {qa.question}</span>
                        {open ? <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />}
                      </button>
                      {open && (
                        <div className="px-4 py-3 bg-slate-50 border-t border-slate-100 text-sm text-slate-700 leading-relaxed">
                          <span className="font-bold text-emerald-700 mr-1">Answer:</span> {qa.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {note.important_questions?.long_answer?.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-sm font-extrabold font-display text-slate-900">Long-Answer Questions</h3>
                {note.important_questions.long_answer.map((qa, i) => {
                  const key = `l-${i}`;
                  const open = !!openAnswers[key];
                  return (
                    <div key={key} className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                      <button
                        type="button"
                        onClick={() => toggleAnswer(key)}
                        className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50"
                      >
                        <span className="text-sm font-bold text-slate-900">Q{i + 1}. {qa.question}</span>
                        {open ? <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />}
                      </button>
                      {open && (
                        <div className="px-4 py-3 bg-slate-50 border-t border-slate-100 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                          <span className="font-bold text-emerald-700 mr-1">Answer:</span> {qa.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'quick_revision' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-5 rounded-2xl bg-charcoal text-white space-y-3">
              <h3 className="text-sm font-extrabold font-display text-primary flex items-center gap-2">
                <Zap className="w-4 h-4" /> Rapid Revision Points
              </h3>
              <ul className="space-y-2">
                {(note.quick_revision?.rapid_points || []).map((pt, i) => (
                  <li key={i} className="text-xs leading-relaxed text-slate-200 flex items-start gap-2">
                    <span className="text-primary font-mono font-bold">•</span>
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-4">
              <div className="p-5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
                <h3 className="text-sm font-extrabold font-display text-slate-900 flex items-center gap-2">
                  <ListChecks className="w-4 h-4 text-emerald-600" /> Final Quick-Revision Checklist
                </h3>
                <div className="space-y-2">
                  {(note.quick_revision?.checklist || []).map((item, i) => {
                    const done = !!checkedItems[i];
                    return (
                      <label
                        key={i}
                        className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-all text-xs ${
                          done ? 'bg-emerald-50 border-emerald-200 text-emerald-800 line-through' : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={done}
                          onChange={() => setCheckedItems((p) => ({ ...p, [i]: !p[i] }))}
                          className="mt-0.5 rounded accent-slate-900"
                        />
                        <span>{item}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {note.quick_revision?.memory_tips?.length > 0 && (
                <div className="p-4 rounded-2xl bg-primary/15 border border-lime-300 space-y-2">
                  <h4 className="text-xs font-black uppercase tracking-wider text-lime-900">Memory Tips</h4>
                  <ul className="space-y-1.5">
                    {note.quick_revision.memory_tips.map((tip, i) => (
                      <li key={i} className="text-xs text-slate-800">• {tip}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
