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
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-qg-line pb-5">
          <div>
            <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight leading-tight">
              AI Smart Notes
            </h1>
            <p className="text-sm text-qg-muted mt-1 max-w-2xl">
              Upload documents, scanned notes, or paste text to extract content and generate study notes, questions, and quick revision sheets.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setView('studio')}
              className={`px-3.5 py-2 rounded-[10px] text-[13px] font-medium flex items-center gap-1.5 border transition-colors cursor-pointer ${
                view === 'studio'
                  ? 'bg-qg-ink text-qg-surface border-qg-ink'
                  : 'bg-qg-surface text-qg-secondary border-qg-line hover:bg-qg-mutedSurface hover:text-qg-ink'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              Studio
            </button>
            <button
              type="button"
              onClick={() => { setView('history'); loadHistory(); }}
              className={`px-3.5 py-2 rounded-[10px] text-[13px] font-medium flex items-center gap-1.5 border transition-colors cursor-pointer ${
                view === 'history'
                  ? 'bg-qg-ink text-qg-surface border-qg-ink'
                  : 'bg-qg-surface text-qg-secondary border-qg-line hover:bg-qg-mutedSurface hover:text-qg-ink'
              }`}
            >
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              Library ({historyNotes.length})
            </button>
            {(currentDoc || activeNote) && (
              <button
                type="button"
                onClick={handleStartNew}
                className="px-3.5 py-2 rounded-[10px] text-[13px] font-medium flex items-center gap-1.5 bg-qg-lavender text-white border border-transparent hover:bg-qg-lavender/90 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                New material
              </button>
            )}
          </div>
        </div>

        {/* Live Engine Status Strip */}
        {status && (
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
            <span
              className={`px-3 py-1 rounded-full border flex items-center gap-1.5 ${
                aiConfigured
                  ? 'bg-qg-mint-tint text-qg-mint-ink border-qg-mint-soft'
                  : 'bg-qg-amber-tint text-qg-amber-ink border-qg-amber-soft'
              }`}
            >
              {aiConfigured ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
              <Brain className="w-3.5 h-3.5" />
              {aiConfigured
                ? `${status.ai.provider} · ${status.ai.model}`
                : 'AI key not configured'}
            </span>
            <span className="px-3 py-1 rounded-full border bg-qg-surface text-qg-secondary border-qg-line flex items-center gap-1.5">
              <ScanText className="w-3.5 h-3.5 text-qg-faint" />
              OCR: {status.ocr.available_engines.length > 0 ? status.ocr.available_engines.join(', ') : 'None'}
            </span>
          </div>
        )}

        {/* Actionable setup hint when GEMINI_API_KEY is not set */}
        {status && !aiConfigured && status.ai.setup_hint && (
          <div className="bg-qg-amber-tint border border-qg-amber-soft rounded-tile p-4 flex items-start gap-3 text-[13px] text-qg-amber-ink">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">AI API key required for summarization, chat, and translation</p>
              <p className="leading-relaxed opacity-90">
                {status.ai.setup_hint} Document extraction and offline OCR are ready.
              </p>
            </div>
          </div>
        )}

        {/* Studio Error */}
        {genError && (
          <div role="alert" className="bg-qg-peach-tint border border-qg-peach-soft rounded-tile p-4 flex items-start gap-2.5 text-[13px] font-medium text-qg-peach-ink">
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
              <div className="bg-qg-surface rounded-card p-5 flex items-center gap-4 border border-qg-lavender-soft">
                <span className="w-10 h-10 rounded-xl bg-qg-lavender-tint text-qg-lavender-ink flex items-center justify-center shrink-0">
                  <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-qg-ink">
                    {isRegenerating ? 'Regenerating smart notes…' : 'Generating smart notes…'}
                  </p>
                  <p className="text-xs text-qg-muted mt-0.5">
                    Extracting topics, key points, exam questions, and quick revision checklist.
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
