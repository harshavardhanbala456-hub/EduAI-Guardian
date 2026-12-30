import React, { useState } from 'react';
import { Bell, Camera, Lock, LogOut, Mail, Shield, User as UserIcon } from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import {
  Button,
  InitialsAvatar,
  Input,
  ShellCard,
  StatusBadge,
  ThemeToggle,
  Toggle,
} from '../components/ui';
import { ProctoringSecuritySettings } from '../components/Settings/ProctoringSecuritySettings';
import { FaceIdModal } from '../components/Proctoring/FaceIdModal';
import { User } from '../types';
import { useAuth } from '../services/authContext';
import { roleLabel, toAppRole } from '../services/roles';

interface SettingsProps {
  onNavigate: (path: string) => void;
}

export const SettingsScreen: React.FC<SettingsProps> = ({ onNavigate }) => {
  const { user: authUser, logout } = useAuth();
  const user: User = {
    id: String(authUser?.id || ''),
    name: authUser
      ? `${authUser.first_name || ''} ${authUser.last_name || ''}`.trim() || authUser.username
      : 'User',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  const [section, setSection] = useState<'profile' | 'notifications' | 'security'>('profile');
  const [faceModalOpen, setFaceModalOpen] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [notifications, setNotifications] = useState({
    emailExams: true,
    emailResults: true,
    pushReminders: true,
    pushAnnouncements: false,
  });

  const handleSavePrefs = () => {
    setSavedMsg('Preferences saved for this browser.');
    window.setTimeout(() => setSavedMsg(''), 2500);
  };

  return (
    <DashboardLayout currentUser={user} onNavigate={onNavigate} currentPath="/settings">
      <div className="max-w-4xl mx-auto flex flex-col gap-5 pb-12">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight leading-tight">
              Settings
            </h1>
            <p className="text-[13px] text-qg-muted mt-0.5">
              Account details, appearance, notifications, and exam security.
            </p>
          </div>
          {savedMsg && <StatusBadge tone="mint">{savedMsg}</StatusBadge>}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left summary + nav */}
          <div className="lg:col-span-4 flex flex-col gap-4">
            <ShellCard>
              <div className="flex flex-col items-center text-center gap-3 py-2">
                <InitialsAvatar
                  name={user.name}
                  src={authUser?.face_reference_url}
                  size="lg"
                  tone={user.role === 'faculty' ? 'lavender' : 'sky'}
                />
                <div className="min-w-0">
                  <p className="font-display text-base font-semibold text-qg-ink truncate">
                    {user.name}
                  </p>
                  <p className="text-xs text-qg-muted truncate mt-0.5">{user.email}</p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <StatusBadge tone={user.role === 'faculty' ? 'lavender' : 'sky'}>
                    {roleLabel(authUser?.role)}
                  </StatusBadge>
                  {user.role !== 'faculty' && (
                    <StatusBadge tone={authUser?.face_enrolled ? 'mint' : 'amber'} dot>
                      {authUser?.face_enrolled ? 'Face ID active' : 'Face ID needed'}
                    </StatusBadge>
                  )}
                </div>
                {user.role !== 'faculty' && (
                  <Button
                    variant={authUser?.face_enrolled ? 'secondary' : 'primary'}
                    size="sm"
                    className="mt-1"
                    leftIcon={<Camera className="w-3.5 h-3.5" />}
                    onClick={() => setFaceModalOpen(true)}
                  >
                    {authUser?.face_enrolled ? 'Update Face ID' : 'Register Face ID'}
                  </Button>
                )}
              </div>
            </ShellCard>

            <nav className="bg-qg-surface rounded-card border border-qg-line p-2 flex flex-col gap-0.5">
              {[
                { id: 'profile', label: 'Profile & theme', icon: UserIcon },
                { id: 'notifications', label: 'Notifications', icon: Bell },
                { id: 'security', label: 'Proctoring & security', icon: Shield },
              ].map((item) => {
                const active = section === item.id;
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id as any)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-[10px] text-[13px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-qg-lavender-tint text-qg-lavender-ink'
                        : 'text-qg-secondary hover:bg-qg-mutedSurface hover:text-qg-ink'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
              <div className="my-1 border-t border-qg-line" />
              <button
                type="button"
                onClick={() => {
                  logout();
                  onNavigate('/login');
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[10px] text-[13px] font-medium text-qg-peach-ink hover:bg-qg-peach-tint transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Log out</span>
              </button>
            </nav>
          </div>

          {/* Right active panel */}
          <div className="lg:col-span-8 flex flex-col gap-5">
            {section === 'profile' && (
              <>
                <ShellCard title="Account profile" subtitle="Loaded directly from your signed-in account">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <Input label="Full name" value={user.name} readOnly />
                    </div>
                    <div className="sm:col-span-2">
                      <Input
                        label="Email address"
                        value={user.email}
                        readOnly
                        leftIcon={<Mail className="w-4 h-4" />}
                      />
                    </div>
                    <Input label="Account ID" value={user.id ? `#${user.id}` : '—'} readOnly />
                    <Input label="Username" value={authUser?.username || '—'} readOnly />
                  </div>
                </ShellCard>

                <ShellCard title="Appearance" subtitle="Choose between Light Pastel and Soft Slate Dim">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[13.5px] font-medium text-qg-ink">Workspace theme</p>
                      <p className="text-xs text-qg-muted mt-0.5">
                        Saved automatically on this device.
                      </p>
                    </div>
                    <ThemeToggle />
                  </div>
                </ShellCard>
              </>
            )}

            {section === 'notifications' && (
              <ShellCard
                title="Notifications"
                subtitle="Control exam and course alerts"
                footer={
                  <div className="ml-auto">
                    <Button variant="primary" size="sm" onClick={handleSavePrefs}>
                      Save preferences
                    </Button>
                  </div>
                }
              >
                <div className="space-y-4">
                  <Toggle
                    label="Upcoming exams"
                    description="Reminder before an exam window opens"
                    checked={notifications.emailExams}
                    onChange={(v) => setNotifications({ ...notifications, emailExams: v })}
                  />
                  <Toggle
                    label="Exam results"
                    description="Notify when graded results are ready"
                    checked={notifications.emailResults}
                    onChange={(v) => setNotifications({ ...notifications, emailResults: v })}
                  />
                  <Toggle
                    label="Study reminders"
                    checked={notifications.pushReminders}
                    onChange={(v) => setNotifications({ ...notifications, pushReminders: v })}
                  />
                  <Toggle
                    label="Course announcements"
                    checked={notifications.pushAnnouncements}
                    onChange={(v) => setNotifications({ ...notifications, pushAnnouncements: v })}
                  />
                </div>
              </ShellCard>
            )}

            {section === 'security' && (
              <div className="space-y-5">
                <ShellCard title="Security & password" subtitle="Manage sign-in security">
                  <div className="flex items-center gap-3 text-[13px] text-qg-secondary">
                    <Lock className="w-4 h-4 text-qg-faint shrink-0" aria-hidden="true" />
                    <span>Contact your administrator to rotate passwords or update role access.</span>
                  </div>
                </ShellCard>
                <ProctoringSecuritySettings />
              </div>
            )}
          </div>
        </div>
      </div>
      <FaceIdModal
        open={faceModalOpen}
        isUpdate={Boolean(authUser?.face_enrolled)}
        allowSkip
        onClose={() => setFaceModalOpen(false)}
        onSuccess={() => {
          setSavedMsg('Face ID updated.');
          window.setTimeout(() => setSavedMsg(''), 2500);
        }}
      />
    </DashboardLayout>
  );
};
