import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  Camera,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  FileWarning,
  Laptop,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Smartphone,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import { AuthImage } from '../components/Proctoring/AuthImage';
import {
  DetectionOverlayCanvas,
  TelemetryBadgeStrip,
} from '../components/Proctoring/DetectionOverlayCanvas';
import { useAuth } from '../services/authContext';
import { proctoringAPI } from '../services/apiService';
import { toAppRole } from '../services/roles';
import { User } from '../types';

interface AIExamProctoringProps {
  onNavigate: (path: string) => void;
}

const STATUS_BADGE: Record<string, { label: string; cls: string; dot: string }> = {
  verified: { label: 'Verified', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  completed_with_warnings: { label: 'Warnings', cls: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-500' },
  requires_review: { label: 'Review Req.', cls: 'bg-orange-50 text-orange-800 border-orange-200', dot: 'bg-orange-500' },
  confirmed_violation: { label: 'Violation', cls: 'bg-red-50 text-red-700 border-red-200', dot: 'bg-red-500' },
};

const PREVIEW_TYPE_LABEL: Record<string, { text: string; cls: string }> = {
  live: { text: 'LIVE', cls: 'bg-emerald-500 text-white' },
  evidence: { text: 'LAST CAPTURE', cls: 'bg-amber-500 text-slate-950' },
  face_snapshot: { text: 'FACE SNAP', cls: 'bg-indigo-500 text-white' },
  reference: { text: 'FACE REF', cls: 'bg-slate-600 text-white' },
};

const formatSecs = (secs?: number | null) => {
  if (secs === null || secs === undefined) return '--:--';
  const m = Math.floor(Math.max(0, secs) / 60);
  const s = Math.max(0, secs) % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const formatTime = (iso?: string | null) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '—';
  }
};

const formatDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
};

const initialsOf = (name?: string) => {
  const parts = (name || 'ST').trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || parts[0]?.[1] || '')).toUpperCase();
};

