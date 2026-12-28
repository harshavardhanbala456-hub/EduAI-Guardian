import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Code2,
  Loader2,
  RefreshCw,
  Search,
  Trophy,
} from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import {
  ActivityHeatmap,
  AreaTrendChart,
  Button,
  EmptyState,
  KpiSparkTile,
  PageSkeleton,
  Pagination,
  SegmentedControl,
  ShellCard,
  StackedBarChart,
  StripedProgressRow,
} from '../components/ui';
import { usePagination } from '../hooks/usePagination';
import { User, SmartCourse } from '../types';
import { useAuth } from '../services/authContext';
import { useCourses } from '../services/courseContext';
import { examsAPI } from '../services/apiService';

interface AnalyticsScreenProps {
  onNavigate: (path: string) => void;
}

type ExamRecord = {
  id: string;
  title: string;
  courseName: string;
  status: string | null;
  score: number | null;
  date: Date | null;
  durationMinutes: number;
  questionCount: number;
};

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const safeRatio = (completed: number, total: number) =>
  total > 0 ? Math.round((completed / total) * 100) : 0;
const isSubmitted = (status: string | null) =>
  ['submitted', 'completed', 'evaluated'].includes(String(status || '').toLowerCase());

const mapExam = (item: any): ExamRecord => {
  const rawDate = item?.submitted_at || item?.completed_at || item?.start_time || item?.date;
  const parsedDate = rawDate ? new Date(rawDate) : null;
  const scoreCandidate = item?.percentage ?? item?.score ?? item?.avg_score ?? item?.result?.score;

  return {
    id: String(item?.id ?? item?.exam_id ?? ''),
    title: item?.title || item?.exam_title || 'Exam',
    courseName: item?.course_name || item?.courseName || 'General',
    status: item?.enrollment_status || item?.status || null,
    score: Number.isFinite(Number(scoreCandidate)) ? Math.round(Number(scoreCandidate)) : null,
    date: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
    durationMinutes: Number(item?.duration_minutes || item?.durationMinutes || 0),
    questionCount: Number(item?.question_count || item?.questionCount || 0),
  };
};

