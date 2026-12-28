import React, { useEffect } from 'react';
import { ShieldCheck } from 'lucide-react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import { Button, EmptyState } from '../components/ui';
import { useAuth } from '../services/authContext';
import { toAppRole } from '../services/roles';
import { User } from '../types';

interface LiveMonitoringProps {
  onNavigate: (path: string) => void;
}

/**
 * Legacy mock-data monitoring route removed (contained MOCK_STUDENTS).
 * Redirects cleanly to the live backend-connected AI Exam Proctoring workspace.
 */
export const LiveMonitoringScreen: React.FC<LiveMonitoringProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const facultyUser: User = {
    id: String(authUser?.id || ''),
    name: authUser
      ? `${authUser.first_name || ''} ${authUser.last_name || ''}`.trim() || authUser.username
      : 'Faculty',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  useEffect(() => {
    const id = window.setTimeout(() => onNavigate('/ai-proctoring'), 250);
    return () => window.clearTimeout(id);
  }, [onNavigate]);

  return (
    <DashboardLayout currentUser={facultyUser} onNavigate={onNavigate} currentPath="/ai-proctoring">
      <div className="py-12">
        <EmptyState
          icon={ShieldCheck}
          title="Opening live proctoring"
          description="Live student feeds are served from AI Proctoring."
          action={
            <Button variant="accent" size="sm" onClick={() => onNavigate('/ai-proctoring')}>
              Open AI Proctoring
            </Button>
          }
        />
      </div>
    </DashboardLayout>
  );
};