export const AIExamProctoringScreen: React.FC<AIExamProctoringProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const facultyUser: User = {
    id: String(authUser?.id || ''),
    name: authUser ? `${authUser.first_name} ${authUser.last_name}`.trim() || authUser.username : 'Faculty',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  const [tab, setTab] = useState<'monitor' | 'alerts' | 'policy' | 'audit'>('monitor');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [cloudHealth, setCloudHealth] = useState<any>(null);

  const [overview, setOverview] = useState<any>({
    analytics: {
      active_examinations: 0,
      total_monitored_students: 0,
      verified_students: 0,
      students_with_warnings: 0,
      students_requiring_review: 0,
      confirmed_violations: 0,
    },
    exams: [],
    sessions: [],
    recent_alerts: [],
  });

  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Alert tab filters
  const [alertSeverityFilter, setAlertSeverityFilter] = useState<string>('all');
  const [alertSourceFilter, setAlertSourceFilter] = useState<string>('all');
  const [alertDecisionFilter, setAlertDecisionFilter] = useState<string>('all');
  const [alertSearch, setAlertSearch] = useState<string>('');

  // Audit filter
  const [auditSearch, setAuditSearch] = useState<string>('');

  // Selected session detail drawer
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [sessionDetail, setSessionDetail] = useState<any>(null);
  const [sessionTimeline, setSessionTimeline] = useState<any[]>([]);
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'laptop' | 'mobile' | 'face' | 'recheck'>('all');
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [facultyRemarks, setFacultyRemarks] = useState('');
  const [reviewStatusInput, setReviewStatusInput] = useState('pending');
  const [lightbox, setLightbox] = useState<{ src: string; caption?: string } | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone?: 'ok' | 'err' } | null>(null);

  // Policy & Audit
  const [policy, setPolicy] = useState<any>(null);
  const [policySaving, setPolicySaving] = useState(false);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<string | null>(null);

  const showToast = (msg: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ msg, tone });
    window.setTimeout(() => setToast(null), 3500);
  };

  const loadOverview = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      const data = await proctoringAPI.getFacultyOverview(selectedExamId || undefined);
      setOverview(data);
      setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch (err: any) {
      setError(err?.message || 'Unable to load AI Exam Proctoring overview.');
    } finally {
      if (!silent) setLoading(false);
      setRefreshing(false);
    }
  }, [selectedExamId]);

  useEffect(() => {
    loadOverview(false);
    proctoringAPI.getCloudHealth().then(setCloudHealth).catch(() => {});
  }, [loadOverview]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => loadOverview(true), 5000);
    return () => window.clearInterval(id);
  }, [autoRefresh, loadOverview]);

  const loadSessionDetail = useCallback(async (sessionId: number) => {
    setDetailLoading(true);
    try {
      const [data, report] = await Promise.all([
        proctoringAPI.getSessionDetail(sessionId),
        proctoringAPI.getSecurityReport(sessionId).catch(() => null),
      ]);
      setSessionDetail(data);
      setSessionTimeline(Array.isArray(report?.timeline) ? report.timeline : []);
      setFacultyRemarks(data.faculty_remarks || '');
      setReviewStatusInput(data.faculty_review_status || 'pending');
    } catch (err: any) {
      showToast(err?.message || 'Failed to load session details.', 'err');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedSessionId) {
      loadSessionDetail(selectedSessionId);
    }
  }, [selectedSessionId, loadSessionDetail]);

  useEffect(() => {
    if (tab === 'policy') {
      proctoringAPI.getPolicy(selectedExamId || undefined).then(setPolicy).catch(() => {});
    } else if (tab === 'audit') {
      setAuditLoading(true);
      proctoringAPI.getAuditLogs().then(setAuditLogs).catch(() => {}).finally(() => setAuditLoading(false));
    }
  }, [tab, selectedExamId]);

  const selectedSessionCard = useMemo(
    () => (overview.sessions || []).find((s: any) => s.id === selectedSessionId) || null,
    [overview.sessions, selectedSessionId]
  );

  const filteredSessions = useMemo(() => {
    return (overview.sessions || []).filter((s: any) => {
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        !q ||
        (s.student_name || '').toLowerCase().includes(q) ||
        (s.exam_title || '').toLowerCase().includes(q) ||
        (s.student_email || '').toLowerCase().includes(q) ||
        (s.course_name || '').toLowerCase().includes(q);
      if (!matchSearch) return false;
      if (statusFilter === 'active') return s.status === 'active' || s.status === 'resumed';
      if (statusFilter === 'paused') return s.is_paused && s.status !== 'terminated';
      if (statusFilter === 'blocked') return s.status === 'terminated' || s.is_blocked;
      if (statusFilter === 'warnings') return s.warning_count > 0;
      if (statusFilter === 'review') return s.security_status === 'requires_review' || s.faculty_review_status === 'flagged';
      if (statusFilter === 'confirmed') return s.security_status === 'confirmed_violation';
      return true;
    });
  }, [overview.sessions, searchQuery, statusFilter]);

  const filteredAlerts = useMemo(() => {
    return (overview.recent_alerts || []).filter((a: any) => {
      if (alertSeverityFilter !== 'all' && a.severity !== alertSeverityFilter) return false;
      if (alertSourceFilter !== 'all' && a.camera_source !== alertSourceFilter) return false;
      if (alertDecisionFilter !== 'all' && a.review_decision !== alertDecisionFilter) return false;
      const q = alertSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        (a.student_name || '').toLowerCase().includes(q) ||
        (a.exam_title || '').toLowerCase().includes(q) ||
        (a.violation_type_display || '').toLowerCase().includes(q) ||
        (a.description || '').toLowerCase().includes(q)
      );
    });
  }, [overview.recent_alerts, alertSeverityFilter, alertSourceFilter, alertDecisionFilter, alertSearch]);

  const filteredAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return (auditLogs || []).filter(
      (log) =>
        !q ||
        (log.action || '').toLowerCase().includes(q) ||
        (log.actor_name || '').toLowerCase().includes(q) ||
        (log.resource_type || '').toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const handleFacultyAction = async (
    action: 'pause' | 'resume' | 'terminate' | 'reverify' | 'save_review' | 'approve_recheck' | 'reject_recheck',
    sessionId: number
  ) => {
    setActionBusy(true);
    try {
      if (action === 'pause') {
        await proctoringAPI.pauseSession(sessionId, facultyRemarks || 'Paused by faculty proctor for verification.');
        showToast('Examination paused & student timer frozen.');
      } else if (action === 'resume') {
        await proctoringAPI.resumeSession(sessionId, facultyRemarks);
        showToast('Examination resumed.');
      } else if (action === 'approve_recheck') {
        await proctoringAPI.approveRecheck(sessionId, facultyRemarks || 'Approved after dual-camera timeline review.', true);
        showToast('Recheck approved! Student access restored automatically.');
      } else if (action === 'reject_recheck') {
        await proctoringAPI.rejectRecheck(sessionId, facultyRemarks || 'Violation confirmed after timeline review. Exam finalized.');
        showToast('Recheck rejected — exam finalized & sent to results.');
      } else if (action === 'terminate') {
        await proctoringAPI.terminateSession(sessionId, facultyRemarks || 'Terminated by authorized faculty proctor.', 'flagged');
        showToast('Examination terminated and marked blocked.');
      } else if (action === 'reverify') {
        await proctoringAPI.requestReverification(sessionId, facultyRemarks || 'Please re-verify your identity via laptop webcam.');
        showToast('Identity re-verification prompt sent to student.');
      } else if (action === 'save_review') {
        await proctoringAPI.reviewSession(sessionId, reviewStatusInput, facultyRemarks);
        showToast('Faculty review status & remarks saved.');
      }
      if (selectedSessionId === sessionId) await loadSessionDetail(sessionId);
      await loadOverview(true);
    } catch (err: any) {
      showToast(err?.message || 'Action failed.', 'err');
    } finally {
      setActionBusy(false);
    }
  };

  const handleViolationDecision = async (violationId: number, decision: string) => {
    try {
      await proctoringAPI.reviewViolation(violationId, decision, facultyRemarks || `Marked ${decision} by faculty.`);
      showToast(`Incident marked as ${decision.replace('_', ' ')}.`);
      if (selectedSessionId) await loadSessionDetail(selectedSessionId);
      await loadOverview(true);
    } catch (err: any) {
      showToast(err?.message || 'Failed to update incident review.', 'err');
    }
  };

  const handleSavePolicy = async () => {
    if (!policy) return;
    setPolicySaving(true);
    try {
      const saved = await proctoringAPI.savePolicy({
        ...policy,
        exam: selectedExamId ? Number(selectedExamId) : null,
      });
      setPolicy(saved);
      showToast('Security policy saved & synced to live exams.');
      loadOverview(true);
    } catch (err: any) {
      showToast(err?.message || 'Failed to save policy.', 'err');
    } finally {
      setPolicySaving(false);
    }
  };

  const handleCleanup = async () => {
    try {
      const res = await proctoringAPI.runRetentionCleanup(policy?.data_retention_days || 30);
      setCleanupResult(`Cleaned ${res.deleted_snapshots} snapshots, ${res.deleted_signals} signals, ${res.deleted_tokens} expired QR tokens.`);
      showToast('Retention cleanup completed.');
    } catch (err: any) {
      setCleanupResult(err?.message || 'Cleanup failed.');
    }
  };

  const analytics = overview.analytics || {};

  return (
    <DashboardLayout currentUser={facultyUser} onNavigate={onNavigate} currentPath="/ai-proctoring">
      <div className="max-w-[1600px] mx-auto pb-20 space-y-5 animate-slide-up">
        {toast && (
          <div className={`fixed bottom-6 right-6 z-[200] px-4 py-3 rounded-xl shadow-2xl text-xs font-black flex items-center gap-2 border ${
            toast.tone === 'err'
              ? 'bg-red-950 text-red-200 border-red-500/40'
              : 'bg-[#111217] text-[#c3f53c] border-[#c3f53c]/30'
          }`}>
            {toast.tone === 'err' ? <AlertTriangle className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
            {toast.msg}
          </div>
        )}

        {/* Redesigned Unified Command Header */}
        <div className="bg-[#111217] text-white rounded-3xl p-6 border border-slate-800 shadow-lg relative overflow-hidden">
          <div className="absolute -right-24 -top-24 w-72 h-72 rounded-full bg-[#c3f53c]/[0.07] blur-3xl pointer-events-none" />
          <div className="relative z-10 flex flex-col xl:flex-row xl:items-center justify-between gap-5">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5 text-[10px] font-black uppercase tracking-[0.2em] font-mono">
                <span className="inline-flex items-center gap-1.5 text-[#c3f53c]">
                  <span className="w-2 h-2 rounded-full bg-[#c3f53c] animate-pulse" />
                  Live Proctoring Command Center
                </span>
                {cloudHealth && (
                  <span className={`px-2 py-0.5 rounded-full border ${
                    cloudHealth.status === 'healthy'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}>
                    Cloud AI: {cloudHealth.hf_healthy ? 'HF' : ''}{cloudHealth.hf_healthy && cloudHealth.gemini_active ? '+' : ''}{cloudHealth.gemini_active ? 'Gemini' : ''}
                    {cloudHealth.hf_latency_ms ? ` • ${Math.round(cloudHealth.hf_latency_ms)}ms` : ''}
                  </span>
                )}
                {lastSyncedAt && (
                  <span className="text-slate-500 font-semibold">Synced {lastSyncedAt}</span>
                )}
              </div>
              <h1 className="text-2xl sm:text-3xl font-black font-display tracking-tight">AI Exam Proctoring</h1>
              <p className="text-xs text-slate-400 max-w-2xl">
                Connected live monitoring across dual cameras, evidence snapshots, head-movement & malpractice alerts, 5-strike auto-blocking, policies, and audit trails.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <select
                value={selectedExamId}
                onChange={(e) => setSelectedExamId(e.target.value)}
                className="bg-[#1c1e26] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-bold text-white min-w-[210px] focus:outline-none focus:border-[#c3f53c]"
              >
                <option value="">All Assigned Exams ({(overview.sessions || []).length})</option>
                {(overview.exams || []).map((ex: any) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title} ({ex.session_count ?? 0} sess • {ex.alert_count ?? 0} alerts)
                  </option>
                ))}
              </select>
              <button
                onClick={() => setAutoRefresh((v) => !v)}
                className={`px-3.5 py-2.5 rounded-xl border text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-colors ${
                  autoRefresh
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-white/5 border-white/15 text-slate-400'
                }`}
                title="Toggle 5-second live polling"
              >
                <Activity className="w-3.5 h-3.5" /> {autoRefresh ? 'Auto Live' : 'Paused'}
              </button>
              <button
                onClick={() => loadOverview(false)}
                disabled={loading || refreshing}
                className="px-4 py-2.5 rounded-xl bg-[#c3f53c] hover:bg-[#d2f963] text-[#111217] text-xs font-black uppercase tracking-wider flex items-center gap-1.5 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>
          </div>
        </div>

        {/* Clickable 6-KPI Telemetry Strip (Directly Connected to Filters) */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <KpiCard label="Active Exams" value={analytics.active_examinations || 0} icon={Activity} tone="indigo" active={statusFilter === 'active' && tab === 'monitor'} onClick={() => { setTab('monitor'); setStatusFilter('active'); }} />
          <KpiCard label="Monitored Students" value={analytics.total_monitored_students || 0} icon={Users} tone="slate" active={statusFilter === 'all' && tab === 'monitor'} onClick={() => { setTab('monitor'); setStatusFilter('all'); }} />
          <KpiCard label="Verified Students" value={analytics.verified_students || 0} icon={ShieldCheck} tone="emerald" active={false} onClick={() => { setTab('monitor'); setStatusFilter('all'); }} />
          <KpiCard label="With Warnings" value={analytics.students_with_warnings || 0} icon={AlertTriangle} tone="amber" active={statusFilter === 'warnings' && tab === 'monitor'} onClick={() => { setTab('monitor'); setStatusFilter('warnings'); }} />
          <KpiCard label="Requiring Review" value={analytics.students_requiring_review || 0} icon={FileWarning} tone="orange" active={statusFilter === 'review' && tab === 'monitor'} onClick={() => { setTab('monitor'); setStatusFilter('review'); }} />
          <KpiCard label="Confirmed Violations" value={analytics.confirmed_violations || 0} icon={ShieldAlert} tone="red" active={tab === 'alerts'} onClick={() => { setTab('alerts'); setAlertSeverityFilter('high'); }} />
        </div>

        {/* Connected Navigation Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-2 shadow-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'monitor', label: `Live Dual-Cam Monitor (${(overview.sessions || []).length})`, icon: Camera },
              { id: 'alerts', label: `Security Alerts (${overview.recent_alerts?.length || 0})`, icon: AlertTriangle },
              { id: 'policy', label: 'Policies & 5-Strike Rule', icon: Sliders },
              { id: 'audit', label: `Audit Logs (${auditLogs.length || 'View'})`, icon: ShieldCheck },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id as any)}
                className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-2 transition-all ${
                  tab === item.id
                    ? 'bg-[#111217] text-[#c3f53c] shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <item.icon className="w-3.5 h-3.5" /> {item.label}
              </button>
            ))}
          </div>
          <div className="hidden lg:flex items-center gap-2 pr-2">
            <button
              onClick={() => onNavigate('/faculty-exams')}
              className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-100 flex items-center gap-1"
            >
              Exams <ExternalLink className="w-3 h-3" />
            </button>
            <button
              onClick={() => onNavigate('/students')}
              className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-100 flex items-center gap-1"
            >
              Students <ExternalLink className="w-3 h-3" />
            </button>
            <button
              onClick={() => onNavigate('/reports')}
              className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-100 flex items-center gap-1"
            >
              Reports <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-700 flex items-center justify-between gap-3">
            <span>{error}</span>
            <button onClick={() => loadOverview(false)} className="px-3 py-1 rounded-lg bg-red-600 text-white text-[10px] uppercase font-black">Retry</button>
          </div>
        )}

        {/* TAB 1: LIVE DUAL-CAMERA MONITORING */}
        {tab === 'monitor' && (
          <div className="space-y-4">
            {/* PENDING RECHECK APPROVAL QUEUE */}
            {Array.isArray(overview.recheck_queue) && overview.recheck_queue.length > 0 && (
              <div className="bg-indigo-950 text-white rounded-3xl p-5 border-2 border-indigo-400/50 shadow-lg space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#c3f53c] animate-pulse" />
                    <h3 className="text-sm font-black uppercase tracking-wider font-display">
                      Recheck Requests Pending Admin Approval ({overview.recheck_queue.length})
                    </h3>
                  </div>
                  <span className="text-[10px] font-mono text-indigo-200 uppercase">
                    Approving restores exam access immediately
                  </span>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {overview.recheck_queue.map((rq: any) => (
                    <div key={rq.id} className="bg-white/10 border border-white/15 rounded-2xl p-4 flex flex-col gap-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-black text-white truncate">{rq.student_name}</p>
                          <p className="text-[11px] text-indigo-200 truncate">{rq.exam_title}</p>
                          <p className="text-[11px] text-white/90 mt-1.5 italic">
                            &ldquo;{rq.recheck_reason || 'Requested review of proctoring alert.'}&rdquo;
                          </p>
                          <p className="text-[10px] font-mono text-indigo-300 mt-1">
                            Requested {formatTime(rq.recheck_requested_at)} • Strikes {rq.warning_count || 0}/{rq.max_violations || 5}
                          </p>
                        </div>
                        <button
                          onClick={() => setSelectedSessionId(rq.id)}
                          className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-[10px] font-black uppercase tracking-wider shrink-0"
                        >
                          Timeline
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          disabled={actionBusy}
                          onClick={() => handleFacultyAction('approve_recheck', rq.id)}
                          className="flex-1 py-2 rounded-xl bg-[#c3f53c] hover:bg-[#d2f963] text-slate-950 font-black text-[11px] uppercase tracking-wider disabled:opacity-50"
                        >
                          Approve & Restore Access
                        </button>
                        <button
                          disabled={actionBusy}
                          onClick={() => handleFacultyAction('reject_recheck', rq.id)}
                          className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black text-[11px] uppercase tracking-wider disabled:opacity-50"
                        >
                          Reject & Finalize
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search student name, email, course, or exam..."
                  className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-slate-900 shadow-sm"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {['all', 'active', 'paused', 'blocked', 'warnings', 'review', 'confirmed'].map((f) => (
                  <button
                    key={f}
                    onClick={() => setStatusFilter(f)}
                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider font-mono border transition-colors ${
                      statusFilter === f
                        ? 'bg-[#111217] text-[#c3f53c] border-[#111217]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="py-20 text-center space-y-3 bg-white rounded-3xl border border-slate-200">
                <Loader2 className="w-8 h-8 animate-spin text-slate-900 mx-auto" />
                <p className="text-xs font-mono font-bold text-slate-500">Loading dual-camera sessions & protected evidence previews...</p>
              </div>
            ) : filteredSessions.length === 0 ? (
              <div className="bg-white border border-dashed border-slate-300 rounded-3xl p-12 text-center space-y-2">
                <Camera className="w-10 h-10 text-slate-300 mx-auto" />
                <p className="text-sm font-black text-slate-800">No Monitored Sessions Match Your Filter</p>
                <p className="text-xs text-slate-500">Clear filters or start an exam session to see live feeds & evidence here.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                {filteredSessions.map((s: any) => {
                  const badge = STATUS_BADGE[s.security_status] || STATUS_BADGE.verified;
                  const maxV = s.max_violations || 5;
                  const warnC = s.warning_count || 0;
                  const isTerm = s.status === 'terminated' || s.is_blocked;
                  const bd = s.violation_breakdown || {};
                  const lapTag = PREVIEW_TYPE_LABEL[s.laptop_preview_type];
                  const mobTag = PREVIEW_TYPE_LABEL[s.mobile_preview_type];

                  const miniBadges = [
                    bd.phone_detected > 0 && `Phone: ${bd.phone_detected}`,
                    bd.multiple_people > 0 && `People: ${bd.multiple_people}`,
                    bd.gaze_aversion > 0 && `Gaze: ${bd.gaze_aversion}`,
                    bd.identity_mismatch > 0 && `ID: ${bd.identity_mismatch}`,
                    bd.forbidden_item > 0 && `Item: ${bd.forbidden_item}`,
                    bd.tab_switch > 0 && `Tab: ${bd.tab_switch}`,
                  ].filter(Boolean) as string[];

                  return (
                    <div
                      key={s.id}
                      className={`bg-white rounded-3xl border overflow-hidden shadow-sm transition-all hover:shadow-lg flex flex-col ${
                        isTerm ? 'border-red-400 ring-1 ring-red-200' :
                        s.is_paused ? 'border-amber-400 ring-1 ring-amber-200' :
                        warnC > 0 ? 'border-orange-300' : 'border-slate-200'
                      }`}
                    >
                      {/* Dual Feeds Side-by-Side (AuthImage guarantees protected previews load!) */}
                      <div className="grid grid-cols-2 gap-0.5 bg-slate-950">
                        <div className="relative aspect-[4/3] bg-slate-900 flex items-center justify-center overflow-hidden group">
                          <AuthImage
                            src={s.laptop_frame}
                            alt={`${s.student_name} laptop`}
                            className="w-full h-full object-contain cursor-zoom-in transition-transform duration-300 group-hover:scale-105"
                            onClick={() => s.laptop_frame && setLightbox({ src: s.laptop_frame, caption: `${s.student_name} — Laptop Camera (${lapTag?.text || 'CAPTURE'})` })}
                            fallback={
                              <div className="text-center text-slate-500 p-2">
                                <Camera className="w-5 h-5 mx-auto mb-1 opacity-50" />
                                <span className="text-[9px] font-mono">Laptop Offline</span>
                              </div>
                            }
                          />
                          {s.laptop_preview_type === 'live' && s.laptop_telemetry && (
                            <DetectionOverlayCanvas
                              detections={s.laptop_telemetry.detections}
                              frameWidth={s.laptop_telemetry.frame_w}
                              frameHeight={s.laptop_telemetry.frame_h}
                              fit="contain"
                              compact={true}
                              laptopCount={Number(s.laptop_telemetry.laptop_count ?? 0)}
                              personCount={Number(s.laptop_telemetry.person_count ?? 0)}
                            />
                          )}
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[8px] font-mono font-bold text-white flex items-center gap-1">
                            <span className={`w-1.5 h-1.5 rounded-full ${s.laptop_camera_connected ? 'bg-emerald-400' : 'bg-slate-400'}`} />
                            LAPTOP
                          </span>
                          {lapTag && (
                            <span className={`absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-[8px] font-mono font-black ${lapTag.cls}`}>
                              {lapTag.text}
                            </span>
                          )}
                        </div>
                        <div className="relative aspect-[4/3] bg-slate-900 flex items-center justify-center overflow-hidden group">
                          <AuthImage
                            src={s.mobile_frame}
                            alt={`${s.student_name} mobile`}
                            className="w-full h-full object-contain cursor-zoom-in transition-transform duration-300 group-hover:scale-105"
                            onClick={() => s.mobile_frame && setLightbox({ src: s.mobile_frame, caption: `${s.student_name} — Mobile Camera (${mobTag?.text || 'CAPTURE'})` })}
                            fallback={
                              <div className="text-center text-slate-500 p-2">
                                <Smartphone className="w-5 h-5 mx-auto mb-1 opacity-50" />
                                <span className="text-[9px] font-mono">Mobile Offline</span>
                              </div>
                            }
                          />
                          {s.mobile_preview_type === 'live' && s.mobile_telemetry && (
                            <DetectionOverlayCanvas
                              detections={s.mobile_telemetry.detections}
                              frameWidth={s.mobile_telemetry.frame_w}
                              frameHeight={s.mobile_telemetry.frame_h}
                              fit="contain"
                              compact={true}
                              laptopCount={Number(s.mobile_telemetry.laptop_count ?? 0)}
                              personCount={Number(s.mobile_telemetry.person_count ?? 0)}
                            />
                          )}
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[8px] font-mono font-bold text-white flex items-center gap-1">
                            <span className={`w-1.5 h-1.5 rounded-full ${s.mobile_camera_connected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                            MOBILE
                          </span>
                          {mobTag && (
                            <span className={`absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-[8px] font-mono font-black ${mobTag.cls}`}>
                              {mobTag.text}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Card Body */}
                      <div className="p-4 space-y-3 flex-1 flex flex-col">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#111217] text-[#c3f53c] text-xs font-black font-display flex items-center justify-center shrink-0">
                              {initialsOf(s.student_name)}
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-sm font-black text-slate-900 truncate">{s.student_name}</h3>
                              <p className="text-[11px] text-slate-500 truncate">{s.exam_title}</p>
                            </div>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full border text-[9px] font-black uppercase tracking-wider shrink-0 ${
                            isTerm ? 'bg-red-600 text-white border-red-600' :
                            s.is_paused ? 'bg-amber-100 text-amber-800 border-amber-300' :
                            badge.cls
                          }`}>
                            {isTerm ? 'Blocked' : s.is_paused ? 'Paused' : s.status === 'ended' ? 'Ended' : badge.label}
                          </span>
                        </div>

                        {/* Timeframe & Integrity Pills */}
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                          <span className={`px-2 py-0.5 rounded-md flex items-center gap-1 ${s.face_verified ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                            <UserCheck className="w-3 h-3" /> {s.face_verified ? 'Face OK' : 'Pending'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md font-mono ${
                            (s.integrity_score ?? 100) >= 80 ? 'bg-emerald-50 text-emerald-700' :
                            (s.integrity_score ?? 100) >= 50 ? 'bg-amber-50 text-amber-700' : 'bg-red-50 text-red-700'
                          }`}>
                            Integrity {Math.round(s.integrity_score ?? 100)}%
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 flex items-center gap-1 font-mono">
                            <Clock className="w-3 h-3" /> {formatSecs(s.remaining_seconds)}
                          </span>
                          {s.score_percent !== null && s.score_percent !== undefined && (
                            <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-mono">
                              Score {s.score_percent}%
                            </span>
                          )}
                        </div>

                        {/* 5-Segment Violation Strike Bar */}
                        <div className="space-y-1">
                          <div className="flex justify-between text-[10px] font-mono">
                            <span className="text-slate-500">
                              {formatTime(s.session_start)} → {s.paused_at ? formatTime(s.paused_at) : s.session_end ? formatTime(s.session_end) : 'Live'}
                            </span>
                            <span className={`font-black ${warnC >= maxV ? 'text-red-600' : warnC > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                              Strikes {warnC} / {maxV}
                            </span>
                          </div>
                          <div className="grid grid-cols-5 gap-1">
                            {Array.from({ length: maxV }).map((_, idx) => (
                              <div
                                key={idx}
                                className={`h-1.5 rounded-full ${
                                  idx < warnC
                                    ? warnC >= maxV ? 'bg-red-500' : 'bg-amber-400'
                                    : 'bg-slate-200'
                                }`}
                              />
                            ))}
                          </div>
                        </div>

                        {/* Live AI Telemetry Strip (when either camera is live) */}
                        {(s.mobile_telemetry || s.laptop_telemetry) && (
                          <div className="bg-[#111217] rounded-xl p-2 space-y-1">
                            {s.mobile_telemetry && <TelemetryBadgeStrip telemetry={s.mobile_telemetry} compact={true} />}
                            {s.live_mobile_alert && (
                              <p className="text-[9.5px] font-bold text-red-300 truncate">{s.live_mobile_alert.message}</p>
                            )}
                          </div>
                        )}

                        {/* Malpractice Category Chips */}
                        {miniBadges.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {miniBadges.map((label) => (
                              <span key={label} className="px-2 py-0.5 rounded-md bg-red-50 border border-red-200 text-red-700 text-[9px] font-black font-mono">
                                {label}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Progress + Actions */}
                        <div className="mt-auto pt-2 space-y-2 border-t border-slate-100">
                          <div className="flex justify-between text-[10px] font-mono text-slate-500">
                            <span>Questions: {s.answered_count}/{s.total_questions} ({s.progress_percent}%)</span>
                            <span>{s.total_violations} total events</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => setSelectedSessionId(s.id)}
                              className="flex-1 py-2.5 rounded-xl bg-[#111217] text-white hover:bg-slate-800 text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5"
                            >
                              <Eye className="w-3.5 h-3.5 text-[#c3f53c]" /> Inspect & Timeline
                            </button>
                            {!isTerm && (
                              s.is_paused ? (
                                <button
                                  onClick={() => handleFacultyAction('resume', s.id)}
                                  className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                                  title="Resume Examination"
                                >
                                  <Play className="w-4 h-4" />
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleFacultyAction('pause', s.id)}
                                  className="p-2.5 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100"
                                  title="Pause / Block Examination"
                                >
                                  <Pause className="w-4 h-4" />
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: CONNECTED SECURITY ALERTS WITH INLINE EVIDENCE */}
        {tab === 'alerts' && (
          <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="font-black text-sm text-slate-900">Security & Malpractice Alert Stream</h2>
                <p className="text-[11px] text-slate-500">Showing {filteredAlerts.length} of {(overview.recent_alerts || []).length} recorded incidents</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={alertSearch}
                  onChange={(e) => setAlertSearch(e.target.value)}
                  placeholder="Search alerts..."
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold w-44"
                />
                <select value={alertSeverityFilter} onChange={(e) => setAlertSeverityFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white">
                  <option value="all">All Severities</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <select value={alertSourceFilter} onChange={(e) => setAlertSourceFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white">
                  <option value="all">All Cameras</option>
                  <option value="laptop">Laptop</option>
                  <option value="mobile">Mobile</option>
                  <option value="system">System</option>
                </select>
                <select value={alertDecisionFilter} onChange={(e) => setAlertDecisionFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white">
                  <option value="all">All Decisions</option>
                  <option value="pending">Pending</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="dismissed">Dismissed</option>
                  <option value="needs_followup">Follow-up</option>
                </select>
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {filteredAlerts.length === 0 ? (
                <div className="p-12 text-center text-xs text-slate-400">No security alerts match your filters.</div>
              ) : (
                filteredAlerts.map((a: any) => (
                  <div key={a.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors">
                    <div className="flex items-start gap-3.5 min-w-0">
                      {/* Inline Protected Evidence Thumbnail */}
                      {a.evidence_url ? (
                        <div className="relative w-24 h-16 rounded-xl overflow-hidden bg-slate-900 border border-slate-200 shrink-0 group cursor-zoom-in">
                          <AuthImage
                            src={a.evidence_url}
                            alt={a.violation_type_display}
                            className="w-full h-full object-cover"
                            onClick={() => setLightbox({ src: a.evidence_url, caption: `${a.student_name} • ${a.violation_type_display} (${formatDateTime(a.detected_at)})` })}
                            fallback={<div className="w-full h-full flex items-center justify-center text-slate-500 text-[9px] font-mono">No Img</div>}
                          />
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                            <Maximize2 className="w-4 h-4" />
                          </div>
                        </div>
                      ) : (
                        <div className="w-24 h-16 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-400">
                          <AlertTriangle className="w-5 h-5" />
                        </div>
                      )}
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase font-mono ${
                            a.severity === 'high' ? 'bg-red-100 text-red-700' : a.severity === 'medium' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                          }`}>
                            {a.severity}
                          </span>
                          <span className="text-xs font-black text-slate-900">{a.violation_type_display}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[9px] font-mono font-bold text-slate-600 uppercase">{a.camera_source}</span>
                          {typeof a.confidence === 'number' && (
                            <span className="text-[10px] font-mono text-slate-500">{Math.round(a.confidence * 100)}% conf.</span>
                          )}
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                            a.review_decision === 'confirmed' ? 'bg-red-50 text-red-700' :
                            a.review_decision === 'dismissed' ? 'bg-emerald-50 text-emerald-700' :
                            'bg-slate-100 text-slate-500'
                          }`}>
                            {a.review_decision}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600">
                          <strong className="text-slate-900">{a.student_name}</strong> • {a.exam_title} — {a.description}
                        </p>
                        <p className="text-[10px] font-mono text-slate-400">
                          {formatDateTime(a.detected_at)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {a.session_id && (
                        <button
                          onClick={() => setSelectedSessionId(a.session_id)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-[10px] font-black text-slate-800 hover:bg-slate-100 flex items-center gap-1"
                        >
                          <Eye className="w-3 h-3" /> Session
                        </button>
                      )}
                      <button
                        onClick={() => handleViolationDecision(a.id, 'dismissed')}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold hover:bg-emerald-100"
                      >
                        Dismiss
                      </button>
                      <button
                        onClick={() => handleViolationDecision(a.id, 'confirmed')}
                        className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-[10px] font-bold hover:bg-red-700"
                      >
                        Confirm
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 3: POLICIES & 5-STRIKE AUTO-SUBMIT */}
        {tab === 'policy' && policy && (
          <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-lg font-black font-display">Security Policy & Auto-Block Configuration</h2>
                <p className="text-xs text-slate-500">
                  Applies to {selectedExamId ? `exam #${selectedExamId}` : 'global default for all exams'}. When violations hit the suspension limit (default <strong>5/5</strong>), exams auto-block and auto-submit.
                </p>
              </div>
              <span className="px-3 py-1.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-[10px] font-black uppercase font-mono shrink-0">
                Limit: {policy.suspension_threshold || 5} Strikes
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              <NumberField label="Warning Pop-Up Threshold" value={policy.warning_threshold} onChange={(v) => setPolicy({ ...policy, warning_threshold: v })} />
              <NumberField label="Auto-Block & Submit Limit (5 Strikes)" value={policy.suspension_threshold} onChange={(v) => setPolicy({ ...policy, suspension_threshold: v })} />
              <NumberField label="Absence Grace Period (s)" value={policy.absence_grace_seconds} onChange={(v) => setPolicy({ ...policy, absence_grace_seconds: v })} />
              <NumberField label="Mobile Disconnect Grace (s)" value={policy.mobile_disconnect_grace_seconds} onChange={(v) => setPolicy({ ...policy, mobile_disconnect_grace_seconds: v })} />
              <NumberField label="Periodic Face Check Interval (s)" value={policy.periodic_face_check_seconds} onChange={(v) => setPolicy({ ...policy, periodic_face_check_seconds: v })} />
              <NumberField label="Data Retention Period (days)" value={policy.data_retention_days} onChange={(v) => setPolicy({ ...policy, data_retention_days: v })} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {[
                ['require_mobile_camera', 'Require Mobile Camera Pairing'],
                ['require_device_verification', 'Require Laptop Device Scan'],
                ['require_face_verification', 'Require Face Identity Verification'],
                ['auto_pause_on_critical', 'Auto-Block on Critical Event'],
                ['auto_terminate_enabled', 'Auto-Submit at Violation Limit (5/5)'],
                ['allow_evidence_snapshots', 'Capture Evidence Snapshots'],
              ].map(([key, label]) => (
                <label key={key} className="flex items-center gap-2.5 p-3.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={Boolean(policy[key])}
                    onChange={(e) => setPolicy({ ...policy, [key]: e.target.checked })}
                    className="w-4 h-4 accent-slate-900"
                  />
                  <span className="font-bold text-slate-800">{label}</span>
                </label>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={handleCleanup}
                  className="px-4 py-2.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Run Retention Cleanup
                </button>
                {cleanupResult && <span className="text-[11px] font-mono text-slate-600">{cleanupResult}</span>}
              </div>
              <button
                onClick={handleSavePolicy}
                disabled={policySaving}
                className="px-6 py-2.5 rounded-xl bg-[#111217] text-[#c3f53c] text-xs font-black uppercase tracking-wider flex items-center gap-2 hover:bg-slate-800"
              >
                {policySaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Save Policy
              </button>
            </div>
          </div>
        )}

        {/* TAB 4: AUDIT LOGS */}
        {tab === 'audit' && (
          <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-black text-sm text-slate-900">Immutable Security Audit Trail</h2>
                <p className="text-[11px] text-slate-500">Every pause, block, auto-termination, QR generation, and faculty action</p>
              </div>
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filter actions or actors..."
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold w-56"
              />
            </div>
            <div className="overflow-x-auto">
              {auditLoading ? (
                <div className="p-12 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-slate-700" /></div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] font-mono uppercase text-slate-500 border-b border-slate-100">
                    <tr>
                      <th className="p-3.5">Timestamp</th>
                      <th className="p-3.5">Action</th>
                      <th className="p-3.5">Actor</th>
                      <th className="p-3.5">Resource</th>
                      <th className="p-3.5">IP</th>
                      <th className="p-3.5 text-right">Link</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAudits.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="p-3.5 font-mono text-[11px] text-slate-500">{formatDateTime(log.timestamp)}</td>
                        <td className="p-3.5">
                          <span className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-black ${
                            /terminate|block|pause/.test(log.action) ? 'bg-red-50 text-red-700' :
                            /resume|clear|enroll/.test(log.action) ? 'bg-emerald-50 text-emerald-700' :
                            'bg-slate-100 text-slate-700'
                          }`}>
                            {log.action}
                          </span>
                        </td>
                        <td className="p-3.5 font-bold text-slate-700">{log.actor_name}</td>
                        <td className="p-3.5 font-mono text-[11px] text-slate-500">{log.resource_type} {log.resource_id && `#${log.resource_id}`}</td>
                        <td className="p-3.5 font-mono text-[11px] text-slate-400">{log.ip_address || '—'}</td>
                        <td className="p-3.5 text-right">
                          {log.session && (
                            <button
                              onClick={() => setSelectedSessionId(log.session)}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-black text-slate-700"
                            >
                              Session #{log.session}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {filteredAudits.length === 0 && (
                      <tr><td colSpan={6} className="p-10 text-center text-slate-400">No audit logs found.</td></tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>

      {/* CONNECTED SESSION INSPECTION & CONTROL DRAWER */}
      {selectedSessionId && (
        <div className="fixed inset-0 z-[150] bg-slate-950/75 backdrop-blur-sm flex justify-end" onClick={() => setSelectedSessionId(null)}>
          <div
            className="w-full max-w-3xl bg-white h-full overflow-y-auto p-6 space-y-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#111217] text-[#c3f53c] font-black font-display flex items-center justify-center shrink-0">
                  {initialsOf(sessionDetail?.student_name || selectedSessionCard?.student_name)}
                </div>
                <div>
                  <p className="text-[10px] font-mono font-black uppercase tracking-widest text-slate-400">
                    Session #{selectedSessionId} • Strikes {sessionDetail?.warning_count ?? selectedSessionCard?.warning_count ?? 0}/{selectedSessionCard?.max_violations ?? 5}
                  </p>
                  <h2 className="text-xl font-black font-display text-slate-900">
                    {sessionDetail?.student_name || selectedSessionCard?.student_name || 'Loading...'}
                  </h2>
                  <p className="text-xs text-slate-500">{sessionDetail?.exam_title || selectedSessionCard?.exam_title}</p>
                </div>
              </div>
              <button onClick={() => setSelectedSessionId(null)} className="p-2 rounded-xl hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailLoading || !sessionDetail ? (
              <div className="py-16 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto text-slate-800" /></div>
            ) : (
              <>
                {/* Connected Dual-Cam Preview Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="relative aspect-[4/3] rounded-2xl overflow-hidden bg-slate-900 border border-slate-200">
                    <AuthImage
                      src={selectedSessionCard?.laptop_frame}
                      alt="Laptop preview"
                      className="w-full h-full object-contain cursor-zoom-in"
                      onClick={() => selectedSessionCard?.laptop_frame && setLightbox({ src: selectedSessionCard.laptop_frame, caption: 'Laptop Camera Snapshot' })}
                      fallback={<div className="w-full h-full flex items-center justify-center text-slate-500 text-xs font-mono">No Laptop Snapshot</div>}
                    />
                    {selectedSessionCard?.laptop_preview_type === 'live' && selectedSessionCard?.laptop_telemetry && (
                      <DetectionOverlayCanvas
                        detections={selectedSessionCard.laptop_telemetry.detections}
                        frameWidth={selectedSessionCard.laptop_telemetry.frame_w}
                        frameHeight={selectedSessionCard.laptop_telemetry.frame_h}
                        fit="contain"
                        showCoords={true}
                        laptopCount={Number(selectedSessionCard.laptop_telemetry.laptop_count ?? 0)}
                        personCount={Number(selectedSessionCard.laptop_telemetry.person_count ?? 0)}
                      />
                    )}
                    <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono font-bold">
                      LAPTOP • {selectedSessionCard?.laptop_preview_type?.toUpperCase() || 'OFFLINE'}
                    </span>
                  </div>
                  <div className="relative aspect-[4/3] rounded-2xl overflow-hidden bg-slate-900 border border-slate-200">
                    <AuthImage
                      src={selectedSessionCard?.mobile_frame}
                      alt="Mobile preview"
                      className="w-full h-full object-contain cursor-zoom-in"
                      onClick={() => selectedSessionCard?.mobile_frame && setLightbox({ src: selectedSessionCard.mobile_frame, caption: 'Mobile Camera Snapshot' })}
                      fallback={<div className="w-full h-full flex items-center justify-center text-slate-500 text-xs font-mono">No Mobile Snapshot</div>}
                    />
                    {selectedSessionCard?.mobile_preview_type === 'live' && selectedSessionCard?.mobile_telemetry && (
                      <DetectionOverlayCanvas
                        detections={selectedSessionCard.mobile_telemetry.detections}
                        frameWidth={selectedSessionCard.mobile_telemetry.frame_w}
                        frameHeight={selectedSessionCard.mobile_telemetry.frame_h}
                        fit="contain"
                        showCoords={true}
                        laptopCount={Number(selectedSessionCard.mobile_telemetry.laptop_count ?? 0)}
                        personCount={Number(selectedSessionCard.mobile_telemetry.person_count ?? 0)}
                      />
                    )}
                    <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/75 text-white text-[9px] font-mono font-bold">
                      MOBILE • {selectedSessionCard?.mobile_preview_type?.toUpperCase() || 'OFFLINE'}
                    </span>
                  </div>
                </div>

                {/* Time Frame Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <p className="text-[9px] font-mono uppercase text-slate-400">Started</p>
                    <p className="font-mono font-black text-slate-900 mt-0.5">{formatTime(sessionDetail.session_start)}</p>
                  </div>
                  <div className="rounded-xl bg-red-50/60 border border-red-200 p-3">
                    <p className="text-[9px] font-mono uppercase text-red-500">Blocked / Paused</p>
                    <p className="font-mono font-black text-red-700 mt-0.5">{formatTime(sessionDetail.paused_at)}</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <p className="text-[9px] font-mono uppercase text-slate-400">Ended</p>
                    <p className="font-mono font-black text-slate-900 mt-0.5">{formatTime(sessionDetail.session_end)}</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <p className="text-[9px] font-mono uppercase text-slate-400">Integrity</p>
                    <p className="font-mono font-black text-slate-900 mt-0.5">{Math.round(sessionDetail.integrity_score ?? 100)}%</p>
                  </div>
                </div>

                {/* Recheck Banner inside Drawer */}
                {(sessionDetail.recheck_status === 'pending' || selectedSessionCard?.recheck_status === 'pending') && (
                  <div className="rounded-2xl bg-indigo-50 border-2 border-indigo-300 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-[10px] font-mono font-black uppercase tracking-wider text-indigo-700">
                        Student Requested Admin Recheck • {formatTime(sessionDetail.recheck_requested_at)}
                      </p>
                      <p className="text-xs font-bold text-indigo-950">
                        &ldquo;{sessionDetail.recheck_reason || 'Please review the captured timeline.'}&rdquo;
                      </p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        disabled={actionBusy}
                        onClick={() => handleFacultyAction('approve_recheck', selectedSessionId)}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black uppercase tracking-wider"
                      >
                        Approve & Restore
                      </button>
                      <button
                        disabled={actionBusy}
                        onClick={() => handleFacultyAction('reject_recheck', selectedSessionId)}
                        className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-[11px] font-black uppercase tracking-wider"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                )}

                {/* Action Controls */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button disabled={actionBusy} onClick={() => handleFacultyAction('pause', selectedSessionId)} className="py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[11px] font-black flex items-center justify-center gap-1.5">
                    <Pause className="w-3.5 h-3.5" /> Pause
                  </button>
                  <button disabled={actionBusy} onClick={() => handleFacultyAction('resume', selectedSessionId)} className="py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-black flex items-center justify-center gap-1.5">
                    <Play className="w-3.5 h-3.5" /> Resume
                  </button>
                  <button disabled={actionBusy} onClick={() => handleFacultyAction('reverify', selectedSessionId)} className="py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[11px] font-black flex items-center justify-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5" /> Re-Verify
                  </button>
                  <button disabled={actionBusy} onClick={() => handleFacultyAction('terminate', selectedSessionId)} className="py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-[11px] font-black flex items-center justify-center gap-1.5">
                    <Ban className="w-3.5 h-3.5" /> Terminate
                  </button>
                </div>

                {/* Faculty Review & Remarks */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900">Faculty Review & Official Remarks</span>
                    <select
                      value={reviewStatusInput}
                      onChange={(e) => setReviewStatusInput(e.target.value)}
                      className="text-xs font-bold border border-slate-300 rounded-lg px-2.5 py-1 bg-white"
                    >
                      <option value="pending">Pending</option>
                      <option value="cleared">Cleared / Verified</option>
                      <option value="flagged">Requires Faculty Review</option>
                      <option value="confirmed_violation">Confirmed Security Violation</option>
                    </select>
                  </div>
                  <textarea
                    value={facultyRemarks}
                    onChange={(e) => setFacultyRemarks(e.target.value)}
                    rows={2}
                    placeholder="Add remarks or justification for pause/resume/review..."
                    className="w-full rounded-xl border border-slate-200 p-3 text-xs focus:outline-none focus:border-slate-900 bg-white"
                  />
                  <button
                    disabled={actionBusy}
                    onClick={() => handleFacultyAction('save_review', selectedSessionId)}
                    className="px-4 py-2 rounded-xl bg-[#111217] text-[#c3f53c] text-xs font-black uppercase tracking-wider"
                  >
                    Save Faculty Review
                  </button>
                </div>

                {/* CHRONOLOGICAL DUAL-CAMERA PROOF TIMELINE */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-black uppercase tracking-wider font-mono text-slate-600">
                      Chronological Proof Timeline ({sessionTimeline.length})
                    </h3>
                    <div className="flex flex-wrap gap-1">
                      {([
                        ['all', 'All'],
                        ['laptop', 'Laptop Cam'],
                        ['mobile', 'Mobile Cam'],
                        ['face', 'Face Checks'],
                        ['recheck', 'Rechecks'],
                      ] as const).map(([key, label]) => (
                        <button
                          key={key}
                          onClick={() => setTimelineFilter(key)}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase font-mono border transition-colors ${
                            timelineFilter === key
                              ? 'bg-[#111217] text-[#c3f53c] border-[#111217]'
                              : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {(() => {
                    const filtered = sessionTimeline.filter((item) => {
                      if (timelineFilter === 'all') return true;
                      if (timelineFilter === 'laptop') return item.camera_source === 'laptop';
                      if (timelineFilter === 'mobile') return item.camera_source === 'mobile';
                      if (timelineFilter === 'face') return item.event_kind === 'face_check' || item.event_kind === 'reference_face';
                      if (timelineFilter === 'recheck') return item.event_kind === 'recheck_requested' || item.event_kind === 'recheck_reviewed';
                      return true;
                    });
                    if (filtered.length === 0) {
                      return (
                        <div className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-400">
                          No timeline captures for this filter.
                        </div>
                      );
                    }
                    return (
                      <div className="space-y-2.5 border-l-2 border-slate-200 pl-4 ml-1.5">
                        {filtered.map((item) => (
                          <div key={item.id} className="relative bg-white border border-slate-200 rounded-2xl p-3 flex items-start gap-3 shadow-sm">
                            <span className={`w-3 h-3 rounded-full absolute -left-[23px] top-4 border-2 border-white ${
                              item.severity === 'high' ? 'bg-red-500' :
                              item.severity === 'medium' ? 'bg-amber-400' :
                              item.event_kind === 'reference_face' ? 'bg-indigo-500' :
                              'bg-emerald-500'
                            }`} />
                            {item.image_url ? (
                              <AuthImage
                                src={item.image_url}
                                alt={item.title}
                                className="w-24 h-18 sm:w-28 sm:h-20 rounded-xl object-cover border border-slate-200 shrink-0 cursor-zoom-in"
                                onClick={() => setLightbox({
                                  src: item.image_url,
                                  caption: `[${String(item.camera_source || '').toUpperCase()}] ${item.title} • ${formatDateTime(item.timestamp)} (+${formatSecs(item.elapsed_seconds)})`,
                                })}
                                fallback={<div className="w-24 h-18 rounded-xl bg-slate-100 shrink-0" />}
                              />
                            ) : (
                              <div className="w-24 h-16 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0 text-slate-400 text-[9px] font-mono text-center px-1">
                                {item.event_kind.includes('recheck') ? 'RECHECK' : 'NO PHOTO'}
                              </div>
                            )}
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase font-mono ${
                                    item.camera_source === 'mobile'
                                      ? 'bg-purple-100 text-purple-800'
                                      : item.camera_source === 'system'
                                        ? 'bg-indigo-100 text-indigo-800'
                                        : 'bg-slate-900 text-[#c3f53c]'
                                  }`}>
                                    {item.camera_source}
                                  </span>
                                  <span className="text-xs font-black text-slate-900">{item.title}</span>
                                  {typeof item.confidence === 'number' && (
                                    <span className="text-[9px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                                      {Math.round(item.confidence * 100)}% conf.
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] font-mono text-slate-500 shrink-0">
                                  {formatTime(item.timestamp)} • +{formatSecs(item.elapsed_seconds)}
                                </span>
                              </div>
                              {item.description && (
                                <p className="text-[11px] text-slate-600 leading-snug">{item.description}</p>
                              )}
                              {item.violation_id && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                  <button onClick={() => handleViolationDecision(item.violation_id, 'dismissed')} className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold">Dismiss</button>
                                  <button onClick={() => handleViolationDecision(item.violation_id, 'needs_followup')} className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-bold">Follow-up</button>
                                  <button onClick={() => handleViolationDecision(item.violation_id, 'confirmed')} className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold">Confirm</button>
                                  <span className="ml-auto text-[9px] font-mono uppercase text-slate-400">Review: {item.review_decision}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                {/* Incidents with Inline AuthImage Previews */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-black uppercase tracking-wider font-mono text-slate-500">
                    Recorded Violations & Malpractices ({sessionDetail.violations?.length || 0})
                  </h3>
                  {(sessionDetail.violations || []).length === 0 ? (
                    <div className="rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                      No violations recorded for this session.
                    </div>
                  ) : (
                    (sessionDetail.violations || []).map((v: any) => (
                      <div key={v.id} className="border border-slate-200 rounded-2xl p-3 flex items-start gap-3">
                        {v.evidence_url ? (
                          <AuthImage
                            src={v.evidence_url}
                            alt={v.violation_type_display}
                            className="w-24 h-16 rounded-xl object-cover border border-slate-200 shrink-0 cursor-zoom-in"
                            onClick={() => setLightbox({ src: v.evidence_url, caption: `${v.violation_type_display} — ${formatDateTime(v.detected_at)}` })}
                            fallback={<div className="w-24 h-16 rounded-xl bg-slate-100 shrink-0" />}
                          />
                        ) : (
                          <div className="w-24 h-16 rounded-xl bg-slate-100 flex items-center justify-center shrink-0 text-slate-400">
                            <AlertTriangle className="w-4 h-4" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                                v.severity === 'high' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'
                              }`}>{v.severity}</span>
                              <span className="text-xs font-black text-slate-900">{v.violation_type_display}</span>
                              <span className="text-[9px] font-mono text-slate-500 uppercase">[{v.camera_source}]</span>
                            </div>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">{formatTime(v.detected_at)}</span>
                          </div>
                          <p className="text-[11px] text-slate-600">{v.description}</p>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button onClick={() => handleViolationDecision(v.id, 'dismissed')} className="px-2.5 py-1 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold">Dismiss</button>
                            <button onClick={() => handleViolationDecision(v.id, 'needs_followup')} className="px-2.5 py-1 rounded bg-amber-50 text-amber-800 text-[10px] font-bold">Follow-up</button>
                            <button onClick={() => handleViolationDecision(v.id, 'confirmed')} className="px-2.5 py-1 rounded bg-red-600 text-white text-[10px] font-bold">Confirm</button>
                            <span className="ml-auto text-[9px] font-mono uppercase text-slate-400">Status: {v.review_decision}</span>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Face Verification History with Snapshot Previews */}
                {(sessionDetail.face_verifications || []).length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-black uppercase tracking-wider font-mono text-slate-500">
                      Face Verification History ({sessionDetail.face_verifications.length})
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {sessionDetail.face_verifications.slice(0, 8).map((fv: any) => (
                        <div key={fv.id} className="border border-slate-200 rounded-xl p-2.5 flex items-center gap-2.5 text-[11px]">
                          {fv.snapshot_url ? (
                            <AuthImage
                              src={fv.snapshot_url}
                              alt="Face verification"
                              className="w-12 h-10 rounded-lg object-cover border border-slate-200 shrink-0 cursor-zoom-in"
                              onClick={() => setLightbox({ src: fv.snapshot_url, caption: `Face Check: ${fv.result}` })}
                            />
                          ) : (
                            <div className="w-12 h-10 rounded-lg bg-slate-100 flex items-center justify-center shrink-0 text-slate-400">
                              <UserCheck className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className={`font-black uppercase text-[10px] ${
                              fv.result === 'match' ? 'text-emerald-700' : fv.result === 'mismatch' ? 'text-red-700' : 'text-amber-700'
                            }`}>{fv.result} • {fv.verification_phase}</p>
                            <p className="text-[10px] text-slate-500 truncate font-mono">{formatTime(fv.timestamp)} • {Math.round((fv.confidence || 0) * 100)}%</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Connection History */}
                <div className="space-y-2">
                  <h3 className="text-xs font-black uppercase tracking-wider font-mono text-slate-500">
                    Camera Connection History ({sessionDetail.camera_events?.length || 0})
                  </h3>
                  <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                    {(sessionDetail.camera_events || []).map((ev: any) => (
                      <div key={ev.id} className="p-2.5 text-[11px] flex items-center justify-between gap-2">
                        <span className="truncate"><strong className="uppercase">{ev.camera_source}</strong> • {ev.event_type} — {ev.details}</span>
                        <span className="font-mono text-slate-400 shrink-0">{formatTime(ev.timestamp)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Protected Evidence Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[220] bg-black/92 backdrop-blur-sm flex flex-col items-center justify-center p-6 gap-3"
          onClick={() => setLightbox(null)}
        >
          <button className="absolute top-6 right-6 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white">
            <X className="w-6 h-6" />
          </button>
          <AuthImage src={lightbox.src} alt="Evidence Snapshot" className="max-w-4xl max-h-[82vh] rounded-2xl shadow-2xl border border-white/15" />
          {lightbox.caption && (
            <p className="text-xs font-mono text-slate-300 bg-black/60 px-4 py-1.5 rounded-full">{lightbox.caption}</p>
          )}
        </div>
      )}
    </DashboardLayout>
  );
};

const KpiCard: React.FC<{ label: string; value: number; icon: React.FC<any>; tone: string; active?: boolean; onClick?: () => void }> = ({
  label,
  value,
  icon: Icon,
  tone,
  active,
  onClick,
}) => {
  const toneCls: Record<string, string> = {
    indigo: 'bg-indigo-50 text-indigo-700',
    slate: 'bg-slate-100 text-slate-700',
    emerald: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
    orange: 'bg-orange-50 text-orange-700',
    red: 'bg-red-50 text-red-700',
  };
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left bg-white border rounded-2xl p-4 flex items-center gap-3 shadow-sm transition-all hover:shadow-md hover:-translate-y-0.5 ${
        active ? 'border-[#111217] ring-2 ring-[#c3f53c]/70' : 'border-slate-200'
      }`}
    >
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${toneCls[tone] || toneCls.slate}`}>
        <Icon className="w-5 h-5" />
      </div>
      <div className="min-w-0">
        <p className="text-2xl font-black text-slate-900 leading-none">{value}</p>
        <p className="text-[10px] font-bold text-slate-500 mt-1 truncate">{label}</p>
      </div>
    </button>
  );
};

const NumberField: React.FC<{ label: string; value: number; onChange: (val: number) => void }> = ({ label, value, onChange }) => (
  <label className="block space-y-1">
    <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 font-mono">{label}</span>
    <input
      type="number"
      value={value ?? 0}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full px-3 py-2.5 rounded-xl border border-slate-200 font-mono font-bold text-slate-900 focus:outline-none focus:border-slate-900"
    />
  </label>
);
