import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Lock, Mail, User as UserIcon } from 'lucide-react';
import { AuthLayout } from '../components/AuthLayout';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { ValidationStatus, PasswordStrength } from '../types';
import { authAPI } from '../services/apiService';

interface RegisterScreenProps {
  onNavigate: (path: string) => void;
}

export const RegisterScreen: React.FC<RegisterScreenProps> = ({ onNavigate }) => {
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
    learningGoal: '',
  });

  const [agreed, setAgreed] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const [emailStatus, setEmailStatus] = useState(ValidationStatus.Idle);
  const [passwordStrength, setPasswordStrength] = useState(PasswordStrength.None);

  useEffect(() => {
    if (formData.email.length > 0) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      setEmailStatus(emailRegex.test(formData.email) ? ValidationStatus.Valid : ValidationStatus.Invalid);
    } else {
      setEmailStatus(ValidationStatus.Idle);
    }

    const pass = formData.password;
    if (pass.length === 0) setPasswordStrength(PasswordStrength.None);
    else if (pass.length < 6) setPasswordStrength(PasswordStrength.Weak);
    else if (pass.length < 10) setPasswordStrength(PasswordStrength.Medium);
    else setPasswordStrength(PasswordStrength.Strong);
  }, [formData.email, formData.password]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!agreed) {
      setError('Accept the terms to create your account.');
      return;
    }
    if (formData.password !== formData.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setIsLoading(true);
    try {
      const nameParts = formData.fullName.trim().split(/\s+/);
      const firstName = nameParts[0] || '';
      const lastName = nameParts.slice(1).join(' ') || '';
      const username = formData.email.split('@')[0];

      await authAPI.register({
        username,
        email: formData.email.trim(),
        password: formData.password,
        password_confirm: formData.confirmPassword,
        role: 'student',
        first_name: firstName,
        last_name: lastName,
      });

      await authAPI.login(username, formData.password);
      setIsSuccess(true);
      window.setTimeout(() => onNavigate('/dashboard'), 1200);
    } catch (err: any) {
      setError(err?.message || 'Registration failed. Check your details and try again.');
    } finally {
      setIsLoading(false);
    }
  };

  if (isSuccess) {
    return (
      <AuthLayout>
        <div className="py-8 text-center">
          <div className="w-12 h-12 rounded-2xl bg-qg-mint-tint border border-qg-mint-soft text-qg-mint-ink flex items-center justify-center mx-auto mb-4">
            <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
          </div>
          <h1 className="font-display text-xl font-semibold text-qg-ink">Account created</h1>
          <p className="text-sm text-qg-muted mt-1.5">Opening your workspace…</p>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      headline="Start learning with structured AI courses and fair exams."
      subline="Create a student account to generate courses, study notes, and track real progress."
    >
      <div className="mb-6">
        <h1 className="font-display text-2xl font-semibold text-qg-ink tracking-tight">
          Create account
        </h1>
        <p className="text-sm text-qg-muted mt-1">Fill in your details below to get started.</p>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-tile bg-qg-peach-tint border border-qg-peach-soft flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 text-qg-peach-ink shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-[13px] text-qg-peach-ink">{error}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <Input
          label="Full name"
          name="fullName"
          autoComplete="name"
          placeholder="Your full name…"
          value={formData.fullName}
          onChange={handleChange}
          required
          leftIcon={<UserIcon className="w-4 h-4" aria-hidden="true" />}
        />

        <Input
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          spellCheck={false}
          placeholder="name@example.com"
          value={formData.email}
          onChange={handleChange}
          status={emailStatus}
          errorMessage={emailStatus === ValidationStatus.Invalid ? 'Enter a valid email address.' : undefined}
          required
          leftIcon={<Mail className="w-4 h-4" aria-hidden="true" />}
        />

        <div>
          <Input
            label="Password"
            name="password"
            type="password"
            autoComplete="new-password"
            placeholder="Create a password…"
            value={formData.password}
            onChange={handleChange}
            required
            leftIcon={<Lock className="w-4 h-4" aria-hidden="true" />}
          />
          {formData.password && (
            <div className="flex items-center gap-2 mt-2">
              <div className="flex-1 flex gap-1 h-1">
                {[0, 1, 2].map((idx) => {
                  const active =
                    (passwordStrength === PasswordStrength.Weak && idx === 0) ||
                    (passwordStrength === PasswordStrength.Medium && idx <= 1) ||
                    passwordStrength === PasswordStrength.Strong;
                  const cls =
                    passwordStrength === PasswordStrength.Weak
                      ? 'bg-qg-peach'
                      : passwordStrength === PasswordStrength.Medium
                        ? 'bg-qg-amber'
                        : 'bg-qg-mint';
                  return (
                    <span
                      key={idx}
                      className={`flex-1 rounded-full ${active ? cls : 'bg-qg-line'}`}
                    />
                  );
                })}
              </div>
              <span className="text-[11px] text-qg-muted capitalize">{passwordStrength}</span>
            </div>
          )}
        </div>

        <Input
          label="Confirm password"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          placeholder="Repeat your password…"
          value={formData.confirmPassword}
          onChange={handleChange}
          status={
            formData.confirmPassword.length > 0 && formData.confirmPassword !== formData.password
              ? ValidationStatus.Invalid
              : ValidationStatus.Idle
          }
          errorMessage={
            formData.confirmPassword.length > 0 && formData.confirmPassword !== formData.password
              ? 'Passwords do not match.'
              : undefined
          }
          required
          leftIcon={<Lock className="w-4 h-4" aria-hidden="true" />}
        />

        <div>
          <label htmlFor="learningGoal" className="block text-[13px] font-medium text-qg-ink mb-1.5">
            Learning goal
          </label>
          <select
            id="learningGoal"
            name="learningGoal"
            value={formData.learningGoal}
            onChange={handleChange}
            required
            className="w-full h-11 px-3.5 rounded-[11px] bg-qg-surface border border-qg-line text-sm text-qg-ink focus:outline-none focus:ring-2 focus:ring-qg-lavender/20 focus:border-qg-lavender"
          >
            <option value="" disabled>
              Select a goal…
            </option>
            <option value="career">Career advancement</option>
            <option value="skills">Skill development</option>
            <option value="academic">Academic preparation</option>
            <option value="hobby">Personal interest</option>
          </select>
        </div>

        <label className="flex items-start gap-2.5 pt-1 text-[13px] text-qg-secondary cursor-pointer">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 w-4 h-4 rounded border-qg-line-strong text-qg-lavender focus:ring-qg-lavender/30"
          />
          <span>I agree to the terms of service and privacy policy.</span>
        </label>

        <Button type="submit" variant="primary" size="lg" fullWidth isLoading={isLoading}>
          Create account
        </Button>
      </form>

      <p className="text-center mt-6 text-[13px] text-qg-muted">
        Already have an account?{' '}
        <button
          type="button"
          onClick={() => onNavigate('/login')}
          className="font-semibold text-qg-lavender-ink hover:underline cursor-pointer"
        >
          Sign in
        </button>
      </p>
    </AuthLayout>
  );
};
