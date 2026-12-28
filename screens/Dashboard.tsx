import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  Mic,
  Plus,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  Wifi,
  AlertCircle,
} from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import {
  AreaTrendChart,
  Button,
  EmptyState,
  KpiSparkTile,
  PageSkeleton,
  SegmentedControl,
  ShellCard,
  StackedBarChart,
  StatusBadge,
  StripedProgressRow,
  UnderlineTabs,
} from '../components/ui';
import { User, Exam } from '../types';
import { useAuth } from '../services/authContext';
import { useCourses } from '../services/courseContext';
import { examsAPI } from '../services/apiService';

interface DashboardProps {
  onNavigate: (path: string) => void;
}

type DashboardAssignment = Exam & {
  priority?: 'high' | 'medium' | 'low';
  enrollmentStatus?: string | null;
  recheckStatus?: string | null;
  isBlocked?: boolean;
};

type ActivityBar = {
  day: string;
  date?: string;
  hours: number;
  active?: boolean;
};

type DashboardStats = {
  enrolledCourses: number;
  overallProgress: number;
  tasksCompleted: number;
  completedExams: number;
  averageScore: number;
  hourlyActivity: ActivityBar[];
  taskBreakdown: {
    lessons: number;
    quizzes: number;
    codingChallenges: number;
    exams: number;
  };
};

type CheckStatus = 'idle' | 'ok' | 'warn';

const emptyStats: DashboardStats = {
  enrolledCourses: 0,
  overallProgress: 0,
  tasksCompleted: 0,
  completedExams: 0,
  averageScore: 0,
  hourlyActivity: [],
  taskBreakdown: { lessons: 0, quizzes: 0, codingChallenges: 0, exams: 0 },
};

const formatDateShort = (date: Date) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);

