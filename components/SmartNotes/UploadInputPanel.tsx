import React, { useRef, useState } from 'react';
import {
  UploadCloud,
  FileText,
  Image as ImageIcon,
  Presentation,
  FileType,
  ClipboardPaste,
  Loader2,
  X,
  AlertCircle,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';
import { smartNotesAPI } from '../../services/apiService';
import { StudyDocument } from './types';

interface UploadInputPanelProps {
  maxFileSizeMb?: number;
  handwritingReady?: boolean;
  onExtracted: (doc: StudyDocument) => void;
}

const ACCEPTED_EXTS = ['pdf', 'docx', 'pptx', 'ppt', 'txt', 'md', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tiff', 'tif'];

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const iconForFile = (name: string) => {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'pdf') return <FileText className="w-5 h-5 text-rose-500" />;
  if (ext === 'docx') return <FileType className="w-5 h-5 text-blue-500" />;
  if (ext === 'ppt' || ext === 'pptx') return <Presentation className="w-5 h-5 text-amber-500" />;
  if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'tiff', 'tif'].includes(ext)) {
    return <ImageIcon className="w-5 h-5 text-emerald-500" />;
  }
  return <FileText className="w-5 h-5 text-slate-500" />;
};

export const UploadInputPanel: React.FC<UploadInputPanelProps> = ({
  maxFileSizeMb = 30,
  handwritingReady = false,
  onExtracted,
}) => {
  const [mode, setMode] = useState<'upload' | 'paste'>('upload');
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [rawText, setRawText] = useState('');
  const [isExtracting, setIsExtracting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusLabel, setStatusLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const validateAndSelect = (file: File) => {
    setError(null);
    const ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '';
    if (!ACCEPTED_EXTS.includes(ext)) {
      setError(`Unsupported file type ".${ext || 'unknown'}". Allowed: PDF, DOCX, PPTX, PPT, TXT, MD, PNG, JPG, WEBP, BMP, TIFF.`);
      return;
    }
    if (file.size <= 0) {
      setError('Selected file is empty (0 bytes).');
      return;
    }
    if (file.size > maxFileSizeMb * 1024 * 1024) {
      setError(`File exceeds the ${maxFileSizeMb} MB limit. Please upload a smaller file.`);
      return;
    }
    setSelectedFile(file);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim());
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) validateAndSelect(dropped);
  };

  const handleExtract = async () => {
    setError(null);
    if (mode === 'upload') {
      if (!selectedFile) {
        setError('Please select or drop a study document or image first.');
        return;
      }
      setIsExtracting(true);
      setProgress(0);
      setStatusLabel('Uploading document...');
      try {
        const doc = await smartNotesAPI.extractFile(selectedFile, title, subject, (pct) => {
          setProgress(pct);
          if (pct >= 100) setStatusLabel('Extracting text & running OCR where needed...');
        });
        setStatusLabel('Extraction complete!');
        onExtracted(doc);
      } catch (err: any) {
        setError(err?.message || 'Failed to extract text from file.');
      } finally {
        setIsExtracting(false);
      }
    } else {
      if (!rawText.trim() || rawText.trim().length < 20) {
        setError('Please paste at least a short paragraph of study material (minimum 20 characters).');
        return;
      }
      setIsExtracting(true);
      setProgress(60);
      setStatusLabel('Preparing & structuring text...');
      try {
        const doc = await smartNotesAPI.extractText(rawText, title, subject);
        setProgress(100);
        onExtracted(doc);
      } catch (err: any) {
        setError(err?.message || 'Failed to process pasted text.');
      } finally {
        setIsExtracting(false);
      }
    }
  };

  const pastedWords = rawText.trim() ? rawText.trim().split(/\s+/).length : 0;

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      {/* Header + Mode Switcher */}
      <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70">
        <div>
          <p className="text-[10px] font-mono font-black uppercase tracking-[0.2em] text-slate-400">Step 1 of 3</p>
          <h2 className="text-lg font-extrabold font-display text-slate-900">Upload Notes or Paste Material</h2>
        </div>
        <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => { setMode('upload'); setError(null); }}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
              mode === 'upload' ? 'bg-charcoal text-primary' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <UploadCloud className="w-3.5 h-3.5" />
            Upload File
          </button>
          <button
            type="button"
            onClick={() => { setMode('paste'); setError(null); }}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
              mode === 'paste' ? 'bg-charcoal text-primary' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            Paste Text
          </button>
        </div>
      </div>

      <div className="p-6 space-y-5">
        {/* Title & Subject */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Note Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Operating Systems — Unit 3 Deadlocks"
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900 transition-all"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
              Subject / Course
            </label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g., Computer Science, Physics, Biology"
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900 transition-all"
            />
          </div>
        </div>

        {/* Upload Dropzone */}
        {mode === 'upload' ? (
          <div>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              accept=".pdf,.docx,.pptx,.ppt,.txt,.md,.png,.jpg,.jpeg,.webp,.bmp,.tiff,.tif"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) validateAndSelect(f);
              }}
            />
            <div
              onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              onClick={() => !isExtracting && fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-8 text-center transition-all cursor-pointer ${
                dragActive
                  ? 'border-charcoal bg-primary/15 scale-[1.005]'
                  : selectedFile
                  ? 'border-emerald-400 bg-emerald-50/40'
                  : 'border-slate-300 bg-slate-50/60 hover:border-slate-900 hover:bg-slate-50'
              }`}
            >
              {selectedFile ? (
                <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 flex items-center justify-center shrink-0">
                    {iconForFile(selectedFile.name)}
                  </div>
                  <div className="text-left min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate max-w-md">{selectedFile.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                      <span>{formatBytes(selectedFile.size)}</span>
                      <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Ready to extract
                      </span>
                    </p>
                  </div>
                  {!isExtracting && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedFile(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                      title="Remove file"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="w-14 h-14 rounded-2xl bg-charcoal text-primary flex items-center justify-center mx-auto">
                    <UploadCloud className="w-7 h-7" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      Drag & drop your study material here, or <span className="underline decoration-primary decoration-2">browse files</span>
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Supports PDF (including scanned PDFs), DOCX, PPTX/PPT, TXT/MD, and Images (PNG, JPG, WEBP, TIFF) up to {maxFileSizeMb} MB
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    {['PDF & Scanned PDF', 'DOCX', 'PPTX / PPT', 'TXT / MD', 'Handwritten Images (OCR)'].map((tag) => (
                      <span
                        key={tag}
                        className="px-2.5 py-1 bg-white border border-slate-200 rounded-full text-[11px] font-semibold text-slate-600"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {!handwritingReady && (
              <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2 mt-3 flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Offline OCR is active for printed scans & clean images. Add <code>GEMINI_API_KEY</code> in backend <code>.env</code> for enhanced handwritten-notes OCR & AI summarization.
                </span>
              </p>
            )}
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Paste Study Notes / Textbook Chapter / Lecture Transcript
              </label>
              <span className="text-[11px] font-mono font-bold text-slate-400">
                {pastedWords.toLocaleString()} words • {rawText.length.toLocaleString()} chars
              </span>
            </div>
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={9}
              placeholder="Paste your lecture notes, chapter paragraphs, bullet points, or exam syllabus here..."
              className="w-full p-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm leading-relaxed text-slate-800 focus:outline-none focus:bg-white focus:border-slate-900 transition-all resize-y custom-scrollbar"
            />
          </div>
        )}

        {/* Progress Indicator */}
        {isExtracting && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <span className="flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-charcoal" />
                {statusLabel}
              </span>
              <span className="font-mono">{progress}%</span>
            </div>
            <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-charcoal transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {/* Error Message */}
        {error && (
          <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-4 py-3 text-xs font-semibold flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Submit Button */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500">
            Files are validated & extracted securely on the server. You can review the extracted text before generating notes.
          </p>
          <button
            type="button"
            onClick={handleExtract}
            disabled={isExtracting || (mode === 'upload' ? !selectedFile : !rawText.trim())}
            className="px-6 py-3 rounded-xl bg-charcoal text-primary font-bold text-sm flex items-center justify-center gap-2 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-all shrink-0 border-2 border-slate-900"
          >
            {isExtracting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Extracting...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                {mode === 'upload' ? 'Extract Text & Preview' : 'Load Text & Continue'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
