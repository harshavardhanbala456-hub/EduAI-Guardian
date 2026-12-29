import React, { useState } from 'react';
import { AlertCircle, ArrowRight, Lock, User } from 'lucide-react';
import { AuthLayout } from '../components/AuthLayout';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { useAuth } from '../services/authContext';
import { dashboardPathForRole } from '../services/roles';

interface LoginScreenProps {
  onNavigate: (path: string) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onNavigate }) => {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);
    try {
      const user = await login(username.trim(), password);
      onNavigate(dashboardPathForRole(user.role));
    } catch (err: any) {
      setError(err?.message || 'Sign in failed. Check your username and password.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout>
      <div className="mb-7">
        <h1 className="font-display text-[32px] font-medium text-qg-ink tracking-tight">
          Sign in
        </h1>
        <p className="text-sm text-qg-muted mt-1.5">
          Enter your account credentials to continue.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 p-3.5 rounded-tile bg-qg-peach-tint border border-qg-peach-soft flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-qg-peach-ink shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-[13px] text-qg-peach-ink leading-snug">{error}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Username"
          name="username"
          type="text"
          autoComplete="username"
          spellCheck={false}
          placeholder="Enter your username…"
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            setError('');
          }}
          required
          leftIcon={<User className="w-4 h-4" aria-hidden="true" />}
        />

        <Input
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          placeholder="Enter your password…"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError('');
          }}
          required
          leftIcon={<Lock className="w-4 h-4" aria-hidden="true" />}
        />

        <div className="flex items-center justify-between pt-1">
          <label className="inline-flex items-center gap-2 cursor-pointer text-[13px] text-qg-secondary">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="w-4 h-4 rounded border-qg-line-strong text-qg-lavender focus:ring-qg-lavender/30"
            />
            <span>Remember me</span>
          </label>
          <button
            type="button"
            onClick={() => setError('Contact your administrator to reset your password.')}
            className="text-[13px] font-medium text-qg-lavender-ink hover:underline cursor-pointer"
          >
            Forgot password?
          </button>
        </div>

        <Button
          type="submit"
          variant="accent"
          size="lg"
          fullWidth
          isLoading={isLoading}
          rightIcon={<ArrowRight className="w-4 h-4" aria-hidden="true" />}
          className="mt-2"
        >
          Sign in
        </Button>
      </form>

      <p className="text-center mt-7 text-[13px] text-qg-muted">
        New to EduAI-Guardian?{' '}
        <button
          type="button"
          onClick={() => onNavigate('/register')}
          className="font-semibold text-qg-lavender-ink hover:underline cursor-pointer"
        >
          Create account
        </button>
      </p>
    </AuthLayout>
  );
};