export const DashboardScreen: React.FC<DashboardProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const { courses } = useCourses();
  const [isLoading, setIsLoading] = useState(true);
  const [stats, setStats] = useState<DashboardStats>(emptyStats);
  const [assignments, setAssignments] = useState<DashboardAssignment[]>([]);
  const [range, setRange] = useState<'7D' | '1M' | '3M'>('7D');
  const [breakdownMode, setBreakdownMode] = useState<'count' | 'percentage'>('count');

  // Real browser device readiness checks (zero fake random metrics)
  const [checkingDevices, setCheckingDevices] = useState(false);
  const [deviceCheck, setDeviceCheck] = useState<{
    session: CheckStatus;
    mic: CheckStatus;
    camera: CheckStatus;
    network: CheckStatus;
    micDetail: string;
    cameraDetail: string;
    netDetail: string;
  }>({
    session: 'idle',
    mic: 'idle',
    camera: 'idle',
    network: 'idle',
    micDetail: 'Not checked',
    cameraDetail: 'Not checked',
    netDetail: 'Not checked',
  });

  const user: User = {
    id: String(authUser?.id || ''),
    name: authUser
      ? `${authUser.first_name || ''} ${authUser.last_name || ''}`.trim() || authUser.username
      : 'Student',
    email: authUser?.email || '',
    role: 'student',
  };

  useEffect(() => {
    const fetchData = async () => {
      setIsLoading(true);
      try {
        const [examStats, myExamRows] = await Promise.all([
          examsAPI.getDashboardStats(),
          examsAPI.getMyExams(),
        ]);
        const rows =
          Array.isArray(myExamRows) && myExamRows.length > 0
            ? myExamRows
            : examStats?.assignments || examStats?.upcoming_exams || [];

        setAssignments(
          rows.map((ex: any) => ({
            id: String(ex.id),
            title: ex.title,
            courseName: ex.course_name || 'General',
            date: new Date(ex.start_time),
            durationMinutes: ex.duration_minutes || 0,
            questionCount: ex.question_count || 0,
            status: 'Scheduled' as const,
            priority: ex.priority || 'low',
            enrollmentStatus: ex.enrollment_status || null,
            recheckStatus: ex.recheck_status || 'none',
            isBlocked: Boolean(ex.is_blocked),
          }))
        );

        setStats({
          enrolledCourses: Number(examStats?.enrolled_courses || 0),
          overallProgress: Number(examStats?.overall_progress || 0),
          tasksCompleted: Number(examStats?.tasks_completed || 0),
          completedExams: Number(examStats?.completed_exams || 0),
          averageScore: Number(examStats?.average_score || 0),
          hourlyActivity: Array.isArray(examStats?.hourly_activity)
            ? examStats.hourly_activity.map((bar: any) => ({
                day: String(bar.day || ''),
                date: bar.date,
                hours: Number(bar.hours || 0),
                active: Boolean(bar.active),
              }))
            : [],
          taskBreakdown: {
            lessons: Number(examStats?.task_breakdown?.lessons || 0),
            quizzes: Number(examStats?.task_breakdown?.quizzes || 0),
            codingChallenges: Number(examStats?.task_breakdown?.coding_challenges || 0),
            exams: Number(examStats?.task_breakdown?.exams || 0),
          },
        });
      } catch (err) {
        console.error('Failed to load dashboard data:', err);
      } finally {
        setIsLoading(false);
      }
    };
    fetchData();
  }, []);

  const enrolledCount = Math.max(stats.enrolledCourses, courses.length);
  const overallProgress =
    courses.length > 0
      ? Math.round(courses.reduce((sum, c) => sum + (Number(c.progress) || 0), 0) / courses.length)
      : Math.round(stats.overallProgress || 0);
  const tasksCompleted =
    stats.tasksCompleted ||
    courses.reduce(
      (sum, c) =>
        sum +
        (c.modules?.completed || 0) +
        (c.quizzes?.completed || 0) +
        (c.codingChallenges?.completed || 0) +
        (c.revisions?.completed || 0),
      0
    );

  const activityHoursTotal = useMemo(
    () => stats.hourlyActivity.reduce((sum, b) => sum + b.hours, 0),
    [stats.hourlyActivity]
  );

  const sparkHours = useMemo(() => stats.hourlyActivity.map((b) => b.hours), [stats.hourlyActivity]);
  const courseProgressSeries = useMemo(
    () => courses.map((c) => Number(c.progress || 0)),
    [courses]
  );

  const stackedData = useMemo(() => {
    const tb = stats.taskBreakdown;
    const totals = [
      { label: 'Lessons', values: { lessons: tb.lessons, quizzes: 0, coding: 0, exams: 0 } },
      { label: 'Quizzes', values: { lessons: 0, quizzes: tb.quizzes, coding: 0, exams: 0 } },
      { label: 'Coding', values: { lessons: 0, quizzes: 0, coding: tb.codingChallenges, exams: 0 } },
      { label: 'Exams', values: { lessons: 0, quizzes: 0, coding: 0, exams: tb.exams } },
    ];
    return totals;
  }, [stats.taskBreakdown]);

  const runRealDeviceCheck = async () => {
    setCheckingDevices(true);
    const hasSession = Boolean(authUser?.id);
    const online = typeof navigator !== 'undefined' ? navigator.onLine : false;
    const conn: any = (navigator as any)?.connection;
    const netDetail = !online
      ? 'Offline'
      : conn?.effectiveType
        ? `Online (${String(conn.effectiveType).toUpperCase()})`
        : 'Online';

    let micStatus: CheckStatus = 'warn';
    let camStatus: CheckStatus = 'warn';
    let micDetail = 'No microphone detected';
    let cameraDetail = 'No camera detected';

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const mics = devices.filter((d) => d.kind === 'audioinput').length;
        const cams = devices.filter((d) => d.kind === 'videoinput').length;
        micStatus = mics > 0 ? 'ok' : 'warn';
        camStatus = cams > 0 ? 'ok' : 'warn';
        micDetail = mics > 0 ? `${mics} microphone${mics > 1 ? 's' : ''} found` : 'None found';
        cameraDetail = cams > 0 ? `${cams} camera${cams > 1 ? 's' : ''} found` : 'None found';
      } catch {
        micDetail = 'Permission required';
        cameraDetail = 'Permission required';
      }
    } else {
      micDetail = 'Browser API unavailable';
      cameraDetail = 'Browser API unavailable';
    }

    setDeviceCheck({
      session: hasSession ? 'ok' : 'warn',
      mic: micStatus,
      camera: camStatus,
      network: online ? 'ok' : 'warn',
      micDetail,
      cameraDetail,
      netDetail,
    });
    setCheckingDevices(false);
  };

  if (isLoading) {
    return (
      <DashboardLayout currentUser={user} currentPath="/dashboard" onNavigate={onNavigate}>
        <PageSkeleton />
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout currentUser={user} currentPath="/dashboard" onNavigate={onNavigate}>
      <div className="flex flex-col gap-5 pb-6">
        {/* Image-1 header bar: underline tabs + period control + primary CTA */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight leading-tight mb-3">
              Dashboard
            </h1>
            <UnderlineTabs
              value="overview"
              onChange={(val) => {
                if (val === 'courses') onNavigate('/courses');
                else if (val === 'progress') onNavigate('/analytics');
                else if (val === 'notes') onNavigate('/smart-notes');
              }}
              items={[
                { value: 'overview', label: 'Overview' },
                { value: 'courses', label: 'Courses', count: enrolledCount },
                { value: 'progress', label: 'Progress' },
                { value: 'notes', label: 'Notes' },
              ]}
            />
          </div>

          <div className="flex items-center gap-2.5 shrink-0 pb-1">
            <SegmentedControl
              value={range}
              onChange={setRange}
              ariaLabel="Time range"
              options={[
                { value: '7D', label: '7D' },
                { value: '1M', label: '1M' },
                { value: '3M', label: '3M' },
              ]}
            />
            <Button
              variant="accent"
              size="sm"
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              onClick={() => onNavigate('/create-course')}
            >
              New course
            </Button>
          </div>
        </div>

        {/* Image-1 unified 4-column KPI strip with hairline vertical dividers */}
        <div className="bg-qg-surface rounded-card border border-qg-line grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-qg-line overflow-hidden">
          <KpiSparkTile
            icon={BookOpen}
            label="Enrolled courses"
            value={enrolledCount}
            highlight
            sparkValues={courseProgressSeries}
            onClick={() => onNavigate('/courses')}
          />
          <KpiSparkTile
            icon={TrendingUp}
            label="Overall progress"
            value={`${overallProgress}%`}
            delta={overallProgress > 0 ? 'Active' : undefined}
            deltaTone="mint"
            sparkValues={courseProgressSeries}
            onClick={() => onNavigate('/analytics')}
          />
          <KpiSparkTile
            icon={ClipboardCheck}
            label="Tasks completed"
            value={tasksCompleted}
            sparkValues={[
              stats.taskBreakdown.lessons,
              stats.taskBreakdown.quizzes,
              stats.taskBreakdown.codingChallenges,
              stats.taskBreakdown.exams,
            ]}
          />
          <KpiSparkTile
            icon={CheckCircle2}
            label="Average score"
            value={stats.completedExams > 0 ? `${Math.round(stats.averageScore)}%` : '—'}
            delta={stats.completedExams > 0 ? `${stats.completedExams} graded` : undefined}
            deltaTone="lavender"
            sparkValues={[]}
            onClick={() => onNavigate('/exams')}
          />
        </div>

        {/* Primary Smooth Area Trend Chart (Image 1 + Image 2 tooltip chip) */}
        <ShellCard
          title="Study activity"
          subtitle={
            activityHoursTotal > 0
              ? `${activityHoursTotal.toFixed(1)} hours logged across ${range}`
              : 'Real hours logged from courses and assessments'
          }
          action={
            <button
              type="button"
              onClick={() => onNavigate('/analytics')}
              className="text-xs font-medium text-qg-lavender-ink hover:underline cursor-pointer"
            >
              Full analytics
            </button>
          }
        >
          <AreaTrendChart
            labels={stats.hourlyActivity.map((b) => b.day)}
            series={[
              {
                id: 'hours',
                label: 'Study hours',
                color: '#224228',
                fillOpacity: 0.16,
                values: sparkHours,
              },
            ]}
            unit="h"
            height={210}
            emptyTitle="No study hours logged yet"
            emptyDescription="Watch a course lesson or complete an exam to see your activity curve here."
          />
        </ShellCard>

        {/* Middle 2-col row: Task breakdown + Device readiness */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <ShellCard
            className="lg:col-span-7"
            title="Completed by type"
            subtitle="Distribution of finished learning items"
            action={
              <SegmentedControl
                value={breakdownMode}
                onChange={setBreakdownMode}
                ariaLabel="Chart display mode"
                options={[
                  { value: 'count', label: 'Count' },
                  { value: 'percentage', label: 'Share' },
                ]}
              />
            }
          >
            <StackedBarChart
              data={stackedData}
              mode={breakdownMode}
              segments={[
                { key: 'lessons', label: 'Lessons', color: '#2A72DE' },
                { key: 'quizzes', label: 'Quizzes', color: '#224228' },
                { key: 'coding', label: 'Coding', color: '#5C6F5D' },
                { key: 'exams', label: 'Exams', color: '#AF751B' },
              ]}
            />
          </ShellCard>

          <ShellCard
            className="lg:col-span-5"
            title="Device readiness"
            subtitle="Quick check before proctored exams"
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={runRealDeviceCheck}
                isLoading={checkingDevices}
              >
                Check devices
              </Button>
            }
          >
            <div className="flex flex-col gap-2.5">
              {[
                {
                  icon: UserCheck,
                  label: 'Account',
                  status: deviceCheck.session,
                  detail: deviceCheck.session === 'idle' ? 'Signed in' : deviceCheck.session === 'ok' ? 'Verified session' : 'Sign in required',
                },
                {
                  icon: Mic,
                  label: 'Microphone',
                  status: deviceCheck.mic,
                  detail: deviceCheck.micDetail,
                },
                {
                  icon: Camera,
                  label: 'Camera',
                  status: deviceCheck.camera,
                  detail: deviceCheck.cameraDetail,
                },
                {
                  icon: Wifi,
                  label: 'Connection',
                  status: deviceCheck.network,
                  detail: deviceCheck.netDetail,
                },
              ].map((row) => {
                const Icon = row.icon;
                const badgeTone =
                  row.status === 'ok' ? 'mint' : row.status === 'warn' ? 'amber' : 'neutral';
                const badgeText =
                  row.status === 'ok' ? 'Ready' : row.status === 'warn' ? 'Check' : 'Idle';
                return (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-tile bg-qg-mutedSurface/60 border border-qg-line/80"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-[10px] bg-qg-surface border border-qg-line flex items-center justify-center text-qg-secondary shrink-0">
                        <Icon className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-qg-ink leading-tight">{row.label}</p>
                        <p className="text-[11.5px] text-qg-muted truncate mt-0.5">{row.detail}</p>
                      </div>
                    </div>
                    <StatusBadge tone={badgeTone} dot>
                      {badgeText}
                    </StatusBadge>
                  </div>
                );
              })}
            </div>
          </ShellCard>
        </div>

        {/* Bottom 2-col row: Top courses (Image 1 striped progress rows) + Upcoming exams */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
          <ShellCard
            title="Top courses"
            action={
              <Button variant="secondary" size="sm" onClick={() => onNavigate('/courses')}>
                All courses
              </Button>
            }
          >
            {courses.length === 0 ? (
              <EmptyState
                icon={BookOpen}
                title="No courses yet"
                description="Generate an AI study course from any topic or YouTube playlist."
                compact
                action={
                  <Button variant="primary" size="sm" onClick={() => onNavigate('/create-course')}>
                    Create course
                  </Button>
                }
              />
            ) : (
              <div className="flex flex-col gap-4">
                {courses.slice(0, 5).map((course, idx) => {
                  const tones = ['lavender', 'sky', 'mint', 'amber', 'peach'] as const;
                  const meta = `${course.modules.completed}/${course.modules.total} lessons · ${Math.round(course.progress || 0)}%`;
                  return (
                    <StripedProgressRow
                      key={course.id}
                      label={course.title}
                      meta={meta}
                      percent={Number(course.progress || 0)}
                      tone={tones[idx % tones.length]}
                      onClick={() => onNavigate(`/course/${course.id}`)}
                    />
                  );
                })}
              </div>
            )}
          </ShellCard>

          <ShellCard
            title="Upcoming exams"
            action={
              <Button variant="secondary" size="sm" onClick={() => onNavigate('/exams')}>
                All exams
              </Button>
            }
          >
            {assignments.length === 0 ? (
              <EmptyState
                icon={ShieldCheck}
                title="No exams assigned"
                description="New quizzes and proctored assessments will appear here."
                compact
              />
            ) : (
              <div className="flex flex-col gap-2.5">
                {assignments.slice(0, 4).map((exam) => {
                  const submitted =
                    exam.enrollmentStatus === 'submitted' || exam.enrollmentStatus === 'completed';
                  const pendingRecheck = exam.recheckStatus === 'pending' && !submitted;
                  const tone = submitted
                    ? 'mint'
                    : pendingRecheck
                      ? 'amber'
                      : exam.priority === 'high'
                        ? 'peach'
                        : 'lavender';
                  const label = submitted
                    ? 'Submitted'
                    : pendingRecheck
                      ? 'Pending approval'
                      : exam.durationMinutes
                        ? `${exam.durationMinutes} min`
                        : 'Scheduled';
                  const dateLabel =
                    exam.date instanceof Date && !Number.isNaN(exam.date.getTime())
                      ? formatDateShort(exam.date)
                      : 'Unscheduled';

                  return (
                    <button
                      key={exam.id}
                      type="button"
                      onClick={() => onNavigate('/exams')}
                      className="w-full text-left flex items-center justify-between gap-3 p-3 rounded-tile border border-qg-line bg-qg-surface hover:bg-qg-mutedSurface/60 hover:border-qg-line-strong transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-9 h-9 rounded-[11px] border flex items-center justify-center shrink-0 ${
                            pendingRecheck
                              ? 'bg-qg-amber-tint border-qg-amber-soft text-qg-amber-ink'
                              : submitted
                                ? 'bg-qg-mint-tint border-qg-mint-soft text-qg-mint-ink'
                                : 'bg-qg-lavender-tint border-qg-lavender-soft text-qg-lavender-ink'
                          }`}
                        >
                          {pendingRecheck ? (
                            <AlertCircle className="w-4 h-4" aria-hidden="true" />
                          ) : submitted ? (
                            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <Calendar className="w-4 h-4" aria-hidden="true" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-[13.5px] font-medium text-qg-ink truncate">
                            {exam.title}
                          </p>
                          <p className="text-[11.5px] text-qg-muted flex items-center gap-2 mt-0.5 min-w-0">
                            <span className="truncate">{exam.courseName}</span>
                            <span aria-hidden="true" className="shrink-0">·</span>
                            <span className="inline-flex items-center gap-1 tabular-nums whitespace-nowrap shrink-0">
                              <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                              {dateLabel}
                            </span>
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StatusBadge tone={tone} dot={pendingRecheck}>
                          {label}
                        </StatusBadge>
                        <ArrowRight
                          className="w-3.5 h-3.5 text-qg-faint group-hover:text-qg-ink transition-colors hidden sm:block"
                          aria-hidden="true"
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </ShellCard>
        </div>
      </div>
    </DashboardLayout>
  );
};
