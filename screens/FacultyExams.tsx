import React, { useEffect, useState } from 'react';
import {
  BarChart2,
  Calendar,
  Clock,
  Eye,
  FileText,
  Loader2,
  MonitorPlay,
  Plus,
  Search,
  Users,
} from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import {
  Button,
  EmptyState,
  Pagination,
  SkeletonTable,
  StatusBadge,
  UnderlineTabs,
} from '../components/ui';
import { usePagination } from '../hooks/usePagination';
import { User, Exam } from '../types';
import { examsAPI } from '../services/apiService';
import { useAuth } from '../services/authContext';
import { toAppRole } from '../services/roles';

interface FacultyExamsProps {
  onNavigate: (path: string) => void;
}

type ExamTab = 'all' | 'Live' | 'Scheduled' | 'Completed' | 'Draft';

export const FacultyExamsScreen: React.FC<FacultyExamsProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusTab, setStatusTab] = useState<ExamTab>('all');

  const user: User = {
    id: String(authUser?.id || ''),
    name: authUser
      ? `${authUser.first_name || ''} ${authUser.last_name || ''}`.trim() || authUser.username
      : 'Faculty',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  useEffect(() => {
    const fetchExams = async () => {
      try {
        setLoading(true);
        const data = await examsAPI.getMyExams();
        setExams(
          (Array.isArray(data) ? data : []).map((item: any) => ({
            id: String(item.id),
            title: item.title,
            courseName: item.course_name || 'General',
            date: item.start_time,
            status:
              item.status === 'published'
                ? 'Scheduled'
                : item.status === 'active'
                  ? 'Live'
                  : item.status === 'closed'
                    ? 'Completed'
                    : 'Draft',
            totalStudents: item.enrolled_count || 0,
            durationMinutes: item.duration_minutes || 0,
            questionCount: item.question_count || 0,
          }))
        );
      } catch (err) {
        console.error('Failed to fetch faculty exams:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchExams();
  }, []);

  const filtered = exams.filter((e) => {
    const matchTab = statusTab === 'all' || e.status === statusTab;
    const q = searchQuery.trim().toLowerCase();
    const matchSearch =
      !q ||
      e.title.toLowerCase().includes(q) ||
      (e.courseName || '').toLowerCase().includes(q);
    return matchTab && matchSearch;
  });

  const pager = usePagination(filtered, 8, `${statusTab}-${searchQuery}`);

  const toneFor = (status: Exam['status']) =>
    status === 'Live'
      ? 'mint'
      : status === 'Scheduled'
        ? 'lavender'
        : status === 'Completed'
          ? 'sky'
          : 'neutral';

  return (
    <DashboardLayout currentUser={user} onNavigate={onNavigate} currentPath="/faculty-exams">
      <div className="flex flex-col gap-5 pb-10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight leading-tight">
              Exams
            </h1>
            <p className="text-[13px] text-qg-muted mt-0.5">
              Create, monitor, and review proctored assessments.
            </p>
          </div>
          <Button
            variant="accent"
            size="sm"
            className="h-9"
            leftIcon={<Plus className="w-4 h-4" />}
            onClick={() => onNavigate('/faculty-exams/create')}
          >
            New exam
          </Button>
        </div>

        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <UnderlineTabs<ExamTab>
            value={statusTab}
            onChange={setStatusTab}
            items={[
              { value: 'all', label: 'All', count: exams.length },
              { value: 'Live', label: 'Live', count: exams.filter((e) => e.status === 'Live').length },
              { value: 'Scheduled', label: 'Scheduled', count: exams.filter((e) => e.status === 'Scheduled').length },
              { value: 'Completed', label: 'Completed', count: exams.filter((e) => e.status === 'Completed').length },
              { value: 'Draft', label: 'Draft', count: exams.filter((e) => e.status === 'Draft').length },
            ]}
          />
          <div className="relative pb-1">
            <Search className="w-3.5 h-3.5 text-qg-faint absolute left-3 top-[13px]" aria-hidden="true" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search exams…"
              aria-label="Search exams"
              className="h-9 pl-8 pr-3 w-full md:w-64 rounded-[10px] border border-qg-line bg-qg-surface text-[13px] text-qg-ink placeholder:text-qg-faint focus:outline-none focus:border-qg-lavender"
            />
          </div>
        </div>

        {loading ? (
          <SkeletonTable rows={6} cols={7} />
        ) : filtered.length === 0 ? (
          <div className="bg-qg-surface rounded-card border border-qg-line p-8">
            <EmptyState
              icon={FileText}
              title="No exams found"
              description={
                searchQuery || statusTab !== 'all'
                  ? 'No exams match your current filters.'
                  : 'Create your first assessment to enroll students and enable proctoring.'
              }
              action={
                !searchQuery && statusTab === 'all' ? (
                  <Button variant="accent" size="sm" onClick={() => onNavigate('/faculty-exams/create')}>
                    Create exam
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="bg-qg-surface rounded-card border border-qg-line overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-qg-line bg-qg-sidebar/60 text-xs font-medium text-qg-muted">
                    <th className="px-5 py-3">Exam</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Students</th>
                    <th className="px-4 py-3">Questions</th>
                    <th className="px-4 py-3">Duration</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-qg-line text-[13px]">
                  {pager.pageItems.map((exam) => {
                    const formattedDate = exam.date
                      ? new Intl.DateTimeFormat(undefined, {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        }).format(new Date(exam.date))
                      : '—';
                    return (
                      <tr key={exam.id} className="hover:bg-qg-mutedSurface/40 transition-colors">
                        <td className="px-5 py-3.5 min-w-[220px]">
                          <p className="font-medium text-qg-ink">{exam.title}</p>
                          <p className="text-xs text-qg-muted mt-0.5">{exam.courseName}</p>
                        </td>
                        <td className="px-4 py-3.5 text-qg-secondary whitespace-nowrap tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-qg-faint" aria-hidden="true" />
                            {formattedDate}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-qg-secondary tabular-nums whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-qg-faint" aria-hidden="true" />
                            {exam.totalStudents || 0}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-qg-secondary tabular-nums whitespace-nowrap">
                          {exam.questionCount || 0}
                        </td>
                        <td className="px-4 py-3.5 text-qg-secondary tabular-nums whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-qg-faint" aria-hidden="true" />
                            {exam.durationMinutes}m
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <StatusBadge tone={toneFor(exam.status)} dot pulse={exam.status === 'Live'}>
                            {exam.status}
                          </StatusBadge>
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              leftIcon={<MonitorPlay className="w-3.5 h-3.5" />}
                              onClick={() => onNavigate('/ai-proctoring')}
                            >
                              Monitor
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              leftIcon={<BarChart2 className="w-3.5 h-3.5" />}
                              onClick={() => onNavigate(`/exam-analytics?id=${exam.id}`)}
                            >
                              Analytics
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="px-5 pb-4">
              <Pagination
                currentPage={pager.currentPage}
                totalItems={pager.totalItems}
                pageSize={pager.pageSize}
                onPageChange={pager.setPage}
                onPageSizeChange={pager.setPageSize}
                pageSizeOptions={[8, 15, 30]}
                itemLabel="exams"
              />
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
};
