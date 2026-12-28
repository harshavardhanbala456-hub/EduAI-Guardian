import React, { useState, useEffect } from 'react';
import {
  FileCheck2,
  AlertTriangle,
  Sparkles,
  Loader2,
  Save,
  Eye,
  Pencil,
  Layers,
  ScanText,
  BookOpen,
  Check,
} from 'lucide-react';
import { smartNotesAPI } from '../../services/apiService';
import { StudyDocument, SummaryLength, SUMMARY_LENGTH_OPTIONS } from './types';

interface ExtractedPreviewPanelProps {
  document: StudyDocument;
  summaryLength: SummaryLength;
  onSummaryLengthChange: (val: SummaryLength) => void;
  onDocumentUpdated: (doc: StudyDocument) => void;
  onGenerateNotes: (editedText: string) => void;
  isGenerating: boolean;
  aiConfigured: boolean;
}

const methodLabel = (method: string) => {
  if (method === 'text' || method === 'pdf_text') return 'Text';
  if (method === 'ocr:gemini_vision') return 'Gemini OCR';
  if (method === 'ocr:tesseract') return 'Tesseract OCR';
  if (method === 'ocr:windows_native') return 'Windows OCR';
  if (method === 'docx') return 'DOCX';
  if (method === 'pptx') return 'PPTX';
  if (method === 'direct_input') return 'Direct Input';
  if (method === 'unreadable' || method === 'error') return 'Unreadable';
  return method;
};

