import React from 'react';
import { Bell, ChevronRight, Menu, Search } from 'lucide-react';
import { User } from '../../types';
import { isFacultyRole } from '../../services/roles';
import { InitialsAvatar } from '../ui/InitialsAvatar';
import { ThemeToggle } from '../ui/ThemeToggle';
import { routeBreadcrumb } from './Sidebar';
import { useAuth } from '../../services/authContext';

interface TopBarProps {
  onMenuClick: () => void;
  onOpenSearch: () => void;
  onNavigate: (path: string) => void;
  currentUser?: User;
  currentPath?: string;
}

export const TopBar: React.FC<TopBarProps> = ({
  onMenuClick,
  onOpenSearch,
  onNavigate,
  currentUser,
  currentPath = '/dashboard',
}) => {
  const { user: authUser } = useAuth();
  const faculty = isFacultyRole(currentUser?.role);
  const displayName = currentUser?.name?.trim() || (faculty ? 'Faculty' : 'Student');
  const avatarSrc = currentUser?.avatar || authUser?.face_reference_url || null;
  const breadcrumb = routeBreadcrumb(currentPath, faculty);

  return (
    <header className="h-14 shrink-0 px-4 lg:px-5 border-b border-qg-line bg-qg-surface/90 backdrop-blur-sm flex items-center justify-between gap-3 sticky top-0 z-20">
      {/* Left: mobile menu + breadcrumb (Admin) or Search bar (Student) */}
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <button
          type="button"
          onClick={onMenuClick}
          aria-label="Open navigation menu"
          className="lg:hidden w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-qg-secondary hover:bg-qg-mutedSurface hover:text-qg-ink transition-colors shrink-0 cursor-pointer"
        >
          <Menu className="w-[18px] h-[18px]" aria-hidden="true" />
        </button>

        {faculty ? (
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] min-w-0">
            <span className="text-qg-muted hidden sm:inline">Workspace</span>
            <ChevronRight className="w-3.5 h-3.5 text-qg-faint hidden sm:inline shrink-0" aria-hidden="true" />
            <span className="font-medium text-qg-ink bg-qg-mutedSurface px-2 py-0.5 rounded-md truncate">
              {breadcrumb}
            </span>
          </nav>
        ) : (
          <button
            type="button"
            onClick={onOpenSearch}
            className="flex items-center justify-between gap-3 w-full max-w-[300px] h-9 px-3 rounded-[10px] bg-qg-mutedSurface/80 border border-qg-line text-[13px] text-qg-muted hover:border-qg-line-strong hover:text-qg-ink transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 text-qg-faint shrink-0" aria-hidden="true" />
              <span className="truncate">Search…</span>
            </span>
            <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-qg-surface border border-qg-line text-[10.5px] font-mono text-qg-muted shrink-0">
              ⌘ K
            </kbd>
          </button>
        )}
      </div>

      {/* Right actions */}
      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
        {faculty && (
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search workspace"
            className="hidden sm:inline-flex items-center justify-between gap-4 h-9 w-52 lg:w-60 px-3 rounded-[10px] bg-qg-mutedSurface/80 border border-qg-line text-[13px] text-qg-muted hover:border-qg-line-strong hover:text-qg-ink transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 text-qg-faint shrink-0" aria-hidden="true" />
              <span className="truncate">Search…</span>
            </span>
            <kbd className="inline-flex items-center px-1.5 py-0.5 rounded bg-qg-surface border border-qg-line text-[10.5px] font-mono text-qg-muted shrink-0">
              ⌘ K
            </kbd>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSearch}
          aria-label="Search"
          className="sm:hidden w-8 h-8 rounded-full inline-flex items-center justify-center text-qg-secondary hover:bg-qg-mutedSurface cursor-pointer"
        >
          <Search className="w-4 h-4" aria-hidden="true" />
        </button>

        <ThemeToggle />

        <button
          type="button"
          onClick={() => onNavigate(faculty ? '/ai-proctoring' : '/exams')}
          aria-label={faculty ? 'Open proctoring alerts' : 'Open upcoming exams'}
          className="w-8 h-8 rounded-full inline-flex items-center justify-center text-qg-secondary hover:bg-qg-mutedSurface hover:text-qg-ink transition-colors cursor-pointer border border-transparent hover:border-qg-line"
        >
          <Bell className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('/settings')}
          aria-label={`Account settings for ${displayName}`}
          className="inline-flex items-center gap-2 rounded-full pl-0.5 pr-1 sm:pr-2 py-0.5 hover:bg-qg-mutedSurface transition-colors cursor-pointer"
        >
          <InitialsAvatar name={displayName} src={avatarSrc} size="sm" tone={faculty ? 'lavender' : 'sky'} />
          <span className="hidden md:inline text-[13px] font-medium text-qg-ink max-w-[120px] truncate">
            {displayName.split(' ')[0]}
          </span>
        </button>
      </div>
    </header>
  );
};
