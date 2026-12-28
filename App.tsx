
import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './services/authContext';
import { LoginScreen } from './screens/Login';
import { RegisterScreen } from './screens/Register';
import { DashboardScreen } from './screens/Dashboard';
import { QuizScreen } from './screens/Quiz';
import { PracticeLabScreen } from './screens/PracticeLab';
import { ProctoringScreen } from './screens/Proctoring';
import { ExamResultsScreen } from './screens/ExamResults';
import { AnalyticsScreen } from './screens/Analytics';
import { LiveExamScreen } from './screens/LiveExam';
import { ExamsScreen } from './screens/Exams';
import { FacultyDashboardScreen } from './screens/FacultyDashboard';
import { FacultyExamCreateScreen } from './screens/FacultyExamCreate';
import { FacultyExamsScreen } from './screens/FacultyExams';
import { LiveMonitoringScreen } from './screens/LiveMonitoring';
import { AIExamProctoringScreen } from './screens/AIExamProctoring';
import { MobileCameraPairScreen } from './screens/MobileCameraPair';
import { SpeakingAssessmentScreen } from './screens/SpeakingAssessment';
import { StudentCommunicationAnalyticsScreen } from './screens/StudentCommunicationAnalytics';
import { ExamAnalyticsScreen } from './screens/ExamAnalytics';
import { StudentManagementScreen } from './screens/StudentManagement';
import { FacultyProctoringSettingsScreen } from './screens/FacultyProctoringSettings';
import { FacultyDisputesScreen } from './screens/FacultyDisputes';
import { FacultyAnalyticsScreen } from './screens/FacultyAnalytics';
import { SettingsScreen } from './screens/Settings';
import { HelpCenterScreen } from './screens/HelpCenter';
import { FacultyReportsScreen } from './screens/FacultyReports';
import { ProctoringTestScreen } from './screens/ProctoringTest';
import { MyCoursesScreen } from './screens/MyCourses';
import { CourseDetailScreen } from './screens/CourseDetail';
import { CreateCourseScreen } from './screens/CreateCourse';
import { VideoLearningScreen } from './screens/VideoLearning';
import { SmartNotesScreen } from './screens/SmartNotes';
import { CourseProvider } from './services/courseContext';
import { dashboardPathForRole, isFacultyRole } from './services/roles';

const facultyRoutes = new Set([
  '/faculty-dashboard',
  '/faculty-exams',
  '/faculty-exams/create',
  '/faculty-settings',
  '/faculty-disputes',
  '/faculty-analytics',
  '/reports',
  '/live-monitoring',
  '/ai-proctoring',
  '/communication-analytics',
  '/students',
]);

const studentRoutes = new Set([
  '/dashboard',
  '/courses',
  '/create-course',
  '/smart-notes',
  '/speaking-assessment',
  '/exams',
  '/analytics',
]);

const isFacultyRoute = (path: string) =>
  facultyRoutes.has(path) || path.startsWith('/exam-analytics');

const isStudentRoute = (path: string) =>
  studentRoutes.has(path) || path.startsWith('/course/') || path.startsWith('/quiz') || path.startsWith('/lab') ||
  path.startsWith('/proctoring') || path.startsWith('/live-exam') || path === '/exam-results' || path === '/proctoring-test';