export const ExtractedPreviewPanel: React.FC<ExtractedPreviewPanelProps> = ({
  document,
  summaryLength,
  onSummaryLengthChange,
  onDocumentUpdated,
  onGenerateNotes,
  isGenerating,
  aiConfigured,
}) => {
  const [editedText, setEditedText] = useState(document.extracted_text || '');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setEditedText(document.extracted_text || '');
    setIsEditing(false);
  }, [document.id, document.extracted_text]);

  const wordCount = editedText.trim() ? editedText.trim().split(/\s+/).length : 0;
  const meta = document.extraction_metadata || {};
  const pages = meta.pages || [];
  const engines = meta.engines_used || [];
  const hasChanges = editedText.trim() !== (document.extracted_text || '').trim();

  const handleSaveReview = async () => {
    setSaveError(null);
    setIsSaving(true);
    try {
      const updated = await smartNotesAPI.updateDocument(document.id, { extracted_text: editedText });
      onDocumentUpdated(updated);
      setSavedToast(true);
      setIsEditing(false);
      setTimeout(() => setSavedToast(false), 2500);
    } catch (err: any) {
      setSaveError(err?.message || 'Could not save edits.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-mono font-black uppercase tracking-[0.2em] text-slate-400">Step 2 of 3</p>
          <h2 className="text-lg font-extrabold font-display text-slate-900 flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-emerald-600" />
            Extracted Content Preview — {document.title}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-slate-400" />
            {document.page_count} {document.source_type === 'pptx' ? 'slides' : 'pages'}
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-slate-400" />
            {wordCount.toLocaleString()} words
          </span>
          {engines.length > 0 && (
            <span className="px-2.5 py-1 rounded-lg bg-charcoal text-primary text-[11px] font-mono font-bold flex items-center gap-1.5">
              <ScanText className="w-3.5 h-3.5" />
              {engines.map(methodLabel).join(', ')}
            </span>
          )}
        </div>
      </div>

      <div className="p-6 space-y-5">
        {/* Warnings Banner */}
        {document.extraction_warnings && document.extraction_warnings.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-1.5">
            <p className="text-xs font-bold text-amber-800 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Extraction Notes & Warnings
            </p>
            <ul className="list-disc pl-5 text-xs text-amber-700 space-y-1">
              {document.extraction_warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Per-page extraction badges for multi-page PDF / PPTX */}
        {pages.length > 1 && (
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Page-by-Page Extraction Coverage ({pages.length} {document.source_type === 'pptx' ? 'slides' : 'pages'})
            </p>
            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto custom-scrollbar pr-1">
              {pages.map((p) => {
                const isBad = p.method === 'unreadable' || p.method === 'error' || p.word_count === 0;
                const isOcr = p.method.startsWith('ocr:');
                return (
                  <span
                    key={p.page_number}
                    title={p.warning || `${p.word_count} words via ${methodLabel(p.method)}`}
                    className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold border ${
                      isBad
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : isOcr
                        ? 'bg-lime-50 text-lime-800 border-lime-300'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    P{p.page_number} • {isBad ? 'Empty' : `${p.word_count}w`}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Preview / Edit Toggle */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">
              {isEditing ? 'Editing Extracted Text (fix any OCR typos before generating)' : 'Review Extracted Text'}
            </span>
            <div className="flex items-center gap-2">
              {savedToast && (
                <span className="text-[11px] font-bold text-emerald-600 flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" /> Saved
                </span>
              )}
              {hasChanges && (
                <button
                  type="button"
                  onClick={handleSaveReview}
                  disabled={isSaving}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold flex items-center gap-1 hover:bg-emerald-700"
                >
                  {isSaving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                  Save Changes
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsEditing((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1 hover:bg-slate-100"
              >
                {isEditing ? <Eye className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                {isEditing ? 'Preview' : 'Edit Text'}
              </button>
            </div>
          </div>

          {saveError && (
            <div className="px-4 py-2 bg-rose-50 text-rose-700 text-xs font-semibold border-b border-rose-200">
              {saveError}
            </div>
          )}

          {isEditing ? (
            <textarea
              value={editedText}
              onChange={(e) => setEditedText(e.target.value)}
              rows={12}
              className="w-full p-4 font-mono text-xs leading-relaxed text-slate-800 bg-white focus:outline-none resize-y custom-scrollbar"
            />
          ) : (
            <div className="p-4 max-h-72 overflow-y-auto custom-scrollbar bg-white">
              {editedText.trim() ? (
                <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-700">
                  {editedText}
                </pre>
              ) : (
                <p className="text-sm text-rose-600 font-medium py-8 text-center">
                  No readable text was extracted. Click "Edit Text" to paste corrections or upload a clearer file.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Summary Length Selector */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Choose Summary Length (Approximate Target)
            </label>
            <span className="text-[11px] text-slate-400">
              Essential concepts are never dropped just to hit a percentage
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {SUMMARY_LENGTH_OPTIONS.map((opt) => {
              const active = summaryLength === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onSummaryLengthChange(opt.value)}
                  className={`p-3.5 rounded-xl border-2 text-left transition-all ${
                    active
                      ? 'bg-charcoal text-white border-slate-900 shadow-sm'
                      : 'bg-slate-50 text-slate-800 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm font-extrabold font-display">{opt.label}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-black ${
                        active ? 'bg-primary text-charcoal' : 'bg-white text-slate-700 border border-slate-200'
                      }`}
                    >
                      {opt.pct}
                    </span>
                  </div>
                  <p className={`text-[11px] leading-snug ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                    {opt.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Generate Button */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="text-xs text-slate-500">
            {wordCount > 2800 ? (
              <span className="font-semibold text-indigo-700">
                Long document detected ({wordCount.toLocaleString()} words) — will automatically process in sections & merge coherently.
              </span>
            ) : (
              <span>Generates Short Notes, Important Topics, Key Points, Exam Questions & Quick Revision.</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onGenerateNotes(editedText)}
            disabled={isGenerating || !editedText.trim()}
            className="px-7 py-3.5 rounded-xl bg-primary text-charcoal border-2 border-slate-900 font-black text-sm flex items-center justify-center gap-2 hover:bg-primary-dark disabled:opacity-40 disabled:cursor-not-allowed transition-all shrink-0"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating Smart Notes...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Generate Short Notes
              </>
            )}
          </button>
        </div>

        {!aiConfigured && (
          <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
            AI summarization requires <code>GEMINI_API_KEY</code> in <code>Exam Proactor/.env</code>. No mock/dummy notes will be generated.
          </p>
        )}
      </div>
    </div>
  );
};
