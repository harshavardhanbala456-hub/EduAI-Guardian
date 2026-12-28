
import React, { useState } from 'react';
import { DashboardLayout } from '../components/Layout/DashboardLayout';
import { User } from '../types';
import { useAuth } from '../services/authContext';
import { toAppRole } from '../services/roles';
import { 
  Search, HelpCircle, Book, MessageSquare, Mail, 
  ChevronDown, ChevronRight, FileText, ExternalLink,
  ArrowRight, User as UserIcon
} from 'lucide-react';

interface HelpCenterProps {
  onNavigate: (path: string) => void;
}

export const HelpCenterScreen: React.FC<HelpCenterProps> = ({ onNavigate }) => {
  const { user: authUser } = useAuth();
  const user: User = {
    id: String(authUser?.id || ''),
    name: authUser ? `${authUser.first_name} ${authUser.last_name}`.trim() || authUser.username : 'Student',
    email: authUser?.email || '',
    role: toAppRole(authUser?.role),
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [openFaq, setOpenFaq] = useState<string | null>(null);

  const faqs = [
    { id: '1', q: 'How do I reset my password?', a: 'Go to Settings > Security and click "Update" next to Password. You will need to enter your current password.' },
    { id: '2', q: 'What happens if I lose internet during an exam?', a: 'The system automatically saves your progress. Do not close the window. Once connection is restored, you can resume. If the issue persists, contact proctor support immediately via the chat widget.' },
    { id: '3', q: 'Can I retake an exam?', a: 'Retake policies vary by course. Check the specific exam details page or contact your instructor.' },
    { id: '4', q: 'How is the attention score calculated?', a: 'Our AI analyzes gaze direction, head movement, and active window time to generate an engagement metric. It does not record biometric data permanently.' },
  ];

  const categories = [
    { title: 'Getting started', icon: Book, desc: 'Courses, notes & setup' },
    { title: 'Exams & proctoring', icon: FileText, desc: 'Dual-cam & review rules' },
    { title: 'Account', icon: UserIcon, desc: 'Profile & theme settings' },
    { title: 'Support', icon: HelpCircle, desc: 'Device & camera checks' },
  ];

  return (
    <DashboardLayout currentUser={user} onNavigate={onNavigate} currentPath="/help">
      <div className="max-w-4xl mx-auto pb-12 space-y-6">
        
        {/* Calm Pastel Search Header */}
        <div className="bg-qg-lavender-tint/70 border border-qg-lavender-soft rounded-shell p-8 text-center">
            <div className="max-w-xl mx-auto">
                <h1 className="font-display text-[32px] font-medium text-qg-ink mb-2 leading-tight">Help center</h1>
                <p className="text-sm text-qg-secondary mb-6">Search common questions about exams, cameras, and courses.</p>
                
                <div className="relative">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-qg-faint" aria-hidden="true" />
                    <input 
                        type="text" 
                        placeholder="Search questions…" 
                        aria-label="Search help questions"
                        className="w-full h-11 pl-10 pr-4 rounded-[12px] bg-qg-surface border border-qg-line text-sm text-qg-ink placeholder:text-qg-faint focus:outline-none focus:border-qg-lavender focus:ring-2 focus:ring-qg-lavender/20"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                    />
                </div>
            </div>
        </div>

        {/* Categories */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {categories.map((cat) => (
                <div key={cat.title} className="bg-qg-surface p-5 rounded-card border border-qg-line text-center">
                    <div className="w-10 h-10 bg-qg-lavender-tint border border-qg-lavender-soft text-qg-lavender-ink rounded-[11px] flex items-center justify-center mx-auto mb-3">
                        <cat.icon className="w-4.5 h-4.5 w-[18px] h-[18px]" aria-hidden="true" />
                    </div>
                    <h3 className="font-medium text-qg-ink text-[13.5px] mb-0.5">{cat.title}</h3>
                    <p className="text-xs text-qg-muted">{cat.desc}</p>
                </div>
            ))}
        </div>

        {/* FAQs */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2">
                <h2 className="text-xl font-bold text-slate-900 mb-6">Frequently Asked Questions</h2>
                <div className="space-y-4">
                    {faqs
                      .filter(f => !searchQuery.trim() || f.q.toLowerCase().includes(searchQuery.toLowerCase()) || f.a.toLowerCase().includes(searchQuery.toLowerCase()))
                      .map((faq) => (
                        <div key={faq.id} className="bg-white rounded-xl border border-slate-200 overflow-hidden transition-shadow hover:shadow-sm">
                            <button 
                                type="button"
                                onClick={() => setOpenFaq(openFaq === faq.id ? null : faq.id)}
                                className="w-full flex items-center justify-between p-5 text-left"
                            >
                                <span className="font-semibold text-slate-800 text-sm">{faq.q}</span>
                                <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${openFaq === faq.id ? 'rotate-180' : ''}`} />
                            </button>
                            {openFaq === faq.id && (
                                <div className="px-5 pb-5 text-sm text-slate-600 leading-relaxed border-t border-slate-50 pt-3">
                                    {faq.a}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
                <button className="mt-6 text-sm font-bold text-indigo-600 hover:underline flex items-center gap-1">
                    View all articles <ArrowRight className="w-4 h-4" />
                </button>
            </div>

            {/* Contact Support Widget */}
            <div className="lg:col-span-1">
                <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm sticky top-24">
                    <h3 className="text-lg font-bold text-slate-900 mb-2">Still need help?</h3>
                    <p className="text-sm text-slate-500 mb-6">Our support team is available 24/7 to assist you.</p>
                    
                    <div className="space-y-3">
                        <button className="w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-2 transition-colors shadow-lg shadow-indigo-200">
                            <MessageSquare className="w-4 h-4" /> Live Chat
                        </button>
                        <button className="w-full py-3 px-4 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-sm font-bold flex items-center justify-center gap-2 transition-colors">
                            <Mail className="w-4 h-4" /> Email Support
                        </button>
                    </div>

                    <div className="mt-6 pt-6 border-t border-slate-100">
                        <p className="text-xs text-slate-400 mb-2 font-bold uppercase tracking-wider">Resources</p>
                        <button type="button" onClick={() => onNavigate('/courses')} className="w-full flex items-center justify-between py-2 text-sm text-slate-600 hover:text-indigo-600">
                            Student Courses Guide <ExternalLink className="w-3 h-3" />
                        </button>
                        <button type="button" onClick={() => onNavigate('/proctoring-test')} className="w-full flex items-center justify-between py-2 text-sm text-slate-600 hover:text-indigo-600">
                            System Requirements Check <ExternalLink className="w-3 h-3" />
                        </button>
                    </div>
                </div>
            </div>
        </div>

      </div>
    </DashboardLayout>
  );
};
