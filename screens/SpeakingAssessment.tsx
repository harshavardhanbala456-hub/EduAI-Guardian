import React from 'react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import { SpeakingAssessmentModule } from '../components/Speaking/SpeakingAssessmentModule';
import { useAuth } from '../services/authContext';
import { toAppRole } from '../services/roles';
import { User } from '../types';

interface SpeakingAssessmentScreenProps {
  onNavigate: (path: string) => void;
}

export const SpeakingAssessmentScreen: React.FC<SpeakingAssessmentScreenProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const user: User = {
    id: String(authUser?.id || ''),
    name: authUser ? `${authUser.first_name} ${authUser.last_name}`.trim() || authUser.username : 'Student',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  return (
    <DashboardLayout currentUser={user} onNavigate={onNavigate} currentPath="/speaking-assessment">
      <div className="pb-16 animate-slide-up space-y-6">
        <div className="border-b border-slate-100 pb-4">
          <p className="text-[10px] font-mono font-black uppercase tracking-[0.2em] text-slate-400">
            Communication Skills Lab
          </p>
          <h1 className="text-3xl font-black font-display text-slate-900 tracking-tight">
            AI Speaking Assessment
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Practice natural speaking with an AI communication trainer and receive detailed, measurable feedback across 8 communication categories.
          </p>
        </div>
        <SpeakingAssessmentModule />
      </div>
    </DashboardLayout>
  );
};
