import React, { useEffect, useMemo, useState } from 'react';
import { ChevronsUpDown, LogOut, PlusCircle } from 'lucide-react';
import { Sidebar, FACULTY_NAV, STUDENT_NAV, isNavActive } from './Sidebar';
import { TopBar } from './TopBar';
import { CommandItem, CommandPalette } from '../ui/CommandPalette';
import { FaceIdModal } from '../Proctoring/FaceIdModal';
import { User } from '../../types';
import { isFacultyRole } from '../../services/roles';
import { useAuth } from '../../services/authContext';

interface DashboardLayoutProps {
  children: React.ReactNode;
  currentUser?: User;
  currentPath?: string;
  onNavigate: (path: string) => void;
}

export const DashboardLayout: React.FC<DashboardLayoutProps> = ({
  children,
  currentUser,
  currentPath,
  onNavigate,
}) => {
  const faculty = isFacultyRole(currentUser?.role);
  const resolvedPath =
    currentPath ||
    (typeof window !== 'undefined' ? window.location.hash.replace('#', '') : '') ||
    (faculty ? '/faculty-dashboard' : '/dashboard');

  const { user: authUser } = useAuth();
  const [isDesktopOpen, setIsDesktopOpen] = useState<boolean>(() => !faculty);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [facePromptOpen, setFacePromptOpen] = useState(false);

  // Prompt unregistered students once per login session to set up Face ID
  useEffect(() => {
    if (faculty || !authUser?.id) return;
    if (authUser.face_enrolled === false) {
      const skipKey = `qg_face_prompt_skipped_${authUser.id}`;
      try {
        if (!sessionStorage.getItem(skipKey)) {
          setFacePromptOpen(true);
        }
      } catch {
        setFacePromptOpen(true);
      }
    } else {
      setFacePromptOpen(false);
    }
  }, [faculty, authUser?.id, authUser?.face_enrolled]);

  const handleDismissFacePrompt = () => {
    setFacePromptOpen(false);
    if (authUser?.id) {
      try {
        sessionStorage.setItem(`qg_face_prompt_skipped_${authUser.id}`, '1');
      } catch {
        // ignore storage errors
      }
    }
  };

  // Global Cmd/Ctrl + K quick jump
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commandItems: CommandItem[] = useMemo(() => {
    const base = (faculty ? FACULTY_NAV : STUDENT_NAV).map((n) => ({
      id: n.path,
      label: n.label,
      group: n.group === 'main' ? 'Navigation' : n.group === 'study' ? 'Insights & Study' : 'Workspace',
      path: n.path,
      icon: n.icon,
    }));
    if (faculty) {
      base.push({
        id: '/faculty-exams/create',
        label: 'Create exam',
        group: 'Quick actions',
        path: '/faculty-exams/create',
        icon: PlusCircle,
      });
    } else {
      base.push({
        id: '/create-course',
        label: 'Create AI course',
        group: 'Quick actions',
        path: '/create-course',
        icon: PlusCircle,
      });
    }
    return base;
  }, [faculty]);

  if (faculty) {
    // Image 3 Admin Command Center shell: slim icon rail + crisp rounded white workspace
    return (
      <div className="min-h-screen bg-qg-outer flex p-0 lg:p-2.5 gap-0 lg:gap-1.5 overflow-x-hidden">
        <Sidebar
          isOpen={isDesktopOpen}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
          currentUser={currentUser}
          onNavigate={onNavigate}
          currentPath={resolvedPath}
          onToggleDesktop={() => setIsDesktopOpen((v) => !v)}
        />

        <div className="flex-1 min-w-0 flex flex-col bg-qg-surface lg:rounded-[20px] lg:shadow-qg-shell lg:border lg:border-qg-line overflow-hidden qg-dim-scope">
          <TopBar
            onMenuClick={() => setMobileOpen(true)}
            onOpenSearch={() => setSearchOpen(true)}
            onNavigate={onNavigate}
            currentUser={currentUser}
            currentPath={resolvedPath}
          />
          <main className="flex-1 min-w-0 p-4 sm:p-5 lg:p-7 overflow-y-auto custom-scrollbar scroll-opt qg-canvas-admin">
            <div className="max-w-[1520px] mx-auto w-full min-w-0 qg-page-enter">{children}</div>
          </main>
          <footer className="px-5 py-3 border-t border-qg-line flex flex-col sm:flex-row items-center justify-between gap-2 text-[11.5px] text-qg-muted">
            <span>EduAI-Guardian · {new Date().getFullYear()}</span>
            <div className="flex items-center gap-4">
              <button type="button" onClick={() => onNavigate('/settings')} className="hover:text-qg-ink transition-colors cursor-pointer">
                Settings
              </button>
              <button type="button" onClick={() => onNavigate('/help')} className="hover:text-qg-ink transition-colors cursor-pointer">
                Help
              </button>
            </div>
          </footer>
        </div>

        <CommandPalette
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          items={commandItems}
          onNavigate={onNavigate}
        />
      </div>
    );
  }

  // Image 1 Student shell structure + Image 2 airy pastel canvas wash
  return (
    <div className="min-h-screen bg-qg-outer flex p-0 lg:p-2.5 overflow-x-hidden">
      {/* On desktop, Sidebar renders BOTH the slim outer icon rail AND (when open) the inner sidebar inside the rounded shell */}
      <div className="flex flex-1 min-w-0 w-full">
        {/* Render outer rail outside the white shell by reusing Sidebar carefully */}
        <Sidebar
          isOpen={false}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
          currentUser={currentUser}
          onNavigate={onNavigate}
          currentPath={resolvedPath}
          onToggleDesktop={() => setIsDesktopOpen((v) => !v)}
        />

        <div className="flex-1 min-w-0 flex bg-qg-surface lg:rounded-shell lg:shadow-qg-shell lg:border lg:border-qg-line overflow-hidden qg-dim-scope">
          {isDesktopOpen && (
            <StudentInnerNav
              currentPath={resolvedPath}
              onNavigate={onNavigate}
            />
          )}

          <div className="flex-1 min-w-0 flex flex-col">
            <TopBar
              onMenuClick={() => setMobileOpen(true)}
              onOpenSearch={() => setSearchOpen(true)}
              onNavigate={onNavigate}
              currentUser={currentUser}
              currentPath={resolvedPath}
            />
            <main className="flex-1 min-w-0 p-4 sm:p-5 lg:p-7 overflow-y-auto custom-scrollbar scroll-opt qg-canvas-student">
              <div className="max-w-[1440px] mx-auto w-full min-w-0 qg-page-enter">{children}</div>
            </main>
            <footer className="px-5 py-3 border-t border-qg-line bg-qg-surface/70 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11.5px] text-qg-muted">
              <span>EduAI-Guardian · {new Date().getFullYear()}</span>
              <div className="flex items-center gap-4">
                <button type="button" onClick={() => onNavigate('/settings')} className="hover:text-qg-ink transition-colors cursor-pointer">
                  Settings
                </button>
                <button type="button" onClick={() => onNavigate('/help')} className="hover:text-qg-ink transition-colors cursor-pointer">
                  Help
                </button>
              </div>
            </footer>
          </div>
        </div>
      </div>

      <CommandPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        items={commandItems}
        onNavigate={onNavigate}
      />

      <FaceIdModal
        open={facePromptOpen}
        allowSkip
        onClose={handleDismissFacePrompt}
      />
    </div>
  );
};

