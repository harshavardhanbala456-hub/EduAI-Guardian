import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart2,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Code2,
  FileText,
  LayoutGrid,
  List,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Trophy,
} from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import {
  Button,
  EmptyState,
  Pagination,
  SegmentedControl,
  SkeletonCardGrid,
  SkeletonTable,
  StatusBadge,
  UnderlineTabs,
} from '../components/ui';
import { usePagination } from '../hooks/usePagination';
import { User, Exam } from '../types';
import { examsAPI } from '../services/apiService';
import { useAuth } from '../services/authContext';

interface ExamsScreenProps {
  onNavigate: (path: string) => void;
}

interface ExtendedExam extends Exam {
  enrollmentStatus: string | null;
  totalMarks: number;
  passingMarks: number;
  questionCount: number;
  endTime: string;
  recheckStatus?: string;
  isPaused?: boolean;
  isBlocked?: boolean;
}

type FilterId = 'all' | 'not_attempted' | 'in_progress' | 'submitted';

const formatDate = (iso?: string | Date) => {
  if (!iso) return 'Unscheduled';
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unscheduled';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(d);
};

export const ExamsScreen: React.FC<ExamsScreenProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const [activeFilter, setActiveFilter] = useState<FilterId>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [exams, setExams] = useState<ExtendedExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'title' | 'order'>('order');
  const [enrollingId, setEnrollingId] = useState<string | null>(null);
  const [fetchingResultId, setFetchingResultId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const user: User = {
    id: String(authUser?.id || ''),
    name: authUser
      ? `${authUser.first_name || ''} ${authUser.last_name || ''}`.trim() || authUser.username
      : 'Student',
    email: authUser?.email || '',
    role: 'student',
  };

  const fetchExams = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await examsAPI.getMyExams();
      const rows = Array.isArray(data) ? data : [];
      setExams(
        rows.map((item: any) => ({
          id: String(item.id),
          title: item.title,
          description: item.description,
          date: item.start_time,
          endTime: item.end_time,
          durationMinutes: item.duration_minutes || 60,
          status: 'Scheduled',
          courseName: item.course_name || 'General',
          enrollmentId: item.enrollment_id?.toString(),
          enrollmentStatus: item.enrollment_status,
          recheckStatus: item.recheck_status || 'none',
          isPaused: Boolean(item.is_paused),
          isBlocked: Boolean(item.is_blocked),
          questionCount: item.question_count || 0,
          totalMarks: Math.round(item.total_marks || 100),
          passingMarks: Math.round(item.passing_marks || 40),
        }))
      );
    } catch (err: any) {
      setError(err?.message || 'Unable to load exams. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchExams();
  }, []);

  const handleAttemptExam = async (examId: string, currentEnrollmentId?: string) => {
    try {
      setActionError(null);
      sessionStorage.removeItem('completed_exam_result_guard');
      setEnrollingId(examId);
      let enrollmentId = currentEnrollmentId;
      if (!enrollmentId) {
        const enrollment = await examsAPI.enrollInExam(examId);
        enrollmentId = enrollment?.id?.toString();
      }
      onNavigate(`/proctoring?examId=${examId}${enrollmentId ? `&enrollmentId=${enrollmentId}` : ''}`);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to open exam session.');
    } finally {
      setEnrollingId(null);
    }
  };

  const handleViewResult = async (examId: string) => {
    try {
      setActionError(null);
      setFetchingResultId(examId);
      const data = await examsAPI.getExamResultsDetail(examId);
      const studentRecord = data.students?.[0];
      if (!studentRecord) throw new Error('No submission record found for this exam.');

      const mappedQuestions = Array.isArray(studentRecord.questions)
        ? studentRecord.questions.map((q: any) => ({
            id: q.id,
            text: q.text,
            type: q.type === 'mcq' ? 'Multiple Choice' : 'Coding Challenge',
            userAnswerId: q.userAnswerId,
            correctAnswerId: q.correctAnswerId,
            options: q.options || [],
            explanation: q.explanation || '',
          }))
        : [];

      const correctCount = mappedQuestions.filter(
        (q: any) => q.userAnswerId === q.correctAnswerId
      ).length;

      const serverResult = {
        examTitle: data.exam?.title || 'Exam result',
        completedAt: studentRecord.submitted_at || new Date().toISOString(),
        score: Math.round(studentRecord.percentage || 0),
        totalQuestions: mappedQuestions.length || data.exam?.question_count || 0,
        correctAnswers: correctCount,
        timeSpent: `${Math.floor((studentRecord.time_taken || 0) / 60)}m ${(studentRecord.time_taken || 0) % 60}s`,
        difficulty: 'Standard',
        status: studentRecord.status,
        questions: mappedQuestions,
        violations: studentRecord.violations || studentRecord.session?.violations || [],
        activities: studentRecord.activities || studentRecord.session?.activities || [],
        integrity_score: studentRecord.integrity_score ?? 100,
        proctoring: studentRecord.session
          ? {
              attentionScore: studentRecord.integrity_score ?? 100,
              checks: studentRecord.session.checks || { faceDetected: true, idVerified: true },
              timelineData: studentRecord.session.timelineData || [],
              incidents: studentRecord.session.incidents || [],
              violations: studentRecord.violations || studentRecord.session.violations || [],
              activities: studentRecord.activities || studentRecord.session.activities || [],
            }
          : {
              attentionScore: studentRecord.integrity_score ?? 100,
              checks: { faceDetected: true, idVerified: true },
              timelineData: [],
              incidents: [],
              violations: studentRecord.violations || [],
              activities: studentRecord.activities || [],
            },
      };

      localStorage.setItem('last_exam_result', JSON.stringify(serverResult));
      (window as any).lastExamResult = serverResult;
      onNavigate('/exam-results');
    } catch (err: any) {
      setActionError(err?.message || 'Unable to load exam results.');
    } finally {
      setFetchingResultId(null);
    }
  };

  const counts = {
    all: exams.length,
    not_attempted: exams.filter((e) => !e.enrollmentStatus || e.enrollmentStatus === 'enrolled').length,
    in_progress: exams.filter((e) => e.enrollmentStatus === 'started').length,
    submitted: exams.filter((e) => e.enrollmentStatus === 'submitted' || e.enrollmentStatus === 'completed').length,
  };

  const visibleExams = exams
    .filter((e) => {
      const q = searchQuery.trim().toLowerCase();
      if (q && !e.title.toLowerCase().includes(q) && !e.courseName.toLowerCase().includes(q)) {
        return false;
      }
      if (activeFilter === 'not_attempted') return !e.enrollmentStatus || e.enrollmentStatus === 'enrolled';
      if (activeFilter === 'in_progress') return e.enrollmentStatus === 'started';
      if (activeFilter === 'submitted') return e.enrollmentStatus === 'submitted' || e.enrollmentStatus === 'completed';
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'date') return new Date(a.date).getTime() - new Date(b.date).getTime();
      return a.id.localeCompare(b.id);
    });

  const examPager = usePagination(visibleExams, 6, `${activeFilter}-${searchQuery}-${sortBy}`);

  const renderStatus = (exam: ExtendedExam) => {
    const submitted = exam.enrollmentStatus === 'submitted' || exam.enrollmentStatus === 'completed';
    if (submitted) return { label: 'Submitted', tone: 'mint' as const, note: 'Result ready' };
    if (exam.recheckStatus === 'pending') {
      return {
        label: 'Waiting for approval',
        tone: 'amber' as const,
        note: 'Proctor is reviewing your session',
      };
    }
    if (exam.isBlocked) {
      return { label: 'Paused', tone: 'peach' as const, note: 'Contact your proctor to resume' };
    }
    if (exam.isPaused) {
      return { label: 'Paused', tone: 'amber' as const, note: 'Session paused for review' };
    }
    if (exam.enrollmentStatus === 'started') {
      return { label: 'In progress', tone: 'lavender' as const, note: 'Ready to resume' };
    }
    return { label: 'Not started', tone: 'neutral' as const, note: `Due ${formatDate(exam.date)}` };
  };

  const renderAction = (exam: ExtendedExam, fullWidth = true) => {
    const submitted = exam.enrollmentStatus === 'submitted' || exam.enrollmentStatus === 'completed';
    const pendingRecheck = exam.recheckStatus === 'pending' && !submitted;
    const isBusy = enrollingId === exam.id || fetchingResultId === exam.id;

    if (submitted) {
      return (
        <Button
          variant="secondary"
          size="md"
          fullWidth={fullWidth}
          isLoading={isBusy}
          leftIcon={<BarChart2 className="w-4 h-4" aria-hidden="true" />}
          onClick={() => handleViewResult(exam.id)}
        >
          View result
        </Button>
      );
    }

    if (pendingRecheck) {
      return (
        <Button variant="secondary" size="md" fullWidth={fullWidth} disabled>
          Waiting for proctor approval
        </Button>
      );
    }

    if (exam.isBlocked || exam.isPaused) {
      return (
        <Button variant="secondary" size="md" fullWidth={fullWidth} disabled>
          {exam.isBlocked ? 'Paused — contact proctor' : 'Paused for proctor review'}
        </Button>
      );
    }

    if (exam.enrollmentStatus === 'started') {
      return (
        <Button
          variant="accent"
          size="md"
          fullWidth={fullWidth}
          isLoading={isBusy}
          leftIcon={<Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />}
          onClick={() => handleAttemptExam(exam.id, exam.enrollmentId)}
        >
          Resume exam
        </Button>
      );
    }

    return (
      <Button
        variant="primary"
        size="md"
        fullWidth={fullWidth}
        isLoading={isBusy}
        leftIcon={<Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />}
        onClick={() => handleAttemptExam(exam.id, exam.enrollmentId)}
      >
        Start exam
      </Button>
    );
  };

  return (
    <DashboardLayout currentUser={user} onNavigate={onNavigate} currentPath="/exams">
      <div className="flex flex-col gap-5 pb-10">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight leading-tight mb-3">
              Exams
            </h1>
            <UnderlineTabs<FilterId>
              value={activeFilter}
              onChange={setActiveFilter}
              items={[
                { value: 'all', label: 'All', count: counts.all },
                { value: 'not_attempted', label: 'Not started', count: counts.not_attempted },
                { value: 'in_progress', label: 'In progress', count: counts.in_progress },
                { value: 'submitted', label: 'Submitted', count: counts.submitted },
              ]}
            />
          </div>

          <div className="flex items-center gap-2 shrink-0 pb-1 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-qg-faint absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search exams…"
                aria-label="Search exams"
                className="h-9 pl-8 pr-3 w-44 sm:w-52 rounded-[10px] border border-qg-line bg-qg-surface text-[13px] text-qg-ink placeholder:text-qg-faint focus:outline-none focus:border-qg-lavender"
              />
            </div>
            <select
              aria-label="Sort exams"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="h-9 px-3 rounded-[10px] border border-qg-line bg-qg-surface text-[13px] text-qg-secondary focus:outline-none focus:border-qg-lavender cursor-pointer"
            >
              <option value="order">Default order</option>
              <option value="title">Title A–Z</option>
              <option value="date">Due date</option>
            </select>
            <SegmentedControl
              value={viewMode}
              onChange={setViewMode}
              ariaLabel="Layout view"
              options={[
                { value: 'grid', label: 'Cards' },
                { value: 'list', label: 'Table' },
              ]}
            />
            <Button
              variant="secondary"
              size="sm"
              className="h-9"
              onClick={fetchExams}
              aria-label="Refresh exams"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {actionError && (
          <div
            role="alert"
            className="p-3.5 rounded-tile bg-qg-peach-tint border border-qg-peach-soft text-[13px] text-qg-peach-ink flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {loading ? (
          viewMode === 'grid' ? <SkeletonCardGrid count={6} /> : <SkeletonTable rows={5} cols={6} />
        ) : error ? (
          <div className="bg-qg-surface rounded-card border border-qg-line p-8">
            <EmptyState
              icon={AlertCircle}
              title="Could not load exams"
              description={error}
              action={
                <Button variant="primary" size="sm" onClick={fetchExams}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : visibleExams.length === 0 ? (
          <div className="bg-qg-surface rounded-card border border-qg-line p-8">
            <EmptyState
              icon={BookOpen}
              title="No exams found"
              description="No exams match your current filter or search."
            />
          </div>
        ) : viewMode === 'grid' ? (
          <div className={`grid gap-5 ${examPager.pageItems.length === 1 ? 'grid-cols-1 max-w-2xl' : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'}`}>
            {examPager.pageItems.map((exam) => {
              const st = renderStatus(exam);
              const isQuiz = /quiz|mcq/i.test(exam.title);
              return (
                <article
                  key={exam.id}
                  className="bg-qg-surface rounded-card border border-qg-line hover:border-qg-line-strong transition-colors p-5 flex flex-col gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <span
                        className={`w-10 h-10 rounded-[11px] border flex items-center justify-center shrink-0 ${
                          isQuiz
                            ? 'bg-qg-sky-tint border-qg-sky-soft text-qg-sky-ink'
                            : 'bg-qg-lavender-tint border-qg-lavender-soft text-qg-lavender-ink'
                        }`}
                      >
                        {isQuiz ? (
                          <FileText className="w-[18px] h-[18px]" aria-hidden="true" />
                        ) : (
                          <Code2 className="w-[18px] h-[18px]" aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <h2 className="font-display text-[15px] font-semibold text-qg-ink leading-snug">
                          {exam.title}
                        </h2>
                        <p className="text-xs text-qg-muted mt-0.5 truncate">{exam.courseName}</p>
                      </div>
                    </div>
                    <StatusBadge tone={st.tone} dot={exam.recheckStatus === 'pending'}>
                      {st.label}
                    </StatusBadge>
                  </div>

                  {exam.description && (
                    <p className="text-[13px] text-qg-secondary leading-relaxed">{exam.description}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-qg-muted tabular-nums pt-3 border-t border-qg-line">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-qg-faint" aria-hidden="true" />
                      {exam.durationMinutes} min
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Trophy className="w-3.5 h-3.5 text-qg-faint" aria-hidden="true" />
                      {exam.totalMarks} marks
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-qg-faint" aria-hidden="true" />
                      {formatDate(exam.date)}
                    </span>
                    {exam.questionCount > 0 && (
                      <span>{exam.questionCount} questions</span>
                    )}
                  </div>

                  <p className="text-xs text-qg-muted">{st.note}</p>

                  <div className="mt-auto">{renderAction(exam, true)}</div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="bg-qg-surface rounded-card border border-qg-line overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-qg-line bg-qg-sidebar/60 text-xs font-medium text-qg-muted">
                    <th className="px-5 py-3">Exam</th>
                    <th className="px-4 py-3">Duration</th>
                    <th className="px-4 py-3">Marks</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-qg-line text-[13px]">
                  {examPager.pageItems.map((exam) => {
                    const st = renderStatus(exam);
                    return (
                      <tr key={exam.id} className="hover:bg-qg-mutedSurface/45 transition-colors">
                        <td className="px-5 py-3.5 min-w-[220px]">
                          <p className="font-medium text-qg-ink">{exam.title}</p>
                          <p className="text-xs text-qg-muted mt-0.5">{exam.courseName}</p>
                        </td>
                        <td className="px-4 py-3.5 text-qg-secondary tabular-nums whitespace-nowrap">
                          {exam.durationMinutes} min
                        </td>
                        <td className="px-4 py-3.5 text-qg-secondary tabular-nums whitespace-nowrap">
                          {exam.totalMarks}
                        </td>
                        <td className="px-4 py-3.5 text-qg-secondary tabular-nums whitespace-nowrap">
                          {formatDate(exam.date)}
                        </td>
                        <td className="px-4 py-3.5">
                          <StatusBadge tone={st.tone} dot={exam.recheckStatus === 'pending'}>
                            {st.label}
                          </StatusBadge>
                        </td>
                        <td className="px-5 py-3.5 text-right">{renderAction(exam, false)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && !error && visibleExams.length > 0 && (
          <Pagination
            currentPage={examPager.currentPage}
            totalItems={examPager.totalItems}
            pageSize={examPager.pageSize}
            onPageChange={examPager.setPage}
            onPageSizeChange={examPager.setPageSize}
            pageSizeOptions={[6, 12, 24]}
            itemLabel={visibleExams.length === 1 ? 'exam' : 'exams'}
          />
        )}
      </div>
    </DashboardLayout>
  );
};