export const AnalyticsScreen: React.FC<AnalyticsScreenProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const { courses, isLoading: coursesLoading, refreshCourses } = useCourses();
  const [exams, setExams] = useState<ExamRecord[]>([]);
  const [serverAnalytics, setServerAnalytics] = useState<any>(null);
  const [dashboardStats, setDashboardStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [range, setRange] = useState<'7D' | '1M' | '3M'>('7D');
  const [chartMode, setChartMode] = useState<'count' | 'percentage'>('count');

  const user: User = {
    id: String(authUser?.id || ''),
    name: authUser
      ? `${authUser.first_name || ''} ${authUser.last_name || ''}`.trim() || authUser.username
      : 'Student',
    email: authUser?.email || '',
    role: 'student',
  };

  const loadProgressData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [examResult, analyticsResult, dashResult] = await Promise.allSettled([
        examsAPI.getMyExams(),
        examsAPI.getDetailedAnalytics(),
        examsAPI.getDashboardStats(),
      ]);

      if (examResult.status === 'fulfilled' && Array.isArray(examResult.value)) {
        setExams(examResult.value.map(mapExam));
      } else {
        setExams([]);
      }

      if (analyticsResult.status === 'fulfilled') setServerAnalytics(analyticsResult.value);
      if (dashResult.status === 'fulfilled') setDashboardStats(dashResult.value);

      if (examResult.status === 'rejected' && analyticsResult.status === 'rejected') {
        throw examResult.reason;
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load progress analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProgressData();
  }, []);

  const metrics = useMemo(() => {
    const enrolled = courses.length;
    const totalModules = courses.reduce((s, c) => s + (c.modules?.total || 0), 0);
    const completedModules = courses.reduce((s, c) => s + (c.modules?.completed || 0), 0);
    const totalQuizzes = courses.reduce((s, c) => s + (c.quizzes?.total || 0), 0);
    const completedQuizzes = courses.reduce((s, c) => s + (c.quizzes?.completed || 0), 0);
    const totalChallenges = courses.reduce((s, c) => s + (c.codingChallenges?.total || 0), 0);
    const completedChallenges = courses.reduce((s, c) => s + (c.codingChallenges?.completed || 0), 0);
    const completedRevisions = courses.reduce((s, c) => s + (c.revisions?.completed || 0), 0);

    const overall =
      enrolled > 0
        ? Math.round(courses.reduce((s, c) => s + clamp(c.progress || 0), 0) / enrolled)
        : 0;
    const submittedExams = exams.filter((e) => isSubmitted(e.status));
    const scoredExams = submittedExams.filter((e) => e.score !== null);
    const averageScore =
      scoredExams.length > 0
        ? Math.round(scoredExams.reduce((s, e) => s + (e.score || 0), 0) / scoredExams.length)
        : Math.round(Number(serverAnalytics?.kpi?.avg_score || 0));

    return {
      enrolled,
      overall,
      totalModules,
      completedModules,
      totalQuizzes,
      completedQuizzes,
      totalChallenges,
      completedChallenges,
      completedRevisions,
      submittedExams: submittedExams.length,
      totalExams: exams.length,
      averageScore,
      hasScores: scoredExams.length > 0 || Number(serverAnalytics?.kpi?.avg_score || 0) > 0,
    };
  }, [courses, exams, serverAnalytics]);

  // 100% real hourly activity from backend dashboard stats (no synthetic linear ramp!)
  const hourlyActivity = useMemo(() => {
    const rows = Array.isArray(dashboardStats?.hourly_activity)
      ? dashboardStats.hourly_activity
      : [];
    return rows.map((b: any) => ({
      day: String(b.day || ''),
      hours: Number(b.hours || 0),
    }));
  }, [dashboardStats]);

  // Real exam score trend (only scored submissions)
  const realScoreSeries = useMemo(() => {
    const scored = exams
      .filter((e) => isSubmitted(e.status) && e.score !== null)
      .sort((a, b) => (a.date?.getTime() || 0) - (b.date?.getTime() || 0));
    return {
      labels: scored.map((e) =>
        e.date
          ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(e.date)
          : e.title.slice(0, 12)
      ),
      values: scored.map((e) => e.score as number),
    };
  }, [exams]);

  // Real 7×24 heatmap built solely from real dated exam timestamps
  const heatmap = useMemo(() => {
    const matrix = Array.from({ length: 7 }, () => Array(24).fill(0));
    let events = 0;
    let peakCount = 0;
    let peakSlot = '—';
    const dayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

    for (const exam of exams) {
      if (!exam.date || !isSubmitted(exam.status)) continue;
      const jsDay = exam.date.getDay();
      const row = jsDay === 0 ? 6 : jsDay - 1;
      const hour = exam.date.getHours();
      matrix[row][hour] += 1;
      events += 1;
      if (matrix[row][hour] > peakCount) {
        peakCount = matrix[row][hour];
        peakSlot = `${dayLabels[row]} ${String(hour).padStart(2, '0')}:00`;
      }
    }

    return {
      matrix,
      events,
      stats: [
        { label: 'Peak slot', value: peakCount > 0 ? `${peakSlot} · ${peakCount}` : 'No data yet' },
        { label: 'Submitted exams', value: `${events}` },
        { label: 'Courses tracked', value: `${courses.length}` },
        { label: 'Lessons done', value: `${metrics.completedModules}` },
      ],
    };
  }, [exams, courses.length, metrics.completedModules]);

  const breakdownData = useMemo(
    () => [
      { label: 'Lessons', values: { lessons: metrics.completedModules, quizzes: 0, coding: 0, exams: 0 } },
      { label: 'Quizzes', values: { lessons: 0, quizzes: metrics.completedQuizzes, coding: 0, exams: 0 } },
      { label: 'Coding', values: { lessons: 0, quizzes: 0, coding: metrics.completedChallenges, exams: 0 } },
      { label: 'Exams', values: { lessons: 0, quizzes: 0, coding: 0, exams: metrics.submittedExams } },
    ],
    [metrics]
  );

  const filteredCourses = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return courses;
    return courses.filter((c) => c.title.toLowerCase().includes(needle));
  }, [courses, query]);

  const coursePager = usePagination(filteredCourses, 5, query);

  const handleRefresh = async () => {
    await Promise.all([refreshCourses(), loadProgressData()]);
  };

  if (loading || coursesLoading) {
    return (
      <DashboardLayout currentUser={user} onNavigate={onNavigate} currentPath="/analytics">
        <PageSkeleton />
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout currentUser={user} onNavigate={onNavigate} currentPath="/analytics">
      <div className="flex flex-col gap-5 pb-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight leading-tight">
              Progress
            </h1>
            <p className="text-sm text-qg-muted mt-0.5">
              Real metrics across courses, lessons, coding tasks, and exams.
            </p>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <SegmentedControl
              value={range}
              onChange={setRange}
              options={[
                { value: '7D', label: '7D' },
                { value: '1M', label: '1M' },
                { value: '3M', label: '3M' },
              ]}
            />
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={handleRefresh}
            >
              Refresh
            </Button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-tile bg-qg-peach-tint border border-qg-peach-soft text-[13px] text-qg-peach-ink"
          >
            {error}
          </div>
        )}

        {/* 4-Column Sparkline KPI Strip */}
        <div className="bg-qg-surface rounded-card border border-qg-line grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-qg-line overflow-hidden">
          <KpiSparkTile
            icon={BookOpen}
            label="Overall progress"
            value={`${metrics.overall}%`}
            highlight
            sparkValues={courses.map((c) => c.progress || 0)}
          />
          <KpiSparkTile
            icon={CheckCircle2}
            label="Lessons completed"
            value={metrics.completedModules}
            unit={`/ ${metrics.totalModules}`}
            sparkValues={courses.map((c) => c.modules?.completed || 0)}
          />
          <KpiSparkTile
            icon={Code2}
            label="Coding solved"
            value={metrics.completedChallenges}
            unit={`/ ${metrics.totalChallenges}`}
            sparkValues={courses.map((c) => c.codingChallenges?.completed || 0)}
          />
          <KpiSparkTile
            icon={Trophy}
            label="Average exam score"
            value={metrics.hasScores ? `${metrics.averageScore}%` : '—'}
            delta={metrics.submittedExams > 0 ? `${metrics.submittedExams} submitted` : undefined}
            deltaTone="mint"
            sparkValues={realScoreSeries.values}
          />
        </div>

        {/* Main Trend Chart */}
        <ShellCard
          title="Study hours & exam scores"
          subtitle="Plotted exclusively from recorded backend activity"
        >
          {hourlyActivity.some((b) => b.hours > 0) ? (
            <AreaTrendChart
              labels={hourlyActivity.map((b) => b.day)}
              series={[
                { id: 'hours', label: 'Study hours', color: '#224228', values: hourlyActivity.map((b) => b.hours) },
              ]}
              unit="h"
              height={215}
            />
          ) : (
            <AreaTrendChart
              labels={realScoreSeries.labels}
              series={[
                { id: 'scores', label: 'Exam score', color: '#2A72DE', values: realScoreSeries.values },
              ]}
              unit="%"
              height={215}
              emptyTitle="No recorded trends yet"
              emptyDescription="Complete a lesson or submit a graded exam to generate your real trend line."
            />
          )}
        </ShellCard>

        {/* Middle 2-col row: Completion Breakdown + Score Ratio */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <ShellCard
            className="lg:col-span-6"
            title="Completed items"
            action={
              <SegmentedControl
                value={chartMode}
                onChange={setChartMode}
                options={[
                  { value: 'count', label: 'Count' },
                  { value: 'percentage', label: 'Share' },
                ]}
              />
            }
          >
            <StackedBarChart
              data={breakdownData}
              mode={chartMode}
              segments={[
                { key: 'lessons', label: 'Lessons', color: '#2A72DE' },
                { key: 'quizzes', label: 'Quizzes', color: '#224228' },
                { key: 'coding', label: 'Coding', color: '#5C6F5D' },
                { key: 'exams', label: 'Exams', color: '#AF751B' },
              ]}
            />
          </ShellCard>

          <ShellCard className="lg:col-span-6" title="Completion ratios">
            <div className="flex flex-col gap-4 pt-1">
              <StripedProgressRow
                label="Lessons"
                meta={`${metrics.completedModules} / ${metrics.totalModules}`}
                percent={safeRatio(metrics.completedModules, metrics.totalModules)}
                tone="sky"
              />
              <StripedProgressRow
                label="Quizzes"
                meta={`${metrics.completedQuizzes} / ${metrics.totalQuizzes}`}
                percent={safeRatio(metrics.completedQuizzes, metrics.totalQuizzes)}
                tone="lavender"
              />
              <StripedProgressRow
                label="Coding challenges"
                meta={`${metrics.completedChallenges} / ${metrics.totalChallenges}`}
                percent={safeRatio(metrics.completedChallenges, metrics.totalChallenges)}
                tone="mint"
              />
              <StripedProgressRow
                label="Exams submitted"
                meta={`${metrics.submittedExams} / ${metrics.totalExams}`}
                percent={safeRatio(metrics.submittedExams, metrics.totalExams)}
                tone="amber"
              />
            </div>
          </ShellCard>
        </div>

        {/* Bottom 2-col row: Course Progress + Activity Heatmap */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <ShellCard
            className="lg:col-span-5"
            title="Courses"
            action={
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-qg-faint absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter…"
                  aria-label="Filter courses"
                  className="h-8 pl-8 pr-3 w-36 rounded-lg border border-qg-line bg-qg-mutedSurface/60 text-xs text-qg-ink placeholder:text-qg-faint focus:outline-none focus:border-qg-lavender"
                />
              </div>
            }
          >
            {filteredCourses.length === 0 ? (
              <EmptyState icon={BookOpen} title="No matching courses" compact />
            ) : (
              <div className="flex flex-col gap-3.5">
                {coursePager.pageItems.map((course: SmartCourse, idx) => {
                  const tones = ['lavender', 'sky', 'mint', 'amber', 'peach'] as const;
                  return (
                    <StripedProgressRow
                      key={course.id}
                      label={course.title}
                      meta={`${Math.round(course.progress || 0)}%`}
                      percent={Number(course.progress || 0)}
                      tone={tones[idx % tones.length]}
                      onClick={() => onNavigate(`/course/${course.id}`)}
                    />
                  );
                })}
                {coursePager.totalPages > 1 && (
                  <Pagination
                    currentPage={coursePager.currentPage}
                    totalItems={coursePager.totalItems}
                    pageSize={coursePager.pageSize}
                    onPageChange={coursePager.setPage}
                    itemLabel="courses"
                  />
                )}
              </div>
            )}
          </ShellCard>

          <ShellCard
            className="lg:col-span-7"
            title="Submission activity"
            subtitle="Time-of-day matrix from real exam submissions"
          >
            <ActivityHeatmap
              matrix={heatmap.matrix}
              stats={heatmap.stats}
              emptyMessage="No submitted exam timestamps yet."
            />
          </ShellCard>
        </div>
      </div>
    </DashboardLayout>
  );
};
