import React, { useEffect, useState, useCallback } from 'react';
import {
  Sparkles,
  Plus,
  History,
  AlertTriangle,
  CheckCircle2,
  ScanText,
  Brain,
  Loader2,
} from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import { UploadInputPanel } from '../components/SmartNotes/UploadInputPanel';
import { ExtractedPreviewPanel } from '../components/SmartNotes/ExtractedPreviewPanel';
import { NotesViewer } from '../components/SmartNotes/NotesViewer';
import { InteractiveAIPanel } from '../components/SmartNotes/InteractiveAIPanel';
import { NotesHistoryPanel } from '../components/SmartNotes/NotesHistoryPanel';
import {
  SmartNote,
  SmartNotesSystemStatus,
  SmartNoteSummary,
  StudyDocument,
  SummaryLength,
} from '../components/SmartNotes/types';
import { smartNotesAPI } from '../services/apiService';
import { useAuth } from '../services/authContext';
import { toAppRole } from '../services/roles';
import { User } from '../types';

interface SmartNotesScreenProps {
  onNavigate: (path: string) => void;
}

export const SmartNotesScreen: React.FC<SmartNotesScreenProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const user: User = {
    id: String(authUser?.id || ''),
    name: authUser ? `${authUser.first_name} ${authUser.last_name}`.trim() || authUser.username : 'Student',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  const [view, setView] = useState<'studio' | 'history'>('studio');
  const [status, setStatus] = useState<SmartNotesSystemStatus | null>(null);

  const [currentDoc, setCurrentDoc] = useState<StudyDocument | null>(null);
  const [summaryLength, setSummaryLength] = useState<SummaryLength>('short');
  const [activeNote, setActiveNote] = useState<SmartNote | null>(null);
  const [focusedTopic, setFocusedTopic] = useState('');

  const [isGenerating, setIsGenerating] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const [historyNotes, setHistoryNotes] = useState<SmartNoteSummary[]>([]);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubject, setSelectedSubject] = useState('');
  const [selectedLength, setSelectedLength] = useState('');

  useEffect(() => {
    smartNotesAPI.getStatus().then(setStatus).catch(() => null);
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await smartNotesAPI.listNotes({
        search: searchQuery || undefined,
        subject: selectedSubject || undefined,
        summary_length: selectedLength || undefined,
      });
      setHistoryNotes(res.notes || []);
      setSubjects(res.subjects || []);
    } catch {
      setHistoryNotes([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [searchQuery, selectedSubject, selectedLength]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadHistory();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadHistory]);

  const handleExtracted = (doc: StudyDocument) => {
    setCurrentDoc(doc);
    setActiveNote(null);
    setGenError(null);
    setView('studio');
  };

  const handleGenerateNotes = async (editedText: string) => {
    if (!currentDoc) return;
    setGenError(null);
    setIsGenerating(true);
    try {
      const note = await smartNotesAPI.generate({
        document_id: currentDoc.id,
        summary_length: summaryLength,
        title: currentDoc.title,
        subject: currentDoc.subject,
        extracted_text: editedText,
      });
      setActiveNote(note);
      loadHistory();
    } catch (err: any) {
      setGenError(err?.message || 'Failed to generate AI smart notes.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRegenerate = async (length: SummaryLength) => {
    if (!activeNote) return;
    setGenError(null);
    setIsRegenerating(true);
    try {
      const updated = await smartNotesAPI.regenerate(activeNote.id, length);
      setActiveNote(updated);
      setSummaryLength(length);
      loadHistory();
    } catch (err: any) {
      setGenError(err?.message || 'Failed to regenerate notes.');
    } finally {
      setIsRegenerating(false);
    }
  };

  const handleOpenSavedNote = async (noteId: number) => {
    setGenError(null);
    try {
      const note = await smartNotesAPI.getNote(noteId);
      const doc = await smartNotesAPI.getDocument(note.document).catch(() => null);
      setActiveNote(note);
      if (doc) setCurrentDoc(doc);
      setSummaryLength(note.summary_length);
      setView('studio');
    } catch (err: any) {
      setGenError(err?.message || 'Could not load saved note.');
    }
  };

  const handleStartNew = () => {
    setCurrentDoc(null);
    setActiveNote(null);
    setFocusedTopic('');
    setGenError(null);
    setView('studio');
  };

  const aiConfigured = status?.ai?.configured ?? false;
  const languages = status?.ai?.supported_languages || [
    'English', 'Hindi', 'Telugu', 'Tamil', 'Spanish', 'French', 'German', 'Arabic',
  ];

  return (
    <DashboardLayout currentUser={user} onNavigate={onNavigate} currentPath="/smart-notes">
      <div className="pb-16 animate-slide-up space-y-6">
        {/* Page Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <p className="text-[10px] font-mono font-black uppercase tracking-[0.2em] text-slate-400">
              AI Study Companion
            </p>
            <h1 className="text-3xl font-black font-display text-slate-900 tracking-tight flex items-center gap-2.5">
              AI Smart Notes Generator
              <span className="px-2.5 py-0.5 rounded-full bg-primary text-charcoal text-[11px] font-mono font-black border border-slate-900">
                REAL OCR + AI
              </span>
            </h1>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl">
              Upload PDFs, scanned notes, DOCX, PPTX, TXT, handwritten images, or paste chapters to extract text and generate exam-ready short notes, important topics, questions, and quick revision sheets.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setView('studio')}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border-2 transition-all ${
                view === 'studio'
                  ? 'bg-charcoal text-primary border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Notes Studio
            </button>
            <button
              type="button"
              onClick={() => { setView('history'); loadHistory(); }}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border-2 transition-all ${
                view === 'history'
                  ? 'bg-charcoal text-primary border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Saved Library ({historyNotes.length})
            </button>
            {(currentDoc || activeNote) && (
              <button
                type="button"
                onClick={handleStartNew}
                className="px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 bg-primary text-charcoal border-2 border-slate-900 hover:bg-primary-dark"
              >
                <Plus className="w-3.5 h-3.5" />
                New Material
              </button>
            )}
          </div>
        </div>

        {/* Live Engine Status Strip */}
        {status && (
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-bold">
            <span
              className={`px-3 py-1.5 rounded-xl border flex items-center gap-1.5 ${
                aiConfigured
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {aiConfigured ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
              <Brain className="w-3.5 h-3.5" />
              {aiConfigured
                ? `AI Active: ${status.ai.provider} (${status.ai.model})`
                : 'AI Summarization: GEMINI_API_KEY not configured'}
            </span>
            <span className="px-3 py-1.5 rounded-xl border bg-slate-50 text-slate-700 border-slate-200 flex items-center gap-1.5">
              <ScanText className="w-3.5 h-3.5 text-slate-500" />
              OCR Ready: {status.ocr.available_engines.length > 0 ? status.ocr.available_engines.join(', ') : 'None'}
            </span>
          </div>
        )}

        {/* Actionable setup hint when GEMINI_API_KEY is not set */}
        {status && !aiConfigured && status.ai.setup_hint && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-800">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <div className="space-y-1">
              <p className="font-bold">Real AI API Key Required for Summarization, Chat & Translation</p>
              <p className="leading-relaxed">
                {status.ai.setup_hint} Document extraction (PDF, DOCX, PPTX, TXT) and offline OCR already work immediately.
              </p>
            </div>
          </div>
        )}

        {/* Studio Error */}
        {genError && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-start gap-2.5 text-xs font-semibold text-rose-700">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{genError}</span>
          </div>
        )}

        {view === 'history' ? (
          <NotesHistoryPanel
            notes={historyNotes}
            subjects={subjects}
            activeNoteId={activeNote?.id}
            searchQuery={searchQuery}
            selectedSubject={selectedSubject}
            selectedLength={selectedLength}
            isLoading={historyLoading}
            onSearchChange={setSearchQuery}
            onSubjectChange={setSelectedSubject}
            onLengthChange={setSelectedLength}
            onOpenNote={handleOpenSavedNote}
            onRefresh={loadHistory}
            onNoteDeleted={(deletedId) => {
              if (activeNote?.id === deletedId) setActiveNote(null);
              loadHistory();
            }}
          />
        ) : (
          <div className="space-y-6">
            {/* Step 1: Upload / Paste */}
            {!currentDoc && (
              <UploadInputPanel
                maxFileSizeMb={status?.limits?.max_file_size_mb || 30}
                handwritingReady={status?.ocr?.handwriting_ready ?? false}
                onExtracted={handleExtracted}
              />
            )}

            {/* Step 2: Extracted Text Preview & Generate */}
            {currentDoc && !activeNote && (
              <ExtractedPreviewPanel
                document={currentDoc}
                summaryLength={summaryLength}
                onSummaryLengthChange={setSummaryLength}
                onDocumentUpdated={setCurrentDoc}
                onGenerateNotes={handleGenerateNotes}
                isGenerating={isGenerating}
                aiConfigured={aiConfigured}
              />
            )}

            {/* Generating Overlay Card */}
            {(isGenerating || isRegenerating) && (
              <div className="bg-charcoal text-white rounded-2xl p-6 flex items-center gap-4 border-2 border-slate-900">
                <Loader2 className="w-7 h-7 animate-spin text-primary shrink-0" />
                <div>
                  <p className="text-sm font-extrabold font-display text-primary">
                    {isRegenerating ? 'Regenerating Smart Notes...' : 'AI is Reading & Structuring Your Study Material...'}
                  </p>
                  <p className="text-xs text-slate-300 mt-0.5">
                    Processing sections, preserving definitions & formulas, building exam questions, and creating your quick revision sheet.
                  </p>
                </div>
              </div>
            )}

            {/* Step 3: Generated Notes Viewer + Interactive AI Tools + Document Chat */}
            {activeNote && (
              <>
                <NotesViewer
                  note={activeNote}
                  onNoteUpdated={(updated) => {
                    setActiveNote(updated);
                    loadHistory();
                  }}
                  onRegenerate={handleRegenerate}
                  isRegenerating={isRegenerating}
                  onSelectTopicForAI={(topic) => {
                    setFocusedTopic(topic);
                    document.getElementById('interactive-ai-section')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                />

                <div id="interactive-ai-section">
                  <InteractiveAIPanel
                    note={activeNote}
                    languages={languages}
                    focusedTopic={focusedTopic}
                    onFocusedTopicChange={setFocusedTopic}
                    onNoteTranslated={(translated) => {
                      setActiveNote(translated);
                      loadHistory();
                    }}
                  />
                </div>
              </>
            )}

            {/* Compact Recent History preview when in Step 1 */}
            {!currentDoc && !activeNote && historyNotes.length > 0 && (
              <NotesHistoryPanel
                notes={historyNotes.slice(0, 6)}
                subjects={subjects}
                activeNoteId={null}
                searchQuery={searchQuery}
                selectedSubject={selectedSubject}
                selectedLength={selectedLength}
                isLoading={historyLoading}
                onSearchChange={setSearchQuery}
                onSubjectChange={setSelectedSubject}
                onLengthChange={setSelectedLength}
                onOpenNote={handleOpenSavedNote}
                onRefresh={loadHistory}
                onNoteDeleted={(deletedId) => {
                  if (activeNote?.id === deletedId) setActiveNote(null);
                  loadHistory();
                }}
              />
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
};
