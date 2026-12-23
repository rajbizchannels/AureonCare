import React, { useState, useEffect, useCallback } from 'react';
import { showToast } from '../../utils/toast';
import { X } from 'lucide-react';
import { useAudit } from '../../hooks/useAudit';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';
import { passwordProblem, PASSWORD_MIN_LENGTH } from '../../utils/passwordPolicy';

const useT = () => getTranslations(useOptionalApp()?.language || 'en');

const ForgotPasswordModal = ({ theme, api, onClose }) => {
  const t = useT();
  const { logModalOpen, logModalClose, logError, startAction } = useAudit();
  const [email, setEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [step, setStep] = useState(1); // 1: request reset, 2: enter new password
  const [resetError, setResetError] = useState('');
  const [resetSuccess, setResetSuccess] = useState('');

  // Log modal open on mount
  useEffect(() => {
    startAction();
    logModalOpen('ForgotPasswordModal', {
      module: 'Auth',
      metadata: {
        step: 1,
      },
    });
  }, [logModalOpen, startAction]);

  // Handle close with audit logging
  const handleClose = useCallback(() => {
    logModalClose('ForgotPasswordModal', {
      module: 'Auth',
      metadata: {
        step: step,
        resetSuccess: !!resetSuccess,
      },
    });
    onClose();
  }, [logModalClose, onClose, step, resetSuccess]);

  // ESC key handler
  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', handleEsc, true); // Use capture phase
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [handleClose]);

  const handleRequestReset = async (e) => {
    e.preventDefault();
    setResetError('');
    setResetSuccess('');

    try {
      await api.forgotPassword(email);
      setResetSuccess(t.forgotPwSentInline || 'Password reset instructions sent! Check your email.');
      showToast('success', t.forgotPwSentToast || 'Password reset instructions sent. Check your email.');
      // SEC-04: the reset token is delivered only via email, never in the API
      // response. The user pastes the token they received into the step-2 field.
      setStep(2);
    } catch (error) {
      setResetError(error.message || t.forgotPwSendFailed || 'Failed to send reset email');
      showToast('alert', error.message || t.forgotPwSendFailed || 'Failed to send reset email');
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setResetError('');

    if (newPassword !== confirmPassword) {
      setResetError(t.forgotPwMismatch || 'Passwords do not match');
      showToast('alert', t.forgotPwMismatch || 'Passwords do not match');
      return;
    }

    const pwProblem = passwordProblem(newPassword);
    if (pwProblem) {
      setResetError(pwProblem);
      showToast('alert', pwProblem);
      return;
    }

    try {
      await api.resetPassword(resetToken, newPassword);
      setResetSuccess(t.forgotPwDoneInline || 'Password reset successfully! You can now login.');
      // The dialog closes itself in 2 s; the toast outlives it.
      showToast('success', t.forgotPwDoneToast || 'Password reset successfully. You can now sign in with your new password.');
      setTimeout(() => {
        handleClose();
        setStep(1);
        setEmail('');
        setResetToken('');
        setNewPassword('');
        setConfirmPassword('');
      }, 2000);
    } catch (error) {
      logError('ForgotPasswordModal', 'modal', error.message, {
        module: 'Auth',
        metadata: {
          step: 2,
        },
      });
      setResetError(error.message || t.forgotPwResetFailed || 'Failed to reset password');
      showToast('alert', error.message || t.forgotPwResetFailed || 'Failed to reset password');
    }
  };

  return (
    <div className={`fixed inset-0 backdrop-blur-sm z-50 flex items-center justify-center p-4 ${theme === 'dark' ? 'bg-black/50' : 'bg-black/30'}`} onClick={handleClose}>
      <div className={`rounded-xl border max-w-md w-full p-6 ${theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-6">
          <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
            {step === 1 ? (t.forgotPwTitle || 'Forgot Password') : (t.forgotPwResetTitle || 'Reset Password')}
          </h2>
          <button onClick={handleClose} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-800' : 'hover:bg-gray-100'}`}>
            <X className={`w-5 h-5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
          </button>
        </div>

        {resetError && (
          <div className="mb-4 p-3 bg-red-500/20 border border-red-500 rounded-lg">
            <p className="text-red-400 text-sm">{resetError}</p>
          </div>
        )}

        {resetSuccess && (
          <div className="mb-4 p-3 bg-green-500/20 border border-green-500 rounded-lg">
            <p className="text-green-400 text-sm">{resetSuccess}</p>
          </div>
        )}

        {step === 1 ? (
          <form onSubmit={handleRequestReset} className="space-y-4">
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.forgotPwEmailAddress || 'Email Address'}
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-cyan-500 ${
                  theme === 'dark'
                    ? 'bg-slate-800 border-slate-700 text-white'
                    : 'bg-white border-gray-300 text-gray-900'
                }`}
                required
                placeholder={t.forgotPwEmailPlaceholder || 'your.email@example.com'}
              />
            </div>
            <button
              type="submit"
              className="w-full px-4 py-3 bg-gradient-to-r from-cyan-700 to-blue-600 hover:from-cyan-800 hover:to-blue-700 rounded-lg font-medium transition-colors text-white"
            >
              {t.forgotPwSendLink || 'Send Reset Link'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleResetPassword} className="space-y-4">
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.forgotPwTokenLabel || 'Reset Token (Check your email)'}
              </label>
              <input
                type="text"
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-cyan-500 ${
                  theme === 'dark'
                    ? 'bg-slate-800 border-slate-700 text-white'
                    : 'bg-white border-gray-300 text-gray-900'
                }`}
                required
                placeholder={t.forgotPwTokenPlaceholder || 'Enter reset token from email'}
              />
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.forgotPwNewPassword || 'New Password'}
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-cyan-500 ${
                  theme === 'dark'
                    ? 'bg-slate-800 border-slate-700 text-white'
                    : 'bg-white border-gray-300 text-gray-900'
                }`}
                required
                minLength={PASSWORD_MIN_LENGTH}
                placeholder={t.forgotPwNewPasswordPlaceholder || 'Enter new password'}
              />
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.forgotPwConfirmNewPassword || 'Confirm New Password'}
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-cyan-500 ${
                  theme === 'dark'
                    ? 'bg-slate-800 border-slate-700 text-white'
                    : 'bg-white border-gray-300 text-gray-900'
                }`}
                required
                minLength={PASSWORD_MIN_LENGTH}
                placeholder={t.forgotPwConfirmPlaceholder || 'Confirm new password'}
              />
            </div>
            <button
              type="submit"
              className="w-full px-4 py-3 bg-gradient-to-r from-cyan-700 to-blue-600 hover:from-cyan-800 hover:to-blue-700 rounded-lg font-medium transition-colors text-white"
            >
              {t.forgotPwResetTitle || 'Reset Password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default ForgotPasswordModal;
