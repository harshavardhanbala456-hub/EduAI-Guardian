import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  Mic,
  Search,
  Users,
  X,
} from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import { SpeakingReportView } from '../components/Speaking/SpeakingReportView';
import { useAuth } from '../services/authContext';
import { speakingAPI } from '../services/apiService';
import { toAppRole } from '../services/roles';
import { User } from '../types';

interface StudentCommunicationAnalyticsProps {
  onNavigate: (path: string) => void;
}

export const StudentCommunicationAnalyticsScreen: React.FC<StudentCommunicationAnalyticsProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const facultyUser: User = {
    id: String(authUser?.id || ''),
    name: authUser ? `${authUser.first_name} ${authUser.last_name}`.trim() || authUser.username : 'Faculty',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [sortBy, setSortBy] = useState('-created_at');
  const [page, setPage] = useState(1);

  const [selectedReport, setSelectedReport] = useState<any>(null);
  const [reportLoading, setReportLoading] = useState(false);

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await speakingAPI.getFacultyAnalytics({
        search: search || undefined,
        level: levelFilter || undefined,
        sort: sortBy,
        page,
        page_size: 10,
      });
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to load Student Communication Analytics.');
    } finally {
      setLoading(false);
    }
  }, [search, levelFilter, sortBy, page]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  const openReport = async (id: number) => {
    setReportLoading(true);
    try {
      const detail = await speakingAPI.getAssessment(id);
      setSelectedReport(detail);
    } catch (err: any) {
      setError(err?.message || 'Failed to load student report.');
    } finally {
      setReportLoading(false);
    }
  };

  const kpis = data?.kpis || {};
  const assessmentsPage = data?.assessments || { count: 0, page: 1, page_size: 10, results: [] };
  const totalPages = Math.max(1, Math.ceil((assessmentsPage.count || 0) / (assessmentsPage.page_size || 10)));

  return (
    <DashboardLayout currentUser={facultyUser} onNavigate={onNavigate} currentPath="/communication-analytics">
      <div className="max-w-[1600px] mx-auto pb-20 space-y-6 animate-slide-up">
        {/* Hero Header */}
        <div className="bg-[#111217] text-white rounded-3xl p-6 md:p-8 border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-mono font-black uppercase tracking-[0.22em] text-[#c3f53c] flex items-center gap-2 mb-1">
              <Mic className="w-3.5 h-3.5" /> Faculty Speaking Insights
            </p>
            <h1 className="text-3xl font-black font-display tracking-tight">Student Communication Analytics</h1>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Review authorized students’ AI speaking assessments, transcripts, grammar corrections, category trends, and identify learners needing targeted communication coaching.
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-bold text-red-700">
            {error}
          </div>
        )}

        {/* KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard icon={Users} label="Students Assessed" value={kpis.total_students_assessed || 0} tone="indigo" />
          <KpiCard icon={BarChart2} label="Average Score" value={`${kpis.average_speaking_score || 0}`} tone="emerald" />
          <KpiCard icon={AlertTriangle} label="Needing Improvement" value={kpis.students_requiring_improvement || 0} tone="amber" />
          <KpiCard icon={Award} label="Highest Score" value={`${kpis.highest_score || 0}`} tone="slate" />
        </div>

        {/* Category Analytics + Student Comparison */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <h3 className="text-sm font-black font-display uppercase tracking-wider text-slate-900">
              Category-Wise Performance Averages
            </h3>
            <div className="space-y-3">
              {(data?.category_analytics || []).map((cat: any) => (
                <div key={cat.category} className="space-y-1">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-slate-700">{cat.category}</span>
                    <span className="font-mono text-slate-900">
                      {cat.average !== null && cat.average !== undefined ? `${cat.average}/100` : 'Unavailable'}
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        cat.average === null ? 'bg-slate-200' : cat.average >= 75 ? 'bg-emerald-500' : cat.average >= 55 ? 'bg-amber-500' : 'bg-red-500'
                      }`}
                      style={{ width: `${cat.average ?? 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <h3 className="text-sm font-black font-display uppercase tracking-wider text-slate-900">
              Student Performance Comparison
            </h3>
            {(data?.student_comparisons || []).length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">No student assessments recorded yet.</p>
            ) : (
              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                {data.student_comparisons.map((st: any) => (
                  <div key={st.student_id} className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-100 bg-slate-50">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-black text-slate-900 truncate">{st.student_name}</p>
                      <p className="text-[10px] text-slate-500 font-mono">
                        {st.assessments_count} assessment(s) • Latest: {st.latest_topic}
                      </p>
                      <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden mt-1.5">
                        <div className={`h-full ${st.average_score >= 70 ? 'bg-emerald-500' : 'bg-amber-500'}`} style={{ width: `${st.average_score}%` }} />
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-lg font-black text-slate-900 leading-none">{st.average_score}</p>
                      <span className={`text-[9px] font-black uppercase ${st.needs_training ? 'text-amber-700' : 'text-emerald-700'}`}>
                        {st.needs_training ? 'Needs Training' : st.latest_level}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Filter & Search Toolbar + Paginated Assessments Table */}
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-col md:flex-row gap-3 justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search student name, email, or topic..."
                className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 text-xs font-bold focus:outline-none focus:border-slate-900"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                value={levelFilter}
                onChange={(e) => { setLevelFilter(e.target.value); setPage(1); }}
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold bg-white"
              >
                <option value="">All Levels</option>
                <option value="Excellent">Excellent</option>
                <option value="Advanced">Advanced</option>
                <option value="Intermediate">Intermediate</option>
                <option value="Beginner">Beginner</option>
              </select>
              <select
                value={sortBy}
                onChange={(e) => { setSortBy(e.target.value); setPage(1); }}
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold bg-white"
              >
                <option value="-created_at">Newest First</option>
                <option value="oldest">Oldest First</option>
                <option value="score_desc">Highest Score</option>
                <option value="score_asc">Lowest Score</option>
              </select>
            </div>
          </div>

          {loading ? (
            <div className="py-16 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto text-slate-900" /></div>
          ) : assessmentsPage.results.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-400">
              No speaking assessments found for your authorized students.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-mono uppercase text-slate-500">
                  <tr>
                    <th className="p-3.5">Student</th>
                    <th className="p-3.5">Topic</th>
                    <th className="p-3.5">Score</th>
                    <th className="p-3.5">Level</th>
                    <th className="p-3.5">Words / WPM</th>
                    <th className="p-3.5">Date</th>
                    <th className="p-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {assessmentsPage.results.map((row: any) => (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="p-3.5">
                        <p className="font-black text-slate-900">{row.student_name}</p>
                        <p className="text-[10px] text-slate-400">{row.student_email}</p>
                      </td>
                      <td className="p-3.5 font-bold text-slate-700">{row.topic}</td>
                      <td className="p-3.5 font-black text-slate-900 text-sm">{Math.round(row.overall_score || 0)}</td>
                      <td className="p-3.5">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-black uppercase">
                          {row.assessment_level}
                        </span>
                      </td>
                      <td className="p-3.5 font-mono text-[11px] text-slate-600">
                        {row.word_count}w {row.words_per_minute ? `• ${Math.round(row.words_per_minute)} wpm` : ''}
                      </td>
                      <td className="p-3.5 font-mono text-[11px] text-slate-400">
                        {new Date(row.created_at).toLocaleDateString()}
                      </td>
                      <td className="p-3.5 text-right">
                        <button
                          onClick={() => openReport(row.id)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#c3f53c] text-[10px] font-black uppercase inline-flex items-center gap-1"
                        >
                          <Eye className="w-3 h-3" /> Report
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span className="font-mono text-[11px]">Total: {assessmentsPage.count} assessments</span>
            <div className="flex items-center gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-35"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono text-[11px] font-bold">Page {page} / {totalPages}</span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-35"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Full Student Assessment Report Modal */}
      {(selectedReport || reportLoading) && (
        <div
          className="fixed inset-0 z-[200] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSelectedReport(null)}
        >
          <div
            className="bg-[#f8fafc] rounded-3xl max-w-5xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-black font-display text-slate-900">Student Speaking Assessment Report</h2>
              <button onClick={() => setSelectedReport(null)} className="p-2 rounded-xl hover:bg-slate-200">
                <X className="w-5 h-5" />
              </button>
            </div>
            {reportLoading ? (
              <div className="py-16 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto" /></div>
            ) : (
              <SpeakingReportView assessment={selectedReport} showStudentInfo={true} />
            )}
          </div>
        </div>
      )}
    </DashboardLayout>
  );
};

const KpiCard: React.FC<{ icon: React.FC<any>; label: string; value: string | number; tone: string }> = ({
  icon: Icon, label, value, tone,
}) => {
  const cls: Record<string, string> = {
    indigo: 'bg-indigo-50 text-indigo-700',
    emerald: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700',
    slate: 'bg-slate-100 text-slate-700',
  };
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 flex items-center gap-3.5 shadow-sm">
      <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${cls[tone] || cls.slate}`}>
        <Icon className="w-5 h-5" />
      </div>
      <div>
        <p className="text-2xl font-black text-slate-900 leading-none">{value}</p>
        <p className="text-[11px] font-bold text-slate-500 mt-1">{label}</p>
      </div>
    </div>
  );
};
