import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Camera,
  CheckCircle2,
  Download,
  Hourglass,
  Loader2,
  MonitorPlay,
  MoreHorizontal,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import { AuthImage } from '../components/Proctoring/AuthImage';
import { DetectionOverlayCanvas } from '../components/Proctoring/DetectionOverlayCanvas';
import {
  Button,
  EmptyState,
  KpiFooterCard,
  PageSkeleton,
  ShellCard,
  StatusBadge,
} from '../components/ui';
import { User } from '../types';
import { useAuth } from '../services/authContext';
import { examsAPI, proctoringAPI } from '../services/apiService';
import { toAppRole } from '../services/roles';

interface FacultyDashboardProps {
  onNavigate: (path: string) => void;
}

const CAP_TONES = [
  { cap: 'bg-qg-lavender-soft text-qg-lavender-ink', dot: 'bg-qg-lavender' },
  { cap: 'bg-qg-amber-soft text-qg-amber-ink', dot: 'bg-qg-amber' },
  { cap: 'bg-qg-mint-soft text-qg-mint-ink', dot: 'bg-qg-mint' },
];

const SITE_BADGE_TONES = [
  'bg-qg-lavender-tint text-qg-lavender-ink border-qg-lavender-soft',
  'bg-qg-sky-tint text-qg-sky-ink border-qg-sky-soft',
  'bg-qg-amber-tint text-qg-amber-ink border-qg-amber-soft',
  'bg-qg-mint-tint text-qg-mint-ink border-qg-mint-soft',
];

/**
 * Image-3 inspired Admin / Faculty Overview Command Center.
 * 100% real backend data from examsAPI.getDashboardStats() + proctoringAPI.getFacultyOverview().
 */