const AppRoutes: React.FC = () => {
  const { user, isAuthenticated, isLoading, logout } = useAuth();
  const [currentPath, setCurrentPath] = useState<string>('/login');
  const routePath = currentPath.split('?')[0] || '/login';

  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash.replace('#', '') || '/login';
      setCurrentPath(hash);
    };

    window.addEventListener('hashchange', handleHashChange);
    handleHashChange();

    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // After auth loads, redirect appropriately
  useEffect(() => {
    const isMobilePairRoute = routePath.startsWith('/mobile-camera');
    if (isMobilePairRoute) return;
    if (!isLoading) {
      if (isAuthenticated && (routePath === '/login' || routePath === '/register')) {
        navigate(dashboardPathForRole(user?.role));
      } else if (!isAuthenticated && routePath !== '/login' && routePath !== '/register') {
        navigate('/login');
      } else if (isAuthenticated && user) {
        const faculty = isFacultyRole(user.role);
        if (faculty && isStudentRoute(routePath) && routePath !== '/settings' && routePath !== '/help') {
          navigate('/faculty-dashboard');
        } else if (!faculty && isFacultyRoute(routePath)) {
          navigate('/dashboard');
        }
      }
    }
  }, [isLoading, isAuthenticated, routePath, user?.role]);

  const navigate = (path: string) => {
    window.location.hash = path;
    setCurrentPath(path);
  };

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-qg-canvas">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="w-10 h-10 rounded-xl bg-[#224228] flex items-center justify-center shadow-qg-pill">
            <div className="w-4 h-4 border-2 border-[#F7F1E8] border-t-transparent rounded-full animate-spin" />
          </div>
          <p className="text-qg-muted text-sm font-medium">Loading workspace…</p>
        </div>
      </div>
    );
  }

  // Public single-use token mobile camera pairing route (works without laptop login on phone)
  if (routePath.startsWith('/mobile-camera')) {
    return <MobileCameraPairScreen />;
  }

  // Public routes
  if (!isAuthenticated) {
    if (routePath === '/register') {
      return <RegisterScreen onNavigate={navigate} />;
    }
    return <LoginScreen onNavigate={navigate} />;
  }

  // Protected routes
  return (
    <div className="font-sans antialiased text-slate-900 bg-white min-h-screen">
      {routePath === '/dashboard' ? (
        <DashboardScreen onNavigate={navigate} />
      ) : routePath === '/courses' ? (
        <MyCoursesScreen onNavigate={navigate} />
      ) : routePath === '/create-course' ? (
        <CreateCourseScreen onNavigate={navigate} />
      ) : routePath.startsWith('/course/') && routePath.endsWith('/learn') ? (
        <VideoLearningScreen onNavigate={navigate} />
      ) : routePath.startsWith('/course/') ? (
        <CourseDetailScreen onNavigate={navigate} />
      ) : routePath === '/faculty-dashboard' ? (
        <FacultyDashboardScreen onNavigate={navigate} />
      ) : routePath === '/faculty-exams' ? (
        <FacultyExamsScreen onNavigate={navigate} />
      ) : routePath === '/faculty-exams/create' ? (
        <FacultyExamCreateScreen onNavigate={navigate} />
      ) : routePath === '/faculty-settings' ? (
        <FacultyProctoringSettingsScreen onNavigate={navigate} />
      ) : routePath === '/faculty-disputes' ? (
        <FacultyDisputesScreen onNavigate={navigate} />
      ) : routePath === '/faculty-analytics' ? (
        <FacultyAnalyticsScreen onNavigate={navigate} />
      ) : routePath === '/reports' ? (
        <FacultyReportsScreen onNavigate={navigate} />
      ) : routePath === '/ai-proctoring' || routePath === '/live-monitoring' ? (
        <AIExamProctoringScreen onNavigate={navigate} />
      ) : routePath === '/communication-analytics' ? (
        <StudentCommunicationAnalyticsScreen onNavigate={navigate} />
      ) : routePath === '/speaking-assessment' ? (
        <SpeakingAssessmentScreen onNavigate={navigate} />
      ) : routePath === '/smart-notes' ? (
        <SmartNotesScreen onNavigate={navigate} />
      ) : routePath === '/legacy-live-monitoring' ? (
        <LiveMonitoringScreen onNavigate={navigate} />
      ) : routePath.startsWith('/exam-analytics') ? (
        <ExamAnalyticsScreen onNavigate={navigate} />
      ) : routePath === '/students' ? (
        <StudentManagementScreen onNavigate={navigate} />
      ) : routePath === '/exams' ? (
        <ExamsScreen onNavigate={navigate} />
      ) : routePath === '/analytics' ? (
        <AnalyticsScreen onNavigate={navigate} />
      ) : routePath === '/settings' ? (
        <SettingsScreen onNavigate={navigate} />
      ) : routePath === '/help' ? (
        <HelpCenterScreen onNavigate={navigate} />
      ) : routePath.startsWith('/quiz') ? (
        <QuizScreen onNavigate={navigate} />
      ) : routePath.startsWith('/lab') ? (
        <PracticeLabScreen onNavigate={navigate} />
      ) : routePath.startsWith('/proctoring-test') ? (
        <ProctoringTestScreen onNavigate={navigate} />
      ) : routePath.startsWith('/proctoring') ? (
        <ProctoringScreen onNavigate={navigate} />
      ) : routePath.startsWith('/live-exam') ? (
        <LiveExamScreen onNavigate={navigate} />
      ) : routePath === '/exam-results' ? (
        <ExamResultsScreen onNavigate={navigate} />
      ) : (
        // Default: redirect based on role
        isFacultyRole(user?.role) ? (
          <FacultyDashboardScreen onNavigate={navigate} />
        ) : (
          <DashboardScreen onNavigate={navigate} />
        )
      )}
    </div>
  );
};

const App: React.FC = () => {
  return (
    <AuthProvider>
      <CourseProvider>
        <AppRoutes />
      </CourseProvider>
    </AuthProvider>
  );
};

export default App;
