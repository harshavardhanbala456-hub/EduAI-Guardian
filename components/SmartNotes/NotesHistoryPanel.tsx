import React, { useState } from 'react';
import {
  Search,
  Trash2,
  Pencil,
  Download,
  FileText,
  Clock,
  Check,
  X,
  Loader2,
  FolderOpen,
} from 'lucide-react';
import { smartNotesAPI } from '../../services/apiService';
import { SmartNoteSummary, SUMMARY_LENGTH_OPTIONS } from './types';

interface NotesHistoryPanelProps {
  notes: SmartNoteSummary[];
  subjects: string[];
  activeNoteId?: number | null;
  searchQuery: string;
  selectedSubject: string;
  selectedLength: string;
  isLoading: boolean;
  onSearchChange: (val: string) => void;
  onSubjectChange: (val: string) => void;
  onLengthChange: (val: string) => void;
  onOpenNote: (noteId: number) => void;
  onRefresh: () => void;
  onNoteDeleted: (noteId: number) => void;
}

export const NotesHistoryPanel: React.FC<NotesHistoryPanelProps> = ({
  notes,
  subjects,
  activeNoteId,
  searchQuery,
  selectedSubject,
  selectedLength,
  isLoading,
  onSearchChange,
  onSubjectChange,
  onLengthChange,
  onOpenNote,
  onRefresh,
  onNoteDeleted,
}) => {
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const handleRenameSave = async (noteId: number) => {
    if (!editTitle.trim()) return;
    await smartNotesAPI.updateNote(noteId, { title: editTitle.trim() });
    setEditingId(null);
    onRefresh();
  };

  const handleDelete = async (noteId: number) => {
    setDeletingId(noteId);
    try {
      await smartNotesAPI.deleteNote(noteId);
      onNoteDeleted(noteId);
    } finally {
      setDeletingId(null);
    }
  };

  const handleQuickDownload = async (note: SmartNoteSummary, fmt: 'pdf' | 'docx') => {
    const key = `${note.id}-${fmt}`;
    setDownloadingId(key);
    try {
      await smartNotesAPI.downloadExport(note.id, fmt, note.title);
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      <div className="p-5 border-b border-slate-100 bg-slate-50/70 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-mono font-black uppercase tracking-[0.2em] text-slate-400">Personal Library</p>
            <h2 className="text-lg font-extrabold font-display text-slate-900">Saved Smart Notes History</h2>
          </div>
          <span className="text-xs font-mono font-bold text-slate-500">
            {notes.length} saved note{notes.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <div className="relative md:col-span-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search by title or subject..."
              className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:border-slate-900"
            />
          </div>
          <select
            value={selectedSubject}
            onChange={(e) => onSubjectChange(e.target.value)}
            className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:border-slate-900"
          >
            <option value="">All Subjects</option>
            {subjects.map((sub) => (
              <option key={sub} value={sub}>{sub}</option>
            ))}
          </select>
          <select
            value={selectedLength}
            onChange={(e) => onLengthChange(e.target.value)}
            className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:border-slate-900"
          >
            <option value="">All Summary Lengths</option>
            {SUMMARY_LENGTH_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label} ({opt.pct})</option>
            ))}
          </select>
        </div>
      </div>

      <div className="p-5">
        {isLoading ? (
          <div className="py-10 flex items-center justify-center text-slate-500 text-xs font-bold gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading saved notes...
          </div>
        ) : notes.length === 0 ? (
          <div className="py-12 text-center space-y-2 text-slate-400">
            <FolderOpen className="w-8 h-8 mx-auto opacity-60" />
            <p className="text-sm font-bold text-slate-600">No saved smart notes found</p>
            <p className="text-xs">Upload study material or adjust your search filter.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {notes.map((n) => {
              const isActive = activeNoteId === n.id;
              return (
                <div
                  key={n.id}
                  className={`p-4 rounded-2xl border-2 transition-all flex flex-col gap-3 ${
                    isActive
                      ? 'border-charcoal bg-primary/10'
                      : 'border-slate-200 bg-white hover:border-slate-400'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-charcoal text-primary text-[10px] font-mono font-black uppercase truncate max-w-[140px]">
                      {n.subject || 'General'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-mono font-bold shrink-0">
                      {n.summary_length_label || `${n.target_percentage}%`}
                    </span>
                  </div>

                  {editingId === n.id ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleRenameSave(n.id)}
                        autoFocus
                        className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-white"
                      />
                      <button type="button" onClick={() => handleRenameSave(n.id)} className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg">
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => setEditingId(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenNote(n.id)}
                      className="text-left group"
                    >
                      <h3 className="text-sm font-extrabold font-display text-slate-900 group-hover:underline line-clamp-2">
                        {n.title}
                      </h3>
                      {n.overview && (
                        <p className="text-xs text-slate-500 line-clamp-2 mt-1 leading-relaxed">{n.overview}</p>
                      )}
                    </button>
                  )}

                  <div className="text-[10px] text-slate-400 font-medium flex items-center gap-3 mt-auto pt-1 border-t border-slate-100">
                    <span className="flex items-center gap-1 uppercase font-mono">
                      <FileText className="w-3 h-3" /> {n.document_source_type}
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {new Date(n.updated_at).toLocaleDateString()}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenNote(n.id)}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-charcoal text-primary text-[11px] font-bold hover:bg-slate-800"
                    >
                      Open Notes
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickDownload(n, 'pdf')}
                      disabled={downloadingId !== null}
                      title="Download PDF"
                      className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[10px] font-bold text-slate-700 hover:bg-slate-100 flex items-center gap-1"
                    >
                      {downloadingId === `${n.id}-pdf` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                      PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => { setEditingId(n.id); setEditTitle(n.title); }}
                      title="Rename"
                      className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(n.id)}
                      disabled={deletingId === n.id}
                      title="Delete note"
                      className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-rose-600 hover:bg-rose-50"
                    >
                      {deletingId === n.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
