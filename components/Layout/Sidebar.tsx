import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart2,
  BookOpen,
  ClipboardList,
  FileText,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  ChevronsUpDown,
} from 'lucide-react';
import { User as UserType } from '../../types';
import { useAuth } from '../../services/authContext';
import { isFacultyRole } from '../../services/roles';

export interface NavEntry {
  label: string;
  icon: React.ElementType;
  path: string;
  group: 'main' | 'study' | 'account';
}

export const STUDENT_NAV: NavEntry[] = [
  { label: 'Dashboard', icon: LayoutDashboard, path: '/dashboard', group: 'main' },
  { label: 'My Courses', icon: BookOpen, path: '/courses', group: 'main' },
  { label: 'Smart Notes', icon: Sparkles, path: '/smart-notes', group: 'main' },
  { label: 'Speaking', icon: Mic, path: '/speaking-assessment', group: 'main' },
  { label: 'Progress', icon: BarChart2, path: '/analytics', group: 'study' },
  { label: 'Exams', icon: ClipboardList, path: '/exams', group: 'study' },
  { label: 'Help', icon: HelpCircle, path: '/help', group: 'account' },
  { label: 'Settings', icon: Settings, path: '/settings', group: 'account' },
];

export const FACULTY_NAV: NavEntry[] = [
  { label: 'Overview', icon: LayoutDashboard, path: '/faculty-dashboard', group: 'main' },
  { label: 'Exams', icon: FileText, path: '/faculty-exams', group: 'main' },
  { label: 'AI Proctoring', icon: ShieldCheck, path: '/ai-proctoring', group: 'main' },
  { label: 'Speaking Analytics', icon: Mic, path: '/communication-analytics', group: 'study' },
  { label: 'Students', icon: Users, path: '/students', group: 'study' },
  { label: 'Reports', icon: ClipboardList, path: '/reports', group: 'study' },
  { label: 'Analytics', icon: BarChart2, path: '/faculty-analytics', group: 'study' },
  { label: 'Settings', icon: Settings, path: '/settings', group: 'account' },
];

export function isNavActive(currentPath: string, itemPath: string): boolean {
  const clean = (currentPath || '').split('?')[0];
  if (clean === itemPath) return true;
  if (itemPath === '/courses' && (clean.startsWith('/course/') || clean === '/create-course')) return true;
  if (itemPath === '/exams' && (clean.startsWith('/proctoring') || clean.startsWith('/live-exam') || clean === '/exam-results')) return true;
  if (itemPath === '/faculty-exams' && (clean.startsWith('/faculty-exams') || clean.startsWith('/exam-analytics'))) return true;
  if (itemPath === '/ai-proctoring' && clean === '/live-monitoring') return true;
  return false;
}

export function routeBreadcrumb(currentPath: string, faculty: boolean): string {
  const clean = (currentPath || '').split('?')[0];
  const all = faculty ? FACULTY_NAV : STUDENT_NAV;
  const hit = all.find((n) => isNavActive(clean, n.path));
  if (hit) return hit.label;
  if (clean === '/create-course') return 'Create course';
  if (clean.startsWith('/course/') && clean.endsWith('/learn')) return 'Lesson player';
  if (clean.startsWith('/course/')) return 'Course details';
  if (clean === '/faculty-exams/create') return 'Create exam';
  if (clean.startsWith('/exam-analytics')) return 'Exam analytics';
  if (clean === '/faculty-disputes') return 'Disputes';
  if (clean === '/faculty-settings') return 'Proctoring settings';
  return faculty ? 'Overview' : 'Dashboard';
}

interface SidebarProps {
  isOpen: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  currentUser?: UserType;
  onNavigate: (path: string) => void;
  currentPath: string;
  onToggleDesktop: () => void;
}

