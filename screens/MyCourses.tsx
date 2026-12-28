import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  MoreVertical,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Youtube,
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
import { SmartCourse, CourseStatus, User } from '../types';
import { useCourses } from '../services/courseContext';
import { useAuth } from '../services/authContext';

interface MyCoursesScreenProps {
  onNavigate: (path: string) => void;
}

const STATUS_TABS: { label: string; value: CourseStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'In progress', value: 'in_progress' },
  { label: 'Completed', value: 'completed' },
  { label: 'Not started', value: 'not_started' },
  { label: 'Paused', value: 'paused' },
];

function formatDuration(duration: string): string {
  const parts = (duration || '').split(':');
  if (parts.length === 3) {
    const hrs = parseInt(parts[0], 10);
    const mins = parseInt(parts[1], 10);
    if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
    return `${mins}m`;
  }
  return duration || '—';
}

function statusMeta(status: CourseStatus) {
  switch (status) {
    case 'in_progress':
      return { label: 'In progress', tone: 'lavender' as const };
    case 'completed':
      return { label: 'Completed', tone: 'mint' as const };
    case 'paused':
      return { label: 'Paused', tone: 'amber' as const };
    default:
      return { label: 'Not started', tone: 'neutral' as const };
  }
}

export const MyCoursesScreen: React.FC<MyCoursesScreenProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const user: User = {
    id: String(authUser?.id || ''),
    name: authUser
      ? `${authUser.first_name || ''} ${authUser.last_name || ''}`.trim() || authUser.username
      : 'Student',
    email: authUser?.email || '',
    role: 'student',
  };

  const { courses, isLoading, error, refreshCourses, deleteCourse, updateCourse } = useCourses();
  const [activeFilter, setActiveFilter] = useState<CourseStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'oldest' | 'alpha' | 'progress'>('recent');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(9);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredCourses = useMemo(() => {
    let result = [...courses];
    if (activeFilter !== 'all') result = result.filter((c) => c.status === activeFilter);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter((c) => c.title.toLowerCase().includes(q));
    }
    if (sortBy === 'oldest') result.reverse();
    else if (sortBy === 'alpha') result.sort((a, b) => a.title.localeCompare(b.title));
    else if (sortBy === 'progress') result.sort((a, b) => (b.progress || 0) - (a.progress || 0));
    return result;
  }, [courses, activeFilter, searchQuery, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredCourses.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedCourses = filteredCourses.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize
  );

  return (
    <DashboardLayout currentUser={user} onNavigate={onNavigate} currentPath="/courses">
      <div className="flex flex-col gap-5 pb-10">
        {/* Header */}
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight leading-tight mb-3">
              My Courses
            </h1>
            <UnderlineTabs<CourseStatus | 'all'>
              value={activeFilter}
              onChange={(v) => {
                setActiveFilter(v);
                setCurrentPage(1);
              }}
              items={STATUS_TABS.map((t) => ({
                value: t.value,
                label: t.label,
                count:
                  t.value === 'all'
                    ? courses.length
                    : courses.filter((c) => c.status === t.value).length,
              }))}
            />
          </div>

          <div className="flex items-center gap-2 shrink-0 pb-1.5 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-qg-faint absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search courses…"
                aria-label="Search courses"
                className="h-9 pl-8 pr-3 w-44 sm:w-52 rounded-[10px] border border-qg-line bg-qg-surface text-[13px] text-qg-ink placeholder:text-qg-faint focus:outline-none focus:border-qg-lavender"
              />
            </div>
            <select
              aria-label="Sort courses"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="h-9 px-3 rounded-[10px] border border-qg-line bg-qg-surface text-[13px] text-qg-secondary focus:outline-none focus:border-qg-lavender cursor-pointer"
            >
              <option value="recent">Recent first</option>
              <option value="oldest">Oldest first</option>
              <option value="alpha">Title A–Z</option>
              <option value="progress">Progress</option>
            </select>
            <SegmentedControl
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'grid', label: 'Cards' },
                { value: 'list', label: 'List' },
              ]}
            />
            <Button
              variant="primary"
              size="sm"
              className="h-9"
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              onClick={() => onNavigate('/create-course')}
            >
              New course
            </Button>
          </div>
        </div>

        {/* Body */}
        {isLoading ? (
          viewMode === 'grid' ? <SkeletonCardGrid count={6} /> : <SkeletonTable rows={5} cols={5} />
        ) : error ? (
          <div className="bg-qg-surface rounded-card border border-qg-line p-8">
            <EmptyState
              icon={AlertCircle}
              title="Courses could not load"
              description={error}
              action={
                <Button variant="primary" size="sm" onClick={refreshCourses}>
                  Try again
                </Button>
              }
            />
          </div>
        ) : paginatedCourses.length === 0 ? (
          <div className="bg-qg-surface rounded-card border border-qg-line p-8">
            <EmptyState
              icon={BookOpen}
              title="No courses found"
              description={
                activeFilter !== 'all' || searchQuery
                  ? 'No courses match your current filters.'
                  : 'Paste a YouTube link to generate your first structured study plan.'
              }
              action={
                activeFilter === 'all' && !searchQuery ? (
                  <Button variant="primary" size="sm" onClick={() => onNavigate('/create-course')}>
                    Create course
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {paginatedCourses.map((course) => {
              const st = statusMeta(course.status);
              const menuOpen = openMenuId === course.id;
              return (
                <article
                  key={course.id}
                  className="bg-qg-surface rounded-card border border-qg-line hover:border-qg-line-strong transition-colors overflow-hidden flex flex-col cursor-pointer group"
                  onClick={() => onNavigate(`/course/${course.id}`)}
                >
                  <div className="relative aspect-[16/9] bg-qg-mutedSurface overflow-hidden">
                    {course.thumbnail && (
                      <img
                        src={course.thumbnail}
                        alt={course.title}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    )}
                    <div className="absolute top-3 left-3">
                      <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                    </div>
                    <div
                      className="absolute top-3 right-3 z-10"
                      ref={menuOpen ? menuRef : undefined}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        aria-label={`Actions for ${course.title}`}
                        onClick={() => setOpenMenuId(menuOpen ? null : course.id)}
                        className="w-8 h-8 rounded-full bg-qg-surface/90 border border-qg-line text-qg-ink flex items-center justify-center hover:bg-qg-surface cursor-pointer"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                      {menuOpen && (
                        <CourseMenu
                          course={course}
                          onOpen={() => onNavigate(`/course/${course.id}`)}
                          onUpdate={(patch) => {
                            updateCourse(course.id, patch);
                            setOpenMenuId(null);
                          }}
                          onDelete={() => {
                            deleteCourse(course.id);
                            setOpenMenuId(null);
                          }}
                        />
                      )}
                    </div>
                    <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-qg-ink/80 text-white text-[11px] font-medium tabular-nums">
                      {formatDuration(course.videoDuration)}
                    </span>
                  </div>

                  <div className="p-4 flex-1 flex flex-col gap-3">
                    <h2 className="font-display text-[16px] font-medium text-qg-ink leading-[1.45] line-clamp-2">
                      {course.title}
                    </h2>

                    <div className="flex items-center gap-3 text-xs text-qg-muted">
                      <span className="inline-flex items-center gap-1">
                        <Youtube className="w-3.5 h-3.5 text-qg-peach" aria-hidden="true" />
                        Video course
                      </span>
                      {course.startDate && (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Calendar className="w-3 h-3" aria-hidden="true" />
                          {course.startDate}
                        </span>
                      )}
                    </div>

                    <div className="mt-auto space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-qg-muted">
                          {course.modules.completed}/{course.modules.total} lessons
                        </span>
                        <span className="font-medium text-qg-ink tabular-nums">
                          {Math.round(course.progress || 0)}%
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full qg-striped-track bg-qg-mutedSurface/60 overflow-hidden">
                        {course.progress > 0 && (
                          <div
                            className="h-full rounded-full bg-qg-lavender"
                            style={{ width: `${Math.max(4, Math.min(100, course.progress))}%` }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {paginatedCourses.map((course) => {
              const st = statusMeta(course.status);
              const menuOpen = openMenuId === course.id;
              return (
                <article
                  key={course.id}
                  onClick={() => onNavigate(`/course/${course.id}`)}
                  className="bg-qg-surface rounded-card border border-qg-line hover:border-qg-line-strong transition-colors p-4 flex flex-col md:flex-row md:items-center gap-4 cursor-pointer"
                >
                  <div className="relative w-full md:w-44 aspect-[16/9] rounded-xl overflow-hidden bg-qg-mutedSurface shrink-0">
                    {course.thumbnail && (
                      <img
                        src={course.thumbnail}
                        alt={course.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    )}
                    <span className="absolute inset-0 flex items-center justify-center bg-slate-950/15">
                      <span className="w-8 h-8 rounded-full bg-white/95 flex items-center justify-center">
                        <Play className="w-3.5 h-3.5 text-qg-ink ml-0.5 fill-current" />
                      </span>
                    </span>
                  </div>

                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="font-display text-[15px] font-semibold text-qg-ink truncate">
                        {course.title}
                      </h2>
                      <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-qg-muted tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-qg-faint" aria-hidden="true" />
                        {formatDuration(course.videoDuration)}
                      </span>
                      <span>Lessons {course.modules.completed}/{course.modules.total}</span>
                      <span>Quizzes {course.quizzes.completed}/{course.quizzes.total}</span>
                      <span>Coding {course.codingChallenges.completed}/{course.codingChallenges.total}</span>
                    </div>
                    <div className="flex items-center gap-3 max-w-sm">
                      <div className="flex-1 h-2 rounded-full qg-striped-track bg-qg-mutedSurface/60 overflow-hidden">
                        {course.progress > 0 && (
                          <div
                            className="h-full rounded-full bg-qg-lavender"
                            style={{ width: `${Math.max(4, Math.min(100, course.progress))}%` }}
                          />
                        )}
                      </div>
                      <span className="text-xs font-medium text-qg-ink tabular-nums">
                        {Math.round(course.progress || 0)}%
                      </span>
                    </div>
                  </div>

                  <div
                    className="relative shrink-0 self-end md:self-center"
                    ref={menuOpen ? menuRef : undefined}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      aria-label={`Actions for ${course.title}`}
                      onClick={() => setOpenMenuId(menuOpen ? null : course.id)}
                      className="w-8 h-8 rounded-lg border border-qg-line text-qg-secondary hover:text-qg-ink hover:bg-qg-mutedSurface flex items-center justify-center cursor-pointer"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                    {menuOpen && (
                      <CourseMenu
                        course={course}
                        onOpen={() => onNavigate(`/course/${course.id}`)}
                        onUpdate={(patch) => {
                          updateCourse(course.id, patch);
                          setOpenMenuId(null);
                        }}
                        onDelete={() => {
                          deleteCourse(course.id);
                          setOpenMenuId(null);
                        }}
                      />
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        {filteredCourses.length > 0 && (
          <Pagination
            currentPage={safePage}
            totalItems={filteredCourses.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
            pageSizeOptions={[6, 9, 18, 36]}
            itemLabel={filteredCourses.length === 1 ? 'course' : 'courses'}
          />
        )}
      </div>
    </DashboardLayout>
  );
};

const CourseMenu: React.FC<{
  course: SmartCourse;
  onOpen: () => void;
  onUpdate: (patch: Partial<SmartCourse>) => void;
  onDelete: () => void;
}> = ({ course, onOpen, onUpdate, onDelete }) => (
  <div className="absolute right-0 top-10 w-44 bg-qg-surface border border-qg-line rounded-xl shadow-qg-popover py-1 z-30">
    <button
      type="button"
      onClick={onOpen}
      className="w-full px-3 py-2 text-left text-[13px] text-qg-ink hover:bg-qg-mutedSurface flex items-center gap-2 cursor-pointer"
    >
      <ExternalLink className="w-3.5 h-3.5 text-qg-faint" />
      Open course
    </button>
    {course.status === 'in_progress' && (
      <button
        type="button"
        onClick={() => onUpdate({ status: 'paused' })}
        className="w-full px-3 py-2 text-left text-[13px] text-qg-ink hover:bg-qg-mutedSurface flex items-center gap-2 cursor-pointer"
      >
        <Pause className="w-3.5 h-3.5 text-qg-faint" />
        Pause
      </button>
    )}
    {course.status === 'paused' && (
      <button
        type="button"
        onClick={() => onUpdate({ status: 'in_progress' })}
        className="w-full px-3 py-2 text-left text-[13px] text-qg-ink hover:bg-qg-mutedSurface flex items-center gap-2 cursor-pointer"
      >
        <RotateCcw className="w-3.5 h-3.5 text-qg-faint" />
        Resume
      </button>
    )}
    <div className="my-1 border-t border-qg-line" />
    <button
      type="button"
      onClick={onDelete}
      className="w-full px-3 py-2 text-left text-[13px] text-qg-peach-ink hover:bg-qg-peach-tint flex items-center gap-2 cursor-pointer"
    >
      <Trash2 className="w-3.5 h-3.5" />
      Delete
    </button>
  </div>
);
