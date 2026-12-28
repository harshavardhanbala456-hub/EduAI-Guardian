import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Gauge,
  Info,
  Mic,
  Sparkles,
  Volume2,
  ArrowRight,
  Trash2,
} from 'lucide-react';
import { speakingAPI } from '../../services/apiService';

interface SpeakingReportViewProps {
  assessment: any;
  onPracticeAgain?: () => void;
  onDelete?: (id: number) => void;
  showStudentInfo?: boolean;
}

const LEVEL_COLORS: Record<string, string> = {
  Excellent: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Advanced: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Intermediate: 'bg-amber-50 text-amber-800 border-amber-200',
  Beginner: 'bg-red-50 text-red-700 border-red-200',
};

const formatDuration = (sec?: number) => {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
};

export const SpeakingReportView: React.FC<SpeakingReportViewProps> = ({
  assessment,
  onPracticeAgain,
  onDelete,
  showStudentInfo = false,
}) => {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const ev = assessment?.evaluation || {};
  const details = ev.detailed_feedback || {};
  const overall = Math.round(assessment?.overall_score || 0);
  const level = assessment?.assessment_level || 'Beginner';

  useEffect(() => {
    let mounted = true;
    let objUrl: string | null = null;
    if (assessment?.recording?.audio_url && assessment?.id) {
      speakingAPI.fetchRecordingObjectUrl(assessment.id).then((url) => {
        if (mounted && url) {
          objUrl = url;
          setAudioUrl(url);
        }
      }).catch(() => {});
    }
    return () => {
      mounted = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [assessment?.id, assessment?.recording?.audio_url]);

  const categories = [
    { key: 'grammar', label: 'Grammar Accuracy', weight: '15%', score: ev.grammar_score, available: true },
    { key: 'vocabulary', label: 'Vocabulary Usage', weight: '10%', score: ev.vocabulary_score, available: true },
    { key: 'pronunciation', label: 'Pronunciation', weight: '15%', score: ev.pronunciation_score, available: Boolean(ev.pronunciation_available && ev.pronunciation_score !== null) },
    { key: 'fluency', label: 'Fluency', weight: '15%', score: ev.fluency_score, available: true },
    { key: 'delivery', label: 'Confidence & Delivery', weight: '10%', score: ev.delivery_score, available: true },
    { key: 'topic_relevance', label: 'Topic Relevance', weight: '15%', score: ev.topic_relevance_score, available: true },
    { key: 'content_quality', label: 'Content Quality', weight: '10%', score: ev.content_quality_score, available: true },
    { key: 'communication', label: 'Communication Effectiveness', weight: '10%', score: ev.communication_score, available: true },
  ];

  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (overall / 100) * circumference;

  return (
    <div className="space-y-6 font-sans">
      {/* Hero Summary Card */}
      <div className="bg-[#111217] text-white rounded-3xl p-6 md:p-8 border border-slate-800 grid grid-cols-1 lg:grid-cols-[200px_1fr] gap-6 items-center">
        {/* Overall Score Ring */}
        <div className="flex flex-col items-center">
          <div className="relative w-36 h-36">
            <svg className="w-full h-full -rotate-90" viewBox="0 0 120 120">
              <circle cx="60" cy="60" r={radius} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="10" />
              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke="#c3f53c"
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                className="transition-all duration-700"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-4xl font-black font-display leading-none text-white">{overall}</span>
              <span className="text-[10px] font-mono uppercase tracking-widest text-slate-400 mt-1">/ 100</span>
            </div>
          </div>
          <span className={`mt-3 px-3 py-1 rounded-full border text-[10px] font-black uppercase tracking-wider ${LEVEL_COLORS[level] || LEVEL_COLORS.Intermediate}`}>
            {level}
          </span>
        </div>

        {/* Metadata */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-mono font-black uppercase tracking-[0.2em] text-[#c3f53c]">
                AI Speaking Assessment Report
              </p>
              <h2 className="text-2xl font-black font-display mt-0.5">{assessment.topic}</h2>
              {showStudentInfo && (
                <p className="text-xs text-slate-300 mt-1">
                  Student: <strong>{assessment.student_name}</strong> ({assessment.student_email})
                </p>
              )}
              <p className="text-xs text-slate-400 mt-1">
                {assessment.created_at ? new Date(assessment.created_at).toLocaleString() : ''}
                {assessment.course_title ? ` • ${assessment.course_title}` : ''}
                {ev.engine_used ? ` • Engine: ${ev.engine_used}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {onPracticeAgain && (
                <button
                  onClick={onPracticeAgain}
                  className="px-4 py-2 rounded-xl bg-[#c3f53c] text-[#111217] text-xs font-black uppercase tracking-wider flex items-center gap-1.5"
                >
                  <Mic className="w-3.5 h-3.5" /> New Assessment
                </button>
              )}
              {onDelete && (
                <button
                  onClick={() => onDelete(assessment.id)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-red-500/20 text-slate-300 hover:text-red-300 border border-white/10"
                  title="Delete assessment & audio recording"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <StatPill icon={Clock} label="Duration" value={formatDuration(assessment.duration_seconds)} />
            <StatPill icon={FileText} label="Words Spoken" value={String(assessment.word_count || 0)} />
            <StatPill icon={Gauge} label="Est. Pace" value={assessment.words_per_minute ? `${Math.round(assessment.words_per_minute)} WPM` : 'N/A'} />
            <StatPill icon={Award} label="Active Weight" value={`${details.active_weight_total || 85}%`} />
          </div>

          {audioUrl && (
            <div className="bg-white/5 border border-white/10 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center gap-3">
              <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5 shrink-0">
                <Volume2 className="w-4 h-4 text-[#c3f53c]" /> Protected Audio Recording
              </span>
              <audio controls src={audioUrl} className="w-full h-8" />
            </div>
          )}
        </div>
      </div>

      {/* 8 Weighted Category Score Cards */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black font-display uppercase tracking-wider text-slate-900">
            Category-Wise Performance (Weighted)
          </h3>
          {!ev.pronunciation_available && (
            <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full">
              Pronunciation marked Unavailable (no word-level acoustic data)
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {categories.map((cat) => {
            const val = cat.available ? Math.round(cat.score || 0) : null;
            const barColor = val === null ? 'bg-slate-200' : val >= 80 ? 'bg-emerald-500' : val >= 60 ? 'bg-amber-500' : 'bg-red-500';
            return (
              <div key={cat.key} className="rounded-xl border border-slate-200 p-4 space-y-2 bg-slate-50/60">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-800">{cat.label}</span>
                  <span className="text-[10px] font-mono font-bold text-slate-400">{cat.weight}</span>
                </div>
                <div className="flex items-baseline justify-between">
                  <span className={`text-2xl font-black font-display ${val === null ? 'text-slate-400 text-base' : 'text-slate-900'}`}>
                    {val === null ? 'Unavailable' : `${val}`}
                  </span>
                  {val !== null && <span className="text-[10px] font-mono text-slate-400">/ 100</span>}
                </div>
                <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div className={`h-full ${barColor} transition-all duration-500`} style={{ width: `${val ?? 0}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        {details.delivery_note && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-start gap-2 text-[11px] text-slate-600">
            <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>{details.delivery_note}</span>
          </div>
        )}
      </div>

      {/* Strengths & Weaknesses */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-emerald-50/60 border border-emerald-200 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-black text-emerald-900 flex items-center gap-2 font-display">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Key Strengths
          </h3>
          <ul className="space-y-2 text-xs text-emerald-950 font-semibold">
            {(ev.strengths || []).map((s: string, i: number) => (
              <li key={i} className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                <span>{s}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-black text-amber-900 flex items-center gap-2 font-display">
            <AlertTriangle className="w-4 h-4 text-amber-600" /> Areas for Improvement
          </h3>
          <ul className="space-y-2 text-xs text-amber-950 font-semibold">
            {(ev.weaknesses || []).map((w: string, i: number) => (
              <li key={i} className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 mt-1.5 shrink-0" />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Grammar Corrections */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <h3 className="text-sm font-black font-display uppercase tracking-wider text-slate-900">
          Grammar Corrections ({ev.grammar_corrections?.length || 0})
        </h3>
        {(ev.grammar_corrections || []).length === 0 ? (
          <p className="text-xs text-emerald-700 font-semibold bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            No clear grammatical errors were detected in your transcript. Great control!
          </p>
        ) : (
          <div className="space-y-3">
            {ev.grammar_corrections.map((g: any, i: number) => (
              <div key={i} className="rounded-xl border border-slate-200 p-4 space-y-2 bg-slate-50/50 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-700 text-[10px] font-black uppercase">
                    {g.mistake}
                  </span>
                </div>
                <p className="text-slate-600"><strong className="text-red-600">Original:</strong> “{g.original}”</p>
                <p className="text-slate-900"><strong className="text-emerald-700">Suggested:</strong> “{g.corrected}”</p>
                <p className="text-[11px] text-slate-500 italic">{g.explanation}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Vocabulary Improvement */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <h3 className="text-sm font-black font-display uppercase tracking-wider text-slate-900 flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-indigo-600" /> Vocabulary Upgrades
        </h3>
        {(ev.vocabulary_suggestions || []).length === 0 ? (
          <p className="text-xs text-slate-500">Your vocabulary showed good variety for this response length.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {ev.vocabulary_suggestions.map((v: any, i: number) => (
              <div key={i} className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded bg-slate-100 font-mono font-black text-slate-700">{v.word}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                  {(v.alternatives || []).map((alt: string, j: number) => (
                    <span key={j} className="px-2 py-0.5 rounded bg-[#f4fae8] border border-[#c3f53c] text-slate-900 font-bold">
                      {alt}
                    </span>
                  ))}
                </div>
                {v.example && <p className="text-[11px] text-slate-600 italic">“{v.example}”</p>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Pronunciation Feedback (Only shown when real underlying data exists!) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
        <h3 className="text-sm font-black font-display uppercase tracking-wider text-slate-900">
          Pronunciation Feedback
        </h3>
        {!ev.pronunciation_available ? (
          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
            {details.pronunciation_note || 'Pronunciation analysis was not available for this recording because word-level acoustic confidence scores were not provided by the browser engine.'}
          </p>
        ) : (ev.pronunciation_feedback || []).length === 0 ? (
          <p className="text-xs text-emerald-700 font-semibold bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            Strong clarity! All recognized words met the confidence threshold.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {ev.pronunciation_feedback.map((p: any, i: number) => (
              <div key={i} className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-black text-slate-900">{p.word}</span>
                  <span className="text-[10px] font-mono text-amber-700">{p.confidence}% clarity</span>
                </div>
                <p className="text-slate-600">{p.guidance}</p>
                <p className="text-[11px] text-slate-500 italic">{p.suggestion}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Personalized Improvement Plan */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <h3 className="text-sm font-black font-display uppercase tracking-wider text-slate-900 flex items-center gap-2">
          <Calendar className="w-4 h-4 text-slate-900" /> Personalized Improvement Roadmap
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {(ev.improvement_plan || []).map((step: any, i: number) => (
            <div key={i} className="rounded-xl border border-slate-200 p-3.5 bg-slate-50 space-y-1.5">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 text-[#c3f53c] text-[10px] font-mono font-black uppercase">
                <Sparkles className="w-2.5 h-2.5" /> {step.day}
              </span>
              <p className="text-[11px] font-semibold text-slate-700 leading-relaxed">{step.task}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Transcript */}
      {assessment.transcript?.transcript_text && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-2">
          <h3 className="text-sm font-black font-display uppercase tracking-wider text-slate-900">
            Full Speech Transcript
          </h3>
          <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap bg-slate-50 border border-slate-200 rounded-xl p-4">
            {assessment.transcript.transcript_text}
          </p>
        </div>
      )}
    </div>
  );
};

const StatPill: React.FC<{ icon: React.FC<any>; label: string; value: string }> = ({ icon: Icon, label, value }) => (
  <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2.5 flex items-center gap-2.5">
    <Icon className="w-4 h-4 text-[#c3f53c] shrink-0" />
    <div className="min-w-0">
      <p className="text-[9px] font-mono uppercase text-slate-400">{label}</p>
      <p className="text-sm font-black text-white truncate">{value}</p>
    </div>
  </div>
);