/** Brand mark SVG (clean shield + check geometric logo) */
export const BrandMark: React.FC<{ size?: number; inverted?: boolean }> = ({
  size = 28,
  inverted = false,
}) => (
  <span
    aria-hidden="true"
    style={{ width: size, height: size }}
    className={`inline-flex items-center justify-center rounded-[9px] shrink-0 ${
      inverted ? 'bg-qg-surface text-[#224228] border border-qg-line' : 'bg-[#224228] text-[#F7F1E8]'
    }`}
  >
    <svg width={Math.round(size * 0.56)} height={Math.round(size * 0.56)} viewBox="0 0 24 24" fill="none">
      <path
        d="M12 3L20 6.5V12.2C20 17.2 16.5 20.6 12 22C7.5 20.6 4 17.2 4 12.2V6.5L12 3Z"
        fill="currentColor"
        fillOpacity="0.92"
      />
      <path
        d="M8.8 12.3L11 14.5L15.4 9.9"
        stroke={inverted ? '#224228' : '#224228'}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  </span>
);

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  mobileOpen,
  onCloseMobile,
  currentUser,
  onNavigate,
  currentPath,
  onToggleDesktop,
}) => {
  const { logout } = useAuth();
  const faculty = isFacultyRole(currentUser?.role);
  const navItems = faculty ? FACULTY_NAV : STUDENT_NAV;
  const [hoveredItem, setHoveredItem] = useState<{ label: string; top: number; left: number } | null>(null);

  const handleNav = (path: string) => {
    onNavigate(path);
    onCloseMobile();
  };

  const handleLogout = () => {
    logout();
    onNavigate('/login');
    onCloseMobile();
  };

  const groups: Array<{ id: NavEntry['group']; title?: string }> = faculty
    ? [
        { id: 'main' },
        { id: 'study', title: 'Insights' },
        { id: 'account', title: 'Workspace' },
      ]
    : [
        { id: 'main' },
        { id: 'study', title: 'Learning' },
        { id: 'account', title: 'Workspace' },
      ];

  const showTooltip = (e: React.MouseEvent, label: string) => {
    if (!isOpen && window.innerWidth >= 1024) {
      const rect = e.currentTarget.getBoundingClientRect();
      setHoveredItem({ label, top: rect.top + rect.height / 2, left: rect.right + 10 });
    }
  };

  // Student inner sidebar (Image 1) — sits inside the rounded shell on desktop
  const renderDesktopStudentInner = () => (
    <>
      {/* Slim outer icon rail (Image 1: 56px left strip on outer neutral canvas) */}
      <div
        className="hidden lg:flex flex-col items-center py-4 gap-5 w-[56px] shrink-0 select-none"
        aria-label="Quick navigation"
      >
        <button
          type="button"
          onClick={() => handleNav('/dashboard')}
          aria-label="EduAI-Guardian home"
          className="w-9 h-9 rounded-full bg-qg-surface border border-qg-line shadow-qg-pill flex items-center justify-center hover:border-qg-line-strong transition-colors cursor-pointer"
        >
          <BrandMark size={24} />
        </button>

        <div className="flex flex-col items-center gap-2">
          {navItems.slice(0, 6).map((item) => {
            const active = isNavActive(currentPath, item.path);
            const Icon = item.icon;
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => handleNav(item.path)}
                aria-label={item.label}
                title={item.label}
                className={`w-9 h-9 rounded-[10px] inline-flex items-center justify-center transition-colors duration-150 cursor-pointer ${
                  active
                    ? 'bg-qg-surface text-qg-ink border border-qg-line shadow-qg-pill'
                    : 'text-qg-muted hover:text-qg-ink hover:bg-qg-surface/60'
                }`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onToggleDesktop}
          aria-label={isOpen ? 'Collapse navigation' : 'Expand navigation'}
          title={isOpen ? 'Collapse navigation' : 'Expand navigation'}
          className="mt-auto w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-qg-muted hover:text-qg-ink hover:bg-qg-surface/60 transition-colors cursor-pointer"
        >
          {isOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
        </button>
      </div>

      {/* Inner Student Sidebar (Image 1 crisp panel inside rounded-[22px] shell) */}
      {isOpen && (
        <aside className="hidden lg:flex flex-col w-[224px] shrink-0 bg-qg-sidebar border-r border-qg-line py-4 px-3 select-none">
          <div className="px-2 pb-3 flex items-center justify-between">
            <span className="font-display text-[15px] font-bold tracking-tight text-qg-ink uppercase">
              EduAI-Guardian
            </span>
          </div>

          {/* Workspace indicator pill (echoing Image 1 switcher pill) */}
          <div className="mb-4 px-3 h-10 rounded-full bg-qg-outer/80 border border-qg-line flex items-center justify-between text-[13px] font-medium text-qg-ink">
            <span className="truncate">Student Workspace</span>
            <ChevronsUpDown className="w-3.5 h-3.5 text-qg-faint shrink-0" aria-hidden="true" />
          </div>

          <nav className="flex-1 overflow-y-auto custom-scrollbar flex flex-col gap-4" aria-label="Student menu">
            {groups.map((grp, gIdx) => {
              const entries = navItems.filter((n) => n.group === grp.id);
              if (entries.length === 0) return null;
              return (
                <div key={grp.id} className={gIdx > 0 ? 'pt-3 border-t border-qg-line' : ''}>
                  {grp.title && (
                    <p className="px-3 mb-1.5 text-[11px] font-medium text-qg-faint">
                      {grp.title}
                    </p>
                  )}
                  <div className="flex flex-col gap-0.5">
                    {entries.map((item) => {
                      const active = isNavActive(currentPath, item.path);
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.path}
                          type="button"
                          onClick={() => handleNav(item.path)}
                          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-[10px] text-[13.5px] font-medium transition-colors duration-150 cursor-pointer ${
                            active
                              ? 'bg-qg-surface text-qg-ink shadow-qg-pill border border-qg-line/80'
                              : 'text-qg-secondary hover:bg-qg-surface/60 hover:text-qg-ink border border-transparent'
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 shrink-0 ${active ? 'text-qg-lavender-ink' : 'text-qg-faint'}`}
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
              onClick={handleLogout}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-[10px] text-[13.5px] font-medium text-qg-secondary hover:bg-qg-peach-tint hover:text-qg-peach-ink transition-colors duration-150 cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Log out</span>
            </button>
          </div>
        </aside>
      )}
    </>
  );

  // Admin / Faculty slim collapsible rail (Image 3)
  const renderDesktopFacultyRail = () => (
    <aside
      className={`hidden lg:flex flex-col shrink-0 py-4 px-2.5 transition-[width] duration-200 select-none ${
        isOpen ? 'w-[216px]' : 'w-[58px] items-center'
      }`}
      aria-label="Faculty navigation"
    >
      <div className={`flex items-center mb-5 ${isOpen ? 'w-full justify-between px-1.5' : 'flex-col gap-2'}`}>
        <button
          type="button"
          onClick={() => handleNav('/faculty-dashboard')}
          className="flex items-center gap-2.5 cursor-pointer"
          aria-label="EduAI-Guardian Faculty home"
        >
          <BrandMark size={28} />
          {isOpen && (
            <span className="font-display text-[15px] font-bold tracking-tight text-qg-ink truncate">
              EduAI-Guardian
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={onToggleDesktop}
          aria-label={isOpen ? 'Collapse sidebar' : 'Expand sidebar'}
          className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-qg-muted hover:text-qg-ink hover:bg-qg-surface transition-colors cursor-pointer"
        >
          {isOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
        </button>
      </div>

      <nav className={`flex-1 flex flex-col gap-1 overflow-y-auto custom-scrollbar ${isOpen ? 'w-full' : 'items-center'}`}>
        {navItems.map((item) => {
          const active = isNavActive(currentPath, item.path);
          const Icon = item.icon;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => handleNav(item.path)}
              onMouseEnter={(e) => showTooltip(e, item.label)}
              onMouseLeave={() => setHoveredItem(null)}
              aria-label={item.label}
              className={[
                'flex items-center transition-colors duration-150 cursor-pointer',
                isOpen ? 'w-full gap-2.5 px-3 py-2 rounded-[10px] text-[13.5px] font-medium' : 'w-9 h-9 justify-center rounded-[10px]',
                active
                  ? 'bg-qg-forest text-white border border-qg-forest shadow-qg-pill'
                  : 'text-qg-secondary hover:bg-qg-surface hover:text-qg-ink border border-transparent',
              ].join(' ')}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              {isOpen && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className={`pt-3 mt-3 border-t border-qg-line ${isOpen ? 'w-full' : ''}`}>
        <button
          type="button"
          onClick={handleLogout}
          onMouseEnter={(e) => showTooltip(e, 'Log out')}
          onMouseLeave={() => setHoveredItem(null)}
          aria-label="Log out"
          className={[
            'flex items-center text-qg-secondary hover:bg-qg-peach-tint hover:text-qg-peach-ink transition-colors duration-150 cursor-pointer',
            isOpen ? 'w-full gap-2.5 px-3 py-2 rounded-[10px] text-[13.5px] font-medium' : 'w-9 h-9 justify-center rounded-[10px]',
          ].join(' ')}
        >
          <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
          {isOpen && <span>Log out</span>}
        </button>
      </div>
    </aside>
  );

  // Mobile slide-over drawer (shared cleanly for both roles)
  const renderMobileDrawer = () =>
    mobileOpen &&
    createPortal(
      <div className="fixed inset-0 z-[90] lg:hidden flex">
        <div
          className="fixed inset-0 bg-slate-950/35 backdrop-blur-[2px]"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
        <aside
          className="relative w-72 max-w-[85vw] h-full bg-qg-surface border-r border-qg-line shadow-qg-popover flex flex-col p-4 overscroll-contain z-10"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div className="flex items-center justify-between pb-4 border-b border-qg-line">
            <div className="flex items-center gap-2.5">
              <BrandMark size={28} />
              <span className="font-display text-[15px] font-bold text-qg-ink">EduAI-Guardian</span>
            </div>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-qg-muted hover:text-qg-ink hover:bg-qg-mutedSurface cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex-1 py-4 overflow-y-auto custom-scrollbar flex flex-col gap-1">
            {navItems.map((item) => {
              const active = isNavActive(currentPath, item.path);
              const Icon = item.icon;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => handleNav(item.path)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-[10px] text-sm font-medium transition-colors cursor-pointer ${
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
          </nav>

          <div className="pt-3 border-t border-qg-line">
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-[10px] text-sm font-medium text-qg-secondary hover:bg-qg-peach-tint hover:text-qg-peach-ink transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Log out</span>
            </button>
          </div>
        </aside>
      </div>,
      document.body
    );

  return (
    <>
      {faculty ? renderDesktopFacultyRail() : renderDesktopStudentInner()}
      {renderMobileDrawer()}

      {hoveredItem &&
        !isOpen &&
        createPortal(
          <div
            className="fixed z-[120] px-2.5 py-1.5 bg-qg-ink text-qg-surface text-xs font-medium rounded-lg shadow-qg-popover pointer-events-none whitespace-nowrap"
            style={{ top: hoveredItem.top, left: hoveredItem.left, transform: 'translateY(-50%)' }}
          >
            {hoveredItem.label}
          </div>,
          document.body
        )}
    </>
  );
};
