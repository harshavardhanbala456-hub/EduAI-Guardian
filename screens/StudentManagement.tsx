import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Edit,
  Key,
  Search,
  Trash2,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import {
  Button,
  DrawerShell,
  EmptyState,
  InitialsAvatar,
  Input,
  ModalShell,
  Pagination,
  SkeletonTable,
  StatusBadge,
  UnderlineTabs,
} from '../components/ui';
import { usePagination } from '../hooks/usePagination';
import { User } from '../types';
import { useAuth } from '../services/authContext';
import { toAppRole } from '../services/roles';
import { usersAPI } from '../services/apiService';

interface StudentManagementProps {
  onNavigate: (path: string) => void;
}

interface Student {
  id: string;
  username: string;
  name: string;
  first_name: string;
  last_name: string;
  email: string;
  status: 'Active' | 'Inactive' | 'Pending';
  courses: string[];
  performance: number;
  grade: string;
  lastActive: string;
  enrollmentDate: string;
  avatar: string;
  face_enrolled?: boolean;
  face_reference_url?: string | null;
}

type SegmentTab = 'All' | 'Active' | 'Inactive';

export const StudentManagementScreen: React.FC<StudentManagementProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const [studentsData, setStudentsData] = useState<Student[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ msg: string; tone: 'ok' | 'err' } | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeProfile, setActiveProfile] = useState<Student | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSegment, setActiveSegment] = useState<SegmentTab>('All');

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isResetPasswordModalOpen, setIsResetPasswordModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [formData, setFormData] = useState({
    username: '',
    email: '',
    first_name: '',
    last_name: '',
    password: '',
  });

  const facultyUser: User = {
    id: String(authUser?.id || ''),
    name: authUser
      ? `${authUser.first_name || ''} ${authUser.last_name || ''}`.trim() || authUser.username
      : 'Faculty',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  const notify = (msg: string, tone: 'ok' | 'err' = 'ok') => {
    setFeedback({ msg, tone });
    window.setTimeout(() => setFeedback(null), 3500);
  };

  const fetchStudents = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await usersAPI.getStudents();
      setStudentsData(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load students.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchStudents();
  }, []);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return studentsData.filter((s) => {
      const matchesSearch =
        !q ||
        (s.name || '').toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q) ||
        (s.username || '').toLowerCase().includes(q);
      const matchesSegment = activeSegment === 'All' || s.status === activeSegment;
      return matchesSearch && matchesSegment;
    });
  }, [searchQuery, activeSegment, studentsData]);

  const pager = usePagination(filteredStudents, 10, `${searchQuery}-${activeSegment}`);

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await usersAPI.addStudent({
        ...formData,
        role: 'student',
        password_confirm: formData.password,
      });
      setIsAddModalOpen(false);
      setFormData({ username: '', email: '', first_name: '', last_name: '', password: '' });
      notify('Student added.');
      fetchStudents();
    } catch (err: any) {
      notify(err?.message || 'Failed to add student.', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent) return;
    setSubmitting(true);
    try {
      await usersAPI.updateStudent(editingStudent.id, {
        first_name: formData.first_name,
        last_name: formData.last_name,
        email: formData.email,
      });
      setIsEditModalOpen(false);
      notify('Student updated.');
      fetchStudents();
    } catch (err: any) {
      notify(err?.message || 'Failed to update student.', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteStudent = async () => {
    if (!editingStudent) return;
    setSubmitting(true);
    try {
      await usersAPI.deleteStudent(editingStudent.id);
      setIsDeleteModalOpen(false);
      setEditingStudent(null);
      if (activeProfile?.id === editingStudent.id) setActiveProfile(null);
      notify('Student removed.');
      fetchStudents();
    } catch (err: any) {
      notify(err?.message || 'Failed to remove student.', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent) return;
    setSubmitting(true);
    try {
      await usersAPI.resetPassword(editingStudent.id, formData.password);
      setIsResetPasswordModalOpen(false);
      setFormData((p) => ({ ...p, password: '' }));
      notify('Password updated.');
    } catch (err: any) {
      notify(err?.message || 'Password reset failed.', 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allPageSelected =
    pager.pageItems.length > 0 && pager.pageItems.every((s) => selectedIds.has(s.id));

  const toggleAllOnPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) pager.pageItems.forEach((s) => next.delete(s.id));
      else pager.pageItems.forEach((s) => next.add(s.id));
      return next;
    });
  };

  return (
    <DashboardLayout currentUser={facultyUser} onNavigate={onNavigate} currentPath="/students">
      <div className="flex flex-col gap-5 pb-10">
        {feedback && (
          <div
            role="status"
            aria-live="polite"
            className={`px-4 py-3 rounded-tile border text-[13px] font-medium ${
              feedback.tone === 'err'
                ? 'bg-qg-peach-tint border-qg-peach-soft text-qg-peach-ink'
                : 'bg-qg-mint-tint border-qg-mint-soft text-qg-mint-ink'
            }`}
          >
            {feedback.msg}
          </div>
        )}

        {/* Editorial Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight leading-tight">
              Students
            </h1>
            <p className="text-[13px] text-qg-muted mt-0.5 tabular-nums">
              {studentsData.length} enrolled {studentsData.length === 1 ? 'account' : 'accounts'}
              {selectedIds.size > 0 ? ` · ${selectedIds.size} selected` : ''}
            </p>
          </div>
          <Button
            variant="accent"
            size="sm"
            className="h-9"
            leftIcon={<UserPlus className="w-4 h-4" />}
            onClick={() => {
              setFormData({ username: '', email: '', first_name: '', last_name: '', password: '' });
              setIsAddModalOpen(true);
            }}
          >
            Add student
          </Button>
        </div>

        {/* Tabs + Search */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <UnderlineTabs<SegmentTab>
            value={activeSegment}
            onChange={setActiveSegment}
            items={[
              { value: 'All', label: 'All', count: studentsData.length },
              {
                value: 'Active',
                label: 'Active',
                count: studentsData.filter((s) => s.status === 'Active').length,
              },
              {
                value: 'Inactive',
                label: 'Inactive',
                count: studentsData.filter((s) => s.status === 'Inactive').length,
              },
            ]}
          />
          <div className="relative pb-1">
            <Search className="w-3.5 h-3.5 text-qg-faint absolute left-3 top-[13px]" aria-hidden="true" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, email, or username…"
              aria-label="Search students"
              className="h-9 pl-8 pr-3 w-full md:w-72 rounded-full border border-qg-line bg-qg-surface text-[13px] text-qg-ink placeholder:text-qg-faint focus:outline-none focus:border-qg-cobalt"
            />
          </div>
        </div>

        {/* Paginated Student Table */}
        {isLoading ? (
          <SkeletonTable rows={6} cols={6} />
        ) : error ? (
          <div className="bg-qg-surface rounded-card border border-qg-line p-8">
            <EmptyState
              icon={AlertCircle}
              title="Could not load students"
              description={error}
              action={
                <Button variant="primary" size="sm" onClick={fetchStudents}>
                  Retry
                </Button>
              }
            />
          </div>
        ) : filteredStudents.length === 0 ? (
          <div className="bg-qg-surface rounded-card border border-qg-line p-8">
            <EmptyState
              icon={UserMinus}
              title="No students found"
              description="No accounts match your current search or filter."
            />
          </div>
        ) : (
          <div className="bg-qg-surface rounded-card border border-qg-line overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-qg-sidebar border-b border-qg-line text-xs font-medium text-qg-muted">
                    <th className="pl-5 pr-2 py-3 w-10">
                      <input
                        type="checkbox"
                        aria-label="Select all students on this page"
                        checked={allPageSelected}
                        onChange={toggleAllOnPage}
                        className="w-4 h-4 rounded border-qg-line-strong text-qg-forest focus:ring-qg-cobalt/30 cursor-pointer"
                      />
                    </th>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 hidden lg:table-cell">Courses</th>
                    <th className="px-4 py-3">Progress</th>
                    <th className="pl-4 pr-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-qg-line text-[13px]">
                  {pager.pageItems.map((student) => {
                    const selected = selectedIds.has(student.id);
                    return (
                      <tr
                        key={student.id}
                        onClick={() => setActiveProfile(student)}
                        className={`cursor-pointer transition-colors ${
                          selected ? 'bg-qg-lavender-tint/50' : 'hover:bg-qg-mutedSurface/45'
                        }`}
                      >
                        <td className="pl-5 pr-2 py-3.5" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${student.name}`}
                            checked={selected}
                            onChange={() => toggleSelection(student.id)}
                            className="w-4 h-4 rounded border-qg-line-strong text-qg-forest focus:ring-qg-cobalt/30 cursor-pointer"
                          />
                        </td>
                        <td className="px-4 py-3.5 min-w-[220px]">
                          <div className="flex items-center gap-3">
                            <InitialsAvatar
                              name={student.name || student.username}
                              src={student.face_reference_url}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <p className="font-medium text-qg-ink truncate">{student.name || student.username}</p>
                              <p className="text-xs text-qg-muted truncate">{student.email}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <StatusBadge
                            tone={student.status === 'Active' ? 'mint' : student.status === 'Pending' ? 'amber' : 'neutral'}
                            dot
                          >
                            {student.status}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-3.5 hidden lg:table-cell">
                          <div className="flex flex-wrap gap-1.5">
                            {(student.courses || []).slice(0, 2).map((c, i) => (
                              <span
                                key={i}
                                className="px-2 py-0.5 rounded-full bg-qg-mutedSurface border border-qg-line text-[11px] text-qg-secondary truncate max-w-[140px]"
                              >
                                {c}
                              </span>
                            ))}
                            {(student.courses || []).length > 2 && (
                              <span className="px-2 py-0.5 rounded-full bg-qg-mutedSurface text-[11px] text-qg-muted tabular-nums">
                                +{student.courses.length - 2}
                              </span>
                            )}
                            {(!student.courses || student.courses.length === 0) && (
                              <span className="text-xs text-qg-faint">—</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <div className="w-16 h-1.5 rounded-full qg-striped-track bg-qg-mutedSurface overflow-hidden">
                              <div
                                className="h-full rounded-full bg-qg-forest"
                                style={{ width: `${Math.min(100, Math.max(0, student.performance || 0))}%` }}
                              />
                            </div>
                            <span className="text-xs font-medium text-qg-ink tabular-nums">
                              {student.grade || '—'}
                            </span>
                          </div>
                        </td>
                        <td className="pl-4 pr-5 py-3.5" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              aria-label={`Edit ${student.name}`}
                              onClick={() => {
                                setEditingStudent(student);
                                setFormData({
                                  username: student.username,
                                  email: student.email,
                                  first_name: student.first_name,
                                  last_name: student.last_name,
                                  password: '',
                                });
                                setIsEditModalOpen(true);
                              }}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-qg-muted hover:text-qg-ink hover:bg-qg-mutedSurface cursor-pointer"
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Reset password for ${student.name}`}
                              onClick={() => {
                                setEditingStudent(student);
                                setFormData((p) => ({ ...p, password: '' }));
                                setIsResetPasswordModalOpen(true);
                              }}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-qg-muted hover:text-qg-amber-ink hover:bg-qg-amber-tint cursor-pointer"
                            >
                              <Key className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${student.name}`}
                              onClick={() => {
                                setEditingStudent(student);
                                setIsDeleteModalOpen(true);
                              }}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-qg-muted hover:text-qg-peach-ink hover:bg-qg-peach-tint cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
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
                pageSizeOptions={[5, 10, 20, 50]}
                itemLabel="students"
              />
            </div>
          </div>
        )}

        {/* Profile Drawer */}
        <DrawerShell
          open={Boolean(activeProfile)}
          onClose={() => setActiveProfile(null)}
          title={activeProfile?.name || 'Student'}
          subtitle={activeProfile?.email}
          widthClass="max-w-md"
        >
          {activeProfile && (
            <div className="space-y-5">
              <div className="flex items-center gap-3.5">
                <InitialsAvatar
                  name={activeProfile.name || activeProfile.username}
                  src={activeProfile.face_reference_url}
                  size="lg"
                />
                <div className="min-w-0">
                  <p className="font-display text-lg font-medium text-qg-ink truncate">{activeProfile.name}</p>
                  <p className="text-xs text-qg-muted">@{activeProfile.username}</p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div className="p-3.5 rounded-tile bg-qg-mutedSurface/60 border border-qg-line">
                  <p className="text-xs text-qg-muted">Status</p>
                  <p className="font-medium text-qg-ink mt-1">{activeProfile.status}</p>
                </div>
                <div className="p-3.5 rounded-tile bg-qg-mutedSurface/60 border border-qg-line">
                  <p className="text-xs text-qg-muted">Face ID</p>
                  <p className={`font-medium mt-1 ${activeProfile.face_enrolled ? 'text-qg-mint-ink' : 'text-qg-amber-ink'}`}>
                    {activeProfile.face_enrolled ? 'Registered' : 'Pending'}
                  </p>
                </div>
                <div className="p-3.5 rounded-tile bg-qg-mutedSurface/60 border border-qg-line">
                  <p className="text-xs text-qg-muted">Grade</p>
                  <p className="font-medium text-qg-ink mt-1 tabular-nums">{activeProfile.grade || '—'}</p>
                </div>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-qg-muted">Enrolled courses</p>
                {(activeProfile.courses || []).length === 0 ? (
                  <p className="text-sm text-qg-muted">No courses enrolled.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {activeProfile.courses.map((c, i) => (
                      <StatusBadge key={i} tone="neutral">
                        {c}
                      </StatusBadge>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </DrawerShell>

        {/* Add / Edit Modal */}
        <ModalShell
          open={isAddModalOpen || isEditModalOpen}
          onClose={() => {
            setIsAddModalOpen(false);
            setIsEditModalOpen(false);
          }}
          title={isEditModalOpen ? 'Edit student' : 'Add student'}
          description="Manage account details directly in the database."
        >
          <form onSubmit={isEditModalOpen ? handleUpdateStudent : handleAddStudent} className="space-y-4">
            {!isEditModalOpen && (
              <Input
                label="Username"
                required
                spellCheck={false}
                placeholder="student_username…"
                value={formData.username}
                onChange={(e) => setFormData({ ...formData, username: e.target.value })}
              />
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <Input
                label="First name"
                required
                value={formData.first_name}
                onChange={(e) => setFormData({ ...formData, first_name: e.target.value })}
              />
              <Input
                label="Last name"
                value={formData.last_name}
                onChange={(e) => setFormData({ ...formData, last_name: e.target.value })}
              />
            </div>
            <Input
              label="Email"
              type="email"
              required
              spellCheck={false}
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            />
            {!isEditModalOpen && (
              <Input
                label="Temporary password"
                type="password"
                required
                value={formData.password}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              />
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="secondary"
                size="md"
                onClick={() => {
                  setIsAddModalOpen(false);
                  setIsEditModalOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="accent" size="md" isLoading={submitting}>
                {isEditModalOpen ? 'Save changes' : 'Create student'}
              </Button>
            </div>
          </form>
        </ModalShell>

        {/* Reset Password Modal */}
        <ModalShell
          open={isResetPasswordModalOpen}
          onClose={() => setIsResetPasswordModalOpen(false)}
          title="Reset password"
          description={editingStudent ? `Set a new password for ${editingStudent.name}.` : undefined}
          size="sm"
        >
          <form onSubmit={handleResetPassword} className="space-y-4">
            <Input
              label="New password"
              type="password"
              required
              value={formData.password}
              onChange={(e) => setFormData({ ...formData, password: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="md" onClick={() => setIsResetPasswordModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" size="md" isLoading={submitting}>
                Update password
              </Button>
            </div>
          </form>
        </ModalShell>

        {/* Delete Confirmation Modal */}
        <ModalShell
          open={isDeleteModalOpen}
          onClose={() => setIsDeleteModalOpen(false)}
          title="Remove student"
          description={
            editingStudent
              ? `This permanently deletes ${editingStudent.name} (${editingStudent.email}).`
              : undefined
          }
          size="sm"
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={() => setIsDeleteModalOpen(false)}>
                Cancel
              </Button>
              <Button variant="danger" size="sm" isLoading={submitting} onClick={handleDeleteStudent}>
                Remove student
              </Button>
            </>
          }
        >
          <p className="text-sm text-qg-secondary">This action cannot be undone.</p>
        </ModalShell>
      </div>
    </DashboardLayout>
  );
};
