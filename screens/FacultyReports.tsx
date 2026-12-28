import React, { useEffect, useState } from 'react';
import {
  BarChart2,
  Calendar,
  ExternalLink,
  FileText,
  Loader2,
  Search,
  Users,
} from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import {
  Button,
  EmptyState,
  Pagination,
  SkeletonCardGrid,
  StatusBadge,
} from '../components/ui';
import { usePagination } from '../hooks/usePagination';
import { User } from '../types';
import { useAuth } from '../services/authContext';
import { toAppRole } from '../services/roles';
import { examsAPI } from '../services/apiService';

interface FacultyReportsProps {
  onNavigate: (path: string) => void;
}

export const FacultyReportsScreen: React.FC<FacultyReportsProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const [exams, setExams] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const facultyUser: User = {
    id: String(authUser?.id || ''),
    name: authUser
      ? `${authUser.first_name || ''} ${authUser.last_name || ''}`.trim() || authUser.username
      : 'Faculty',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  useEffect(() => {
    const fetchReports = async () => {
      try {
        setLoading(true);
        const data = await examsAPI.getMyExams();
        setExams(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error('Failed to fetch reports:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchReports();
  }, []);

  const filteredExams = exams.filter(
    (e) =>
      (e.title || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (e.course_name || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  const pager = usePagination(filteredExams, 6, searchQuery);
  const closedCount = exams.filter((e) => e.status === 'closed').length;

  return (
    <DashboardLayout currentUser={facultyUser} onNavigate={onNavigate} currentPath="/reports">
      <div className="flex flex-col gap-5 pb-10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight leading-tight">
              Reports
            </h1>
            <p className="text-[13px] text-qg-muted mt-0.5 tabular-nums">
              {exams.length} exams · {closedCount} completed
            </p>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-qg-faint absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              placeholder="Search exams…"
              aria-label="Search reports"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-9 pl-8 pr-3 w-full sm:w-64 rounded-[10px] border border-qg-line bg-qg-surface text-[13px] text-qg-ink placeholder:text-qg-faint focus:outline-none focus:border-qg-lavender"
            />
          </div>
        </div>

        {loading ? (
          <SkeletonCardGrid count={6} />
        ) : filteredExams.length === 0 ? (
          <div className="bg-qg-surface rounded-card border border-qg-line p-8">
            <EmptyState
              icon={FileText}
              title="No reports found"
              description="No exams match your search."
            />
          </div>
        ) : (
          <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {pager.pageItems.map((exam) => {
              const tone =
                exam.status === 'closed'
                  ? 'sky'
                  : exam.status === 'active'
                    ? 'mint'
                    : exam.status === 'published'
                      ? 'lavender'
                      : 'neutral';
              const label =
                exam.status === 'closed'
                  ? 'Completed'
                  : exam.status === 'active'
                    ? 'Live'
                    : exam.status === 'published'
                      ? 'Published'
                      : 'Draft';

              return (
                <article
                  key={exam.id}
                  onClick={() => onNavigate(`/exam-analytics?id=${exam.id}`)}
                  className="bg-qg-surface rounded-card border border-qg-line hover:border-qg-line-strong transition-colors p-5 flex flex-col gap-4 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-3">
                    <StatusBadge tone={tone} dot pulse={exam.status === 'active'}>
                      {label}
                    </StatusBadge>
                    <ExternalLink className="w-4 h-4 text-qg-faint shrink-0" aria-hidden="true" />
                  </div>

                  <div>
                    <h2 className="font-display text-[15px] font-semibold text-qg-ink leading-snug">
                      {exam.title}
                    </h2>
                    <p className="text-xs text-qg-muted mt-0.5">{exam.course_name || 'General'}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-qg-muted tabular-nums pt-3 border-t border-qg-line">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-qg-faint" aria-hidden="true" />
                      {exam.enrolled_count || 0} students
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-qg-faint" aria-hidden="true" />
                      {exam.start_time
                        ? new Intl.DateTimeFormat(undefined, {
                            month: 'short',
                            day: 'numeric',
                          }).format(new Date(exam.start_time))
                        : '—'}
                    </span>
                  </div>

                  <Button
                    variant="secondary"
                    size="sm"
                    fullWidth
                    leftIcon={<BarChart2 className="w-3.5 h-3.5" />}
                    onClick={(e) => {
                      e.stopPropagation();
                      onNavigate(`/exam-analytics?id=${exam.id}`);
                    }}
                  >
                    Open analytics
                  </Button>
                </article>
              );
            })}
          </div>
          <Pagination
            currentPage={pager.currentPage}
            totalItems={pager.totalItems}
            pageSize={pager.pageSize}
            onPageChange={pager.setPage}
            onPageSizeChange={pager.setPageSize}
            pageSizeOptions={[6, 12, 24]}
            itemLabel="reports"
          />
          </>
        )}
      </div>
    </DashboardLayout>
  );
};