export const FacultyDashboardScreen: React.FC<FacultyDashboardProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [dashStats, setDashStats] = useState<any>({});
  const [overview, setOverview] = useState<any>({
    analytics: {},
    exams: [],
    sessions: [],
    recent_alerts: [],
    recheck_queue: [],
  });

  const facultyUser: User = {
    id: String(authUser?.id || ''),
    name: authUser
      ? `${authUser.first_name || ''} ${authUser.last_name || ''}`.trim() || authUser.username
      : 'Faculty',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  useEffect(() => {
    const load = async () => {
      setIsLoading(true);
      try {
        const [dRes, oRes] = await Promise.allSettled([
          examsAPI.getDashboardStats(),
          proctoringAPI.getFacultyOverview(),
        ]);
        if (dRes.status === 'fulfilled' && dRes.value) setDashStats(dRes.value);
        if (oRes.status === 'fulfilled' && oRes.value) setOverview(oRes.value);
      } finally {
        setIsLoading(false);
      }
    };
    load();
  }, []);

  const derived = useMemo(() => {
    const sessions: any[] = Array.isArray(overview.sessions) ? overview.sessions : [];
    const alerts: any[] = Array.isArray(overview.recent_alerts) ? overview.recent_alerts : [];
    const exams: any[] = Array.isArray(overview.exams) ? overview.exams : [];
    const upcoming: any[] = Array.isArray(dashStats.upcoming_exams) ? dashStats.upcoming_exams : [];

    // Camera counts from real dual-cam sessions (2 cameras per monitored student session)
    const totalCameras = sessions.length * 2;
    const onlineCameras = sessions.reduce(
      (sum, s) =>
        sum + (s.laptop_camera_connected ? 1 : 0) + (s.mobile_camera_connected ? 1 : 0),
      0
    );
    const offlineCameras = Math.max(0, totalCameras - onlineCameras);
    const cameraPct =
      totalCameras > 0 ? Math.round((onlineCameras / totalCameras) * 1000) / 10 : 0;

    // Alert review breakdown from real recorded alerts
    const pendingAlerts = alerts.filter((a) => a.review_decision === 'pending' || !a.review_decision);
    const highPending = pendingAlerts.filter((a) => a.severity === 'high').length;
    const medPending = pendingAlerts.filter((a) => a.severity === 'medium').length;
    const handledAlerts = Math.max(0, alerts.length - pendingAlerts.length);
    const handledPct =
      alerts.length > 0 ? Math.round((handledAlerts / alerts.length) * 1000) / 10 : 0;

    // Active vs scheduled exam counts
    const activeExamCount = Number(
      overview.analytics?.active_examinations ?? dashStats.active_exams ?? 0
    );
    const totalExamCount = Math.max(exams.length, upcoming.length, activeExamCount);
    const scheduledCount = Math.max(0, totalExamCount - activeExamCount);

    // Site/Exam status rows
    const sourceExams = exams.length > 0 ? exams : upcoming;
    const examRows = sourceExams.slice(0, 5).map((ex: any) => {
      const exSessions = sessions.filter(
        (s) => String(s.exam_id ?? s.exam) === String(ex.id) || s.exam_title === ex.title
      );
      const exTotalCams = exSessions.length * 2;
      const exOnlineCams = exSessions.reduce(
        (sum, s) =>
          sum + (s.laptop_camera_connected ? 1 : 0) + (s.mobile_camera_connected ? 1 : 0),
        0
      );
      const exAlerts = pendingAlerts.filter(
        (a) => String(a.exam_id ?? '') === String(ex.id) || a.exam_title === ex.title
      ).length;
      const isLive = exSessions.some((s) => s.status === 'active' || s.status === 'resumed');
      const isPaused = !isLive && exSessions.some((s) => s.is_paused && s.status !== 'terminated');
      return {
        id: ex.id,
        title: ex.title || 'Untitled exam',
        camsOnline: exOnlineCams,
        camsTotal: exTotalCams,
        status: isLive ? 'Live' : isPaused ? 'Paused' : ex.status === 'published' ? 'Scheduled' : ex.status || 'Draft',
        openAlerts: exAlerts,
      };
    });

    return {
      sessions,
      alerts,
      pendingAlerts,
      highPending,
      medPending,
      handledAlerts,
      handledPct,
      totalCameras,
      onlineCameras,
      offlineCameras,
      cameraPct,
      activeExamCount,
      scheduledCount,
      examRows,
      avgScore: Number(dashStats.class_average || 0),
    };
  }, [overview, dashStats]);

  const handleExportReport = () => {
    const payload = {
      exported_at: new Date().toISOString(),
      analytics: overview.analytics || {},
      dashboard_stats: dashStats,
      sessions_count: derived.sessions.length,
      open_alerts: derived.pendingAlerts.length,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `eduai-guardian-overview-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (isLoading) {
    return (
      <DashboardLayout currentUser={facultyUser} currentPath="/faculty-dashboard" onNavigate={onNavigate}>
        <PageSkeleton />
      </DashboardLayout>
    );
  }

  const feedCards = derived.sessions.slice(0, 3);
  const priorityAlerts = (derived.pendingAlerts.length > 0 ? derived.pendingAlerts : derived.alerts).slice(0, 3);

  return (
    <DashboardLayout currentUser={facultyUser} currentPath="/faculty-dashboard" onNavigate={onNavigate}>
      <div className="flex flex-col gap-5 pb-8">
        {/* Image-3 Header row: title + 1-line summary + 2 right actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight leading-tight">
              Overview
            </h1>
            <p className="text-[13px] text-qg-muted mt-0.5">
              {derived.activeExamCount} active {derived.activeExamCount === 1 ? 'exam' : 'exams'} ·{' '}
              {derived.pendingAlerts.length} {derived.pendingAlerts.length === 1 ? 'alert needs' : 'alerts need'} review
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              className="h-9"
              leftIcon={<Download className="w-3.5 h-3.5" />}
              onClick={handleExportReport}
            >
              Export report
            </Button>
            <Button
              variant="accent"
              size="sm"
              className="h-9"
              leftIcon={<MonitorPlay className="w-3.5 h-3.5" />}
              onClick={() => onNavigate('/ai-proctoring')}
            >
              Open monitoring
            </Button>
          </div>
        </div>

        {/* Image-3 4 KPI cards with bottom footer strips */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiFooterCard
            icon={ShieldCheck}
            tone="sky"
            value={derived.activeExamCount}
            label="Active exams"
            onClick={() => onNavigate('/faculty-exams')}
            footerLeft={
              <>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-qg-mint" />
                  {derived.activeExamCount} Live
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-qg-sky" />
                  {derived.scheduledCount} Scheduled
                </span>
              </>
            }
          />
          <KpiFooterCard
            icon={Camera}
            tone="amber"
            value={derived.totalCameras > 0 ? `${derived.onlineCameras} / ${derived.totalCameras}` : '0'}
            label="Cameras online"
            onClick={() => onNavigate('/ai-proctoring')}
            footerLeft={
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-qg-amber" />
                {derived.offlineCameras} Offline
              </span>
            }
            footerRight={
              <span className="text-qg-lavender-ink font-medium inline-flex items-center gap-0.5">
                View <ArrowRight className="w-3 h-3" />
              </span>
            }
          />
          <KpiFooterCard
            icon={Bell}
            tone="lavender"
            value={derived.pendingAlerts.length}
            label="Alerts awaiting review"
            onClick={() => onNavigate('/ai-proctoring')}
            footerLeft={
              <>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-qg-peach" />
                  {derived.highPending} High
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-qg-amber" />
                  {derived.medPending} Medium
                </span>
              </>
            }
          />
          <KpiFooterCard
            icon={TrendingUp}
            tone="mint"
            value={derived.avgScore > 0 ? `${Math.round(derived.avgScore)}%` : '—'}
            label="Average score"
            onClick={() => onNavigate('/faculty-analytics')}
            footerLeft={<span>{Number(dashStats.total_students || 0)} enrolled students</span>}
            footerRight={<span>Live</span>}
          />
        </div>

        {/* Hero Row (8 / 4): Live camera feeds + Priority alerts */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <ShellCard
            className="lg:col-span-8"
            title="Live camera feeds"
            action={
              <button
                type="button"
                onClick={() => onNavigate('/ai-proctoring')}
                aria-label="Open all live feeds"
                className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-qg-muted hover:bg-qg-mutedSurface hover:text-qg-ink cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            }
          >
            {feedCards.length === 0 ? (
              <EmptyState
                icon={Camera}
                title="No active camera sessions"
                description="Live laptop and mobile camera streams appear here when students enter a proctored exam."
                compact
                action={
                  <Button variant="secondary" size="sm" onClick={() => onNavigate('/faculty-exams/create')}>
                    Create exam
                  </Button>
                }
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                {feedCards.map((s: any, idx: number) => {
                  const tone = CAP_TONES[idx % CAP_TONES.length];
                  const frameSrc = s.mobile_frame || s.laptop_frame;
                  const isLive = s.mobile_preview_type === 'live' || s.laptop_preview_type === 'live';
                  const tel = s.mobile_frame ? s.mobile_telemetry : s.laptop_telemetry;
                  const isBlocked = s.status === 'terminated' || s.is_blocked;
                  const statusLabel = isBlocked
                    ? 'Session blocked'
                    : s.is_paused
                      ? 'Paused for review'
                      : (s.warning_count || 0) > 0
                        ? `${s.warning_count} warning${s.warning_count === 1 ? '' : 's'}`
                        : 'Normal activity';
                  const statusCls = isBlocked
                    ? 'text-qg-peach-ink'
                    : s.is_paused || (s.warning_count || 0) > 0
                      ? 'text-qg-amber-ink'
                      : 'text-qg-ink';

                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onNavigate('/ai-proctoring')}
                      className="text-left rounded-tile border border-qg-line overflow-hidden bg-qg-surface hover:border-qg-line-strong transition-colors flex flex-col cursor-pointer"
                    >
                      <div className={`px-3 py-1.5 text-center text-[11px] font-semibold tracking-wide ${tone.cap}`}>
                        CAM-{String(s.id).padStart(2, '0')}
                      </div>
                      <div className="relative aspect-[4/3] bg-slate-900 overflow-hidden">
                        <AuthImage
                          src={frameSrc}
                          alt={`${s.student_name} live camera`}
                          className="w-full h-full object-contain"
                          fallback={
                            <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 text-[11px] gap-1">
                              <Camera className="w-5 h-5 opacity-50" />
                              <span>No frame yet</span>
                            </div>
                          }
                        />
                        {isLive && tel && (
                          <DetectionOverlayCanvas
                            detections={tel.detections}
                            frameWidth={tel.frame_w}
                            frameHeight={tel.frame_h}
                            fit="contain"
                            compact
                            laptopCount={Number(tel.laptop_count ?? 0)}
                            personCount={Number(tel.person_count ?? 0)}
                          />
                        )}
                      </div>
                      <div className="p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-[13px] font-semibold truncate ${statusCls}`}>
                            {statusLabel}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-[10.5px] font-semibold shrink-0 ${
                              isLive ? 'text-qg-mint-ink' : 'text-qg-muted'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                isLive ? 'bg-qg-mint animate-pulse' : 'bg-qg-faint'
                              }`}
                            />
                            {isLive ? 'LIVE' : 'SNAP'}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-qg-muted truncate">
                          {s.student_name} · {s.exam_title}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </ShellCard>

          <ShellCard
            className="lg:col-span-4"
            title="Priority alerts"
            action={
              <button
                type="button"
                onClick={() => onNavigate('/ai-proctoring')}
                aria-label="Open alert queue"
                className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-qg-muted hover:bg-qg-mutedSurface hover:text-qg-ink cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            }
          >
            {priorityAlerts.length === 0 ? (
              <EmptyState
                icon={ShieldCheck}
                title="No alerts"
                description="Proctoring flags will appear here in real time."
                compact
              />
            ) : (
              <div className="flex flex-col gap-3">
                {priorityAlerts.map((a: any) => {
                  const sevTone =
                    a.severity === 'high' ? 'peach' : a.severity === 'medium' ? 'lavender' : 'amber';
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => onNavigate('/ai-proctoring')}
                      className="text-left p-2.5 rounded-tile border border-qg-line hover:border-qg-line-strong hover:bg-qg-mutedSurface/40 transition-colors flex gap-3 items-start cursor-pointer"
                    >
                      <div className="w-16 h-16 rounded-lg overflow-hidden bg-slate-900 border border-qg-line shrink-0">
                        <AuthImage
                          src={a.evidence_url}
                          alt={a.violation_type_display || 'Alert'}
                          className="w-full h-full object-cover"
                          fallback={
                            <div className="w-full h-full flex items-center justify-center text-slate-400">
                              <AlertTriangle className="w-4 h-4" />
                            </div>
                          }
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[13px] font-semibold text-qg-ink truncate">
                          {a.violation_type_display || 'Proctoring alert'}
                        </p>
                        <p className="text-[11.5px] text-qg-muted truncate mt-0.5">
                          {a.student_name} · {a.camera_source || 'cam'}
                        </p>
                        <div className="flex items-center justify-between gap-2 mt-2">
                          <StatusBadge tone={sevTone}>
                            {a.severity ? a.severity.charAt(0).toUpperCase() + a.severity.slice(1) : 'Flag'}
                          </StatusBadge>
                          <span className="text-[11.5px] font-medium text-qg-lavender-ink inline-flex items-center gap-0.5 shrink-0">
                            Review <ArrowRight className="w-3 h-3" />
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </ShellCard>
        </div>

        {/* Image-3 Bottom 3-column row (3 / 5 / 4): AI review summary + Exam status + Camera health */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <ShellCard className="lg:col-span-3" title="AI review summary">
            <div className="flex flex-col justify-between h-full gap-4">
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="font-display text-2xl font-semibold text-qg-ink tabular-nums">
                    {derived.alerts.length > 0 ? `${derived.handledPct}%` : '—'}
                  </span>
                  <span className="text-xs text-qg-muted">Alerts reviewed</span>
                </div>
                <div className="w-full h-6 rounded-[8px] overflow-hidden bg-qg-mutedSurface flex gap-[2px] mt-3 p-[2px] border border-qg-line">
                  {derived.handledAlerts > 0 && (
                    <div
                      className="h-full rounded-[6px] bg-qg-lavender"
                      style={{ width: `${derived.handledPct}%` }}
                    />
                  )}
                  {derived.pendingAlerts.length > 0 && (
                    <div
                      className="h-full rounded-[6px] bg-qg-amber flex-1"
                    />
                  )}
                </div>
                <div className="space-y-2 mt-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-qg-secondary">
                      <span className="w-2 h-2 rounded-[3px] bg-qg-lavender" />
                      Reviewed
                    </span>
                    <span className="font-medium text-qg-ink tabular-nums">{derived.handledAlerts}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-qg-secondary">
                      <span className="w-2 h-2 rounded-[3px] bg-qg-amber" />
                      Pending review
                    </span>
                    <span className="font-medium text-qg-ink tabular-nums">
                      {derived.pendingAlerts.length}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-qg-line">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-full bg-qg-lavender-tint text-qg-lavender-ink flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-qg-ink tabular-nums leading-none">
                      {derived.handledAlerts}
                    </p>
                    <p className="text-[11px] text-qg-muted mt-0.5">Handled</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-full bg-qg-amber-tint text-qg-amber-ink flex items-center justify-center shrink-0">
                    <Hourglass className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-qg-ink tabular-nums leading-none">
                      {derived.pendingAlerts.length}
                    </p>
                    <p className="text-[11px] text-qg-muted mt-0.5">Waiting</p>
                  </div>
                </div>
              </div>
            </div>
          </ShellCard>

          <ShellCard className="lg:col-span-5" title="Exam status">
            {derived.examRows.length === 0 ? (
              <EmptyState
                icon={MonitorPlay}
                title="No exams created yet"
                description="Create an exam to track live cameras and alerts."
                compact
              />
            ) : (
              <div className="overflow-x-auto -mx-5">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-qg-line text-[11.5px] font-medium text-qg-muted">
                      <th className="pl-5 pr-3 pb-2.5">Exam</th>
                      <th className="px-3 pb-2.5">Cameras</th>
                      <th className="px-3 pb-2.5">Status</th>
                      <th className="pl-3 pr-5 pb-2.5 text-right">Alerts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-qg-line text-[13px]">
                    {derived.examRows.map((row, i) => (
                      <tr
                        key={row.id}
                        onClick={() => onNavigate(`/exam-analytics?id=${row.id}`)}
                        className="hover:bg-qg-mutedSurface/45 cursor-pointer transition-colors"
                      >
                        <td className="pl-5 pr-3 py-3 min-w-[160px]">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`w-6 h-6 rounded-md border text-[11px] font-semibold inline-flex items-center justify-center shrink-0 tabular-nums ${
                                SITE_BADGE_TONES[i % SITE_BADGE_TONES.length]
                              }`}
                            >
                              {String(i + 1).padStart(2, '0')}
                            </span>
                            <span className="font-medium text-qg-ink truncate max-w-[180px]">
                              {row.title}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-qg-secondary tabular-nums whitespace-nowrap">
                          {row.camsOnline} / {row.camsTotal}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-qg-secondary">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                row.status === 'Live'
                                  ? 'bg-qg-mint'
                                  : row.status === 'Paused'
                                    ? 'bg-qg-amber'
                                    : 'bg-qg-sky'
                              }`}
                            />
                            {row.status}
                          </span>
                        </td>
                        <td className="pl-3 pr-5 py-3 text-right font-medium text-qg-ink tabular-nums">
                          {row.openAlerts}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ShellCard>

          <ShellCard className="lg:col-span-4" title="Camera health">
            <div className="flex flex-col justify-between h-full gap-4">
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="font-display text-2xl font-semibold text-qg-ink tabular-nums">
                    {derived.totalCameras > 0 ? `${derived.cameraPct}%` : '—'}
                  </span>
                  <span className="text-xs text-qg-muted">Camera availability</span>
                </div>
                <div className="w-full h-6 rounded-[8px] overflow-hidden bg-qg-mutedSurface flex gap-[2px] mt-3 p-[2px] border border-qg-line">
                  {derived.onlineCameras > 0 && (
                    <div
                      className="h-full rounded-[6px] bg-qg-lavender"
                      style={{ width: `${derived.cameraPct}%` }}
                    />
                  )}
                  {derived.offlineCameras > 0 && (
                    <div className="h-full rounded-[6px] bg-qg-amber flex-1" />
                  )}
                </div>
                <div className="space-y-2 mt-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-qg-secondary">
                      <span className="w-2 h-2 rounded-[3px] bg-qg-lavender" />
                      Online
                    </span>
                    <span className="font-medium text-qg-ink tabular-nums">
                      {derived.onlineCameras}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-qg-secondary">
                      <span className="w-2 h-2 rounded-[3px] bg-qg-amber" />
                      Offline
                    </span>
                    <span className="font-medium text-qg-ink tabular-nums">
                      {derived.offlineCameras}
                    </span>
                  </div>
                </div>
              </div>

              <Button
                variant="secondary"
                size="md"
                fullWidth
                rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                onClick={() => onNavigate('/ai-proctoring')}
              >
                {derived.offlineCameras > 0
                  ? `Check ${derived.offlineCameras} offline ${derived.offlineCameras === 1 ? 'camera' : 'cameras'}`
                  : 'Open camera monitor'}
              </Button>
            </div>
          </ShellCard>
        </div>
      </div>
    </DashboardLayout>
  );
};
