import React from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Info,
  Laptop,
  ShieldCheck,
  Smartphone,
  UserCheck,
  Users,
} from 'lucide-react';

interface SecurityReportPanelProps {
  report: any;
}

const STATUS_STYLE: Record<string, string> = {
  verified: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  completed_with_warnings: 'bg-amber-50 text-amber-800 border-amber-200',
  requires_review: 'bg-orange-50 text-orange-800 border-orange-200',
  confirmed_violation: 'bg-red-50 text-red-800 border-red-200',
};

const formatDuration = (secs?: number) => {
  if (!secs || secs < 0) return '0m 0s';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
};

export const SecurityReportPanel: React.FC<SecurityReportPanelProps> = ({ report }) => {
  if (!report) return null;

  const statusKey = report.final_security_status || 'verified';
  const statusLabel = report.final_security_status_label || 'Verified';
  const counts = report.counts || {};

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-6 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <p className="text-[10px] font-mono font-black uppercase tracking-[0.2em] text-slate-400">
            Examination Security Report • Session #{report.session_id}
          </p>
          <h3 className="text-xl font-black font-display text-slate-900 mt-0.5">
            Multi-Device Verification & Integrity Summary
          </h3>
        </div>
        <span className={`px-4 py-2 rounded-xl border text-xs font-black uppercase tracking-wider shrink-0 ${
          STATUS_STYLE[statusKey] || STATUS_STYLE.verified
        }`}>
          {statusLabel}
        </span>
      </div>

      {/* Student & Exam Details + Time Frame */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <InfoBox label="Student" value={report.student?.name || '--'} sub={report.student?.email} />
        <InfoBox label="Examination" value={report.examination?.title || '--'} sub={report.examination?.course_name || `Duration: ${report.examination?.duration_minutes || '--'}m`} />
        <InfoBox
          label="Session Time Frame"
          value={report.started_at ? new Date(report.started_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '--'}
          sub={`${report.blocked_at ? `Blocked: ${new Date(report.blocked_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : `Ended: ${report.ended_at ? new Date(report.ended_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'Active'}`} • ${formatDuration(report.monitoring_duration_seconds)}`}
        />
        <InfoBox
          label="Violations / Review"
          value={`${report.warning_count ?? counts.total_warnings ?? 0} / ${report.max_violations ?? 5} Strikes`}
          sub={`${(report.faculty_review?.status || 'pending').replace('_', ' ').toUpperCase()}${report.is_auto_submitted ? ' • AUTO-SUBMITTED' : ''}`}
        />
      </div>

      {/* Verification Gates */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-center gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
            report.initial_face_verification?.verified ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
          }`}>
            <UserCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] font-mono font-bold uppercase text-slate-400">Initial Face Verification</p>
            <p className="font-black text-slate-900">
              {report.initial_face_verification?.verified
                ? `Verified (${Math.round((report.initial_face_verification.confidence || 0.9) * 100)}% conf.)`
                : 'Not Verified / Pending'}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-center gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
            report.device_verification?.verified ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
          }`}>
            <Laptop className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] font-mono font-bold uppercase text-slate-400">Authorized Device Verification</p>
            <p className="font-black text-slate-900">
              {report.device_verification?.verified
                ? `${report.device_verification.device_name || 'Verified Laptop'} (${report.device_verification.token_prefix || ''}...)`
                : 'Not Verified'}
            </p>
          </div>
        </div>
      </div>

      {/* Security Event Counters */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <CountTile icon={AlertTriangle} label="Phone / Gadgets" value={report.violation_breakdown?.phone_detected ?? counts.phone_detection_events ?? 0} />
        <CountTile icon={Users} label="Multiple People" value={report.violation_breakdown?.multiple_people ?? counts.multiple_person_events ?? 0} />
        <CountTile icon={Clock} label="Head / Gaze Away" value={report.violation_breakdown?.gaze_aversion ?? 0} />
        <CountTile icon={UserCheck} label="Identity Mismatch" value={report.violation_breakdown?.identity_mismatch ?? counts.face_mismatch_events ?? 0} />
        <CountTile icon={ShieldCheck} label="Forbidden Items" value={report.violation_breakdown?.forbidden_item ?? 0} />
        <CountTile icon={Laptop} label="Tab / Fullscreen" value={report.violation_breakdown?.tab_switch ?? counts.tab_switch_events ?? 0} />
        <CountTile icon={AlertTriangle} label="Absence / No Face" value={report.violation_breakdown?.absence ?? counts.absence_events ?? 0} />
        <CountTile icon={Camera} label="Camera Disconnects" value={report.violation_breakdown?.camera_disconnect ?? counts.camera_disconnection_events ?? 0} />
      </div>

      {/* Camera Connection Histories */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="border border-slate-200 rounded-xl p-4 space-y-2">
          <h4 className="text-xs font-black font-mono uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
            <Camera className="w-4 h-4" /> Laptop Camera History ({report.laptop_camera_history?.length || 0})
          </h4>
          <div className="max-h-36 overflow-y-auto space-y-1.5 text-[11px]">
            {(report.laptop_camera_history || []).length === 0 ? (
              <p className="text-slate-400">No connection events logged.</p>
            ) : (
              report.laptop_camera_history.map((e: any) => (
                <div key={e.id} className="flex items-center justify-between bg-slate-50 rounded-lg px-2.5 py-1.5">
                  <span className="font-bold capitalize">{e.event_type.replace('_', ' ')}</span>
                  <span className="font-mono text-slate-400">{new Date(e.timestamp).toLocaleTimeString()}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="border border-slate-200 rounded-xl p-4 space-y-2">
          <h4 className="text-xs font-black font-mono uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
            <Smartphone className="w-4 h-4" /> Mobile Camera History ({report.mobile_camera_history?.length || 0})
          </h4>
          <div className="max-h-36 overflow-y-auto space-y-1.5 text-[11px]">
            {(report.mobile_camera_history || []).length === 0 ? (
              <p className="text-slate-400">No connection events logged.</p>
            ) : (
              report.mobile_camera_history.map((e: any) => (
                <div key={e.id} className="flex items-center justify-between bg-slate-50 rounded-lg px-2.5 py-1.5">
                  <span className="font-bold capitalize">{e.event_type.replace('_', ' ')}</span>
                  <span className="font-mono text-slate-400">{new Date(e.timestamp).toLocaleTimeString()}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Neutral Fairness Disclaimer */}
      <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 flex items-start gap-2.5 text-[11px] text-slate-600">
        <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
        <p>{report.disclaimer}</p>
      </div>
    </div>
  );
};

const InfoBox: React.FC<{ label: string; value: string; sub?: string }> = ({ label, value, sub }) => (
  <div className="rounded-xl border border-slate-200 p-3.5">
    <p className="text-[10px] font-mono font-bold uppercase text-slate-400">{label}</p>
    <p className="text-sm font-black text-slate-900 mt-0.5 truncate">{value}</p>
    {sub && <p className="text-[11px] text-slate-500 truncate mt-0.5">{sub}</p>}
  </div>
);

const CountTile: React.FC<{ icon: React.FC<any>; label: string; value: number }> = ({ icon: Icon, label, value }) => (
  <div className={`rounded-xl border p-3.5 flex items-center gap-3 ${
    value > 0 ? 'bg-amber-50/60 border-amber-200' : 'bg-emerald-50/50 border-emerald-200'
  }`}>
    {value > 0 ? <Icon className="w-5 h-5 text-amber-600 shrink-0" /> : <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />}
    <div>
      <p className="text-xl font-black text-slate-900 leading-none">{value}</p>
      <p className="text-[10px] font-bold text-slate-600 mt-0.5">{label}</p>
    </div>
  </div>
);