const StudentInnerNav: React.FC<{ currentPath: string; onNavigate: (path: string) => void }> = ({
  currentPath,
  onNavigate,
}) => {
  const { logout } = useAuth();
  const groups: Array<{ id: 'main' | 'study' | 'account'; title?: string }> = [
    { id: 'main' },
    { id: 'study', title: 'Learning' },
    { id: 'account', title: 'Workspace' },
  ];

  return (
    <aside
      className="hidden lg:flex flex-col w-[224px] shrink-0 bg-qg-sidebar border-r border-qg-line py-4 px-3 select-none"
      aria-label="Student sidebar"
    >
      <div className="px-2 pb-3 flex items-center">
        <span className="font-display text-[15px] font-bold tracking-tight text-qg-ink uppercase">
          EduAI-Guardian
        </span>
      </div>

      <div className="mb-4 px-3 h-10 rounded-full bg-qg-outer/85 border border-qg-line flex items-center justify-between text-[13px] font-medium text-qg-ink">
        <span className="truncate">Student Workspace</span>
        <ChevronsUpDown className="w-3.5 h-3.5 text-qg-faint shrink-0" aria-hidden="true" />
      </div>

      <nav className="flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-4">
        {groups.map((grp, gIdx) => {
          const entries = STUDENT_NAV.filter((n) => n.group === grp.id);
          return (
            <div key={grp.id} className={gIdx > 0 ? 'pt-3 border-t border-qg-line' : ''}>
              {grp.title && (
                <p className="px-3 mb-1.5 text-[11px] font-medium text-qg-faint">{grp.title}</p>
              )}
              <div className="flex flex-col gap-0.5">
                {entries.map((item) => {
                  const active = isNavActive(currentPath, item.path);
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => onNavigate(item.path)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-[10px] text-[13.5px] font-medium transition-colors duration-150 cursor-pointer ${
                        active
                          ? 'bg-qg-forest text-white shadow-qg-pill border border-qg-forest'
                          : 'text-qg-secondary hover:bg-qg-surface/80 hover:text-qg-ink border border-transparent'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 shrink-0 ${active ? 'text-[#CED4B8]' : 'text-qg-faint'}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="pt-3 mt-3 border-t border-qg-line">
        <button
          type="button"
          onClick={() => {
            logout();
            onNavigate('/login');
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[10px] text-[13.5px] font-medium text-qg-secondary hover:bg-qg-peach-tint hover:text-qg-peach-ink transition-colors duration-150 cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Log out</span>
        </button>
      </div>
    </aside>
  );
};
