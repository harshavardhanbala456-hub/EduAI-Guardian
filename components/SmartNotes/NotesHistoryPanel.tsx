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
import { Pagination, SkeletonCardGrid } from '../ui';
import { usePagination } from '../../hooks/usePagination';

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
  const pager = usePagination(notes, 6, `${searchQuery}-${selectedSubject}-${selectedLength}`);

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

      <div className="p-5 bg-qg-surface space-y-5">
        {isLoading ? (
          <SkeletonCardGrid count={3} />
        ) : notes.length === 0 ? (
          <div className="py-12 text-center space-y-2 text-qg-muted">
            <FolderOpen className="w-8 h-8 mx-auto opacity-60" />
            <p className="text-sm font-medium text-qg-ink">No saved smart notes found</p>
            <p className="text-xs">Upload study material or adjust your search filter.</p>
          </div>
        ) : (
          <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {pager.pageItems.map((n) => {
              const isActive = activeNoteId === n.id;
              return (
                <div
                  key={n.id}
                  className={`p-4 rounded-card border transition-colors flex flex-col gap-3 ${
                    isActive
                      ? 'border-qg-forest bg-qg-lavender-tint/60'
                      : 'border-qg-line bg-qg-surface hover:border-qg-line-strong'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-qg-lavender-tint border border-qg-lavender-soft text-qg-lavender-ink text-[11px] font-medium truncate max-w-[150px]">
                      {n.subject || 'General'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-qg-mutedSurface text-qg-secondary text-[11px] font-medium shrink-0">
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
                        className="flex-1 px-2.5 py-1.5 border border-qg-line-strong rounded-lg text-xs font-medium bg-qg-surface text-qg-ink"
                      />
                      <button type="button" onClick={() => handleRenameSave(n.id)} aria-label="Save title" className="p-1.5 text-qg-mint-ink hover:bg-qg-mint-tint rounded-lg cursor-pointer">
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => setEditingId(null)} aria-label="Cancel rename" className="p-1.5 text-qg-muted hover:bg-qg-mutedSurface rounded-lg cursor-pointer">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenNote(n.id)}
                      className="text-left group cursor-pointer"
                    >
                      <h3 className="text-[14.5px] font-semibold text-qg-ink group-hover:text-qg-cobalt line-clamp-2 transition-colors">
                        {n.title}
                      </h3>
                      {n.overview && (
                        <p className="text-xs text-qg-muted line-clamp-2 mt-1 leading-relaxed">{n.overview}</p>
                      )}
                    </button>
                  )}

                  <div className="text-[11px] text-qg-muted flex items-center gap-3 mt-auto pt-2 border-t border-qg-line">
                    <span className="flex items-center gap-1 uppercase font-mono">
                      <FileText className="w-3 h-3" /> {n.document_source_type}
                    </span>
                    <span className="flex items-center gap-1 tabular-nums">
                      <Clock className="w-3 h-3" /> {new Date(n.updated_at).toLocaleDateString()}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenNote(n.id)}
                      className="flex-1 px-3 py-1.5 rounded-full bg-qg-forest text-white text-xs font-medium hover:bg-qg-forest/90 transition-colors cursor-pointer"
                    >
                      Open notes
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickDownload(n, 'pdf')}
                      disabled={downloadingId !== null}
                      title="Download PDF"
                      className="px-2.5 py-1.5 rounded-full border border-qg-line bg-qg-surface text-[11px] font-medium text-qg-ink hover:bg-qg-mutedSurface flex items-center gap-1 cursor-pointer"
                    >
                      {downloadingId === `${n.id}-pdf` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                      PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => { setEditingId(n.id); setEditTitle(n.title); }}
                      title="Rename"
                      aria-label="Rename note"
                      className="p-1.5 rounded-full border border-qg-line bg-qg-surface text-qg-muted hover:text-qg-ink hover:bg-qg-mutedSurface cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(n.id)}
                      disabled={deletingId === n.id}
                      title="Delete note"
                      aria-label="Delete note"
                      className="p-1.5 rounded-full border border-qg-line bg-qg-surface text-qg-muted hover:text-qg-peach-ink hover:bg-qg-peach-tint cursor-pointer"
                    >
                      {deletingId === n.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <Pagination
            currentPage={pager.currentPage}
            totalItems={pager.totalItems}
            pageSize={pager.pageSize}
            onPageChange={pager.setPage}
            onPageSizeChange={pager.setPageSize}
            pageSizeOptions={[6, 12, 24]}
            itemLabel="saved notes"
          />
          </>
        )}
      </div>
    </div>
  );
};
