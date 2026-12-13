import React, { useState, useEffect, useCallback } from 'react';
import useWhatsAppAvailable, { whatsappKey } from '../../hooks/useWhatsAppAvailable';
import { X, MessageCircle, Phone, Edit2, Check, ToggleLeft, ToggleRight } from 'lucide-react';
import ConfirmationModal from './ConfirmationModal';
import { getTranslations } from '../../config/translations';
import { useAudit } from '../../hooks/useAudit';
import { isPhoneValid, validateOptionalPhone } from '../../utils/validators';
import TwoFactorPanel from '../TwoFactorPanel';
import ProviderListingPanel from '../ProviderListingPanel';
import DeleteAccountDialog from '../account/DeleteAccountDialog';
import { openPracticeChooser } from '../layout/PracticeChooser';

const UserProfileModal = ({
  theme,
  user,
  onClose,
  setCurrentView,
  setEditingItem,
  showChangePassword,
  setShowChangePassword,
  updateUserPreferences,
  setTheme,
  api,
  addNotification,
  language
}) => {
  const { logModalOpen, logModalClose, logError, startAction } = useAudit();
  const t = getTranslations(language || 'en');
  const whatsappAvailable = useWhatsAppAvailable(whatsappKey(user));
  // Local state for password change
  const [localPasswordData, setLocalPasswordData] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);

  // WhatsApp state — defaults to the user's phone number
  const [whatsappNumber, setWhatsappNumber] = useState(
    user?.preferences?.whatsappNumber ?? user?.phone ?? ''
  );
  const [editingWhatsapp, setEditingWhatsapp] = useState(false);
  // How many practices this person works at; the "Switch practice" row shows only for 2+.
  const [practiceCount, setPracticeCount] = useState(0);
  useEffect(() => {
    if (user?.role === 'patient') return;
    api?.getMyPractices?.().then((d) => setPracticeCount((d && d.practices && d.practices.length) || 0)).catch(() => {});
  }, [user?.role, api]);
  const [whatsappDraft, setWhatsappDraft] = useState('');
  const [whatsappDraftError, setWhatsappDraftError] = useState('');

  // Log modal open on mount
  useEffect(() => {
    startAction();
    logModalOpen('UserProfileModal', {
      module: 'Profile',
      metadata: {
        userId: user?.id,
        userRole: user?.role,
      },
    });
  }, [logModalOpen, startAction, user?.id, user?.role]);

  // Handle close with audit logging
  const handleClose = useCallback(() => {
    logModalClose('UserProfileModal', {
      module: 'Profile',
      metadata: {
        userId: user?.id,
        userRole: user?.role,
      },
    });
    setShowChangePassword(false);
    onClose();
  }, [logModalClose, onClose, setShowChangePassword, user?.id, user?.role]);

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

  const handlePasswordChange = async (e) => {
    e.preventDefault();

    // Validation
    if (!localPasswordData.currentPassword || !localPasswordData.newPassword || !localPasswordData.confirmPassword) {
      await addNotification('alert', t.fillAllPasswordFields);
      return;
    }

    if (localPasswordData.newPassword !== localPasswordData.confirmPassword) {
      await addNotification('alert', t.passwordsDoNotMatch);
      return;
    }

    if (localPasswordData.newPassword.length < 6) {
      await addNotification('alert', t.passwordTooShort);
      return;
    }

    // Show confirmation modal before changing password
    setShowConfirmation(true);
  };

  const handleActualPasswordChange = async () => {
    setShowConfirmation(false);

    try {
      await api.changePassword(localPasswordData.currentPassword, localPasswordData.newPassword);
      await addNotification('success', t.passwordChanged);
      setLocalPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setShowChangePassword(false);
    } catch (error) {
      logError('UserProfileModal', 'modal', error.message, {
        module: 'Profile',
        metadata: {
          userId: user?.id,
        },
      });
      await addNotification('alert', error.message || t.failedToChangePassword);
    }
  };

  return (
    <>
      <ConfirmationModal
        theme={theme}
        isOpen={showConfirmation}
        onClose={() => setShowConfirmation(false)}
        onConfirm={handleActualPasswordChange}
        title={t.confirmPasswordChange || 'Confirm Password Change'}
        message={t.confirmPasswordChangeMessage || 'Are you sure you want to change your password?'}
        type="confirm"
        confirmText={t.updatePassword || 'Update Password'}
        cancelText={t.cancel || 'Cancel'}
      />
      <div className={`fixed inset-0 backdrop-blur-sm z-50 flex items-center justify-center p-4 ${theme === 'dark' ? 'bg-black/50' : 'bg-black/30'}`} onClick={handleClose}>
        <div className={`rounded-xl border max-w-2xl w-full max-h-[90vh] overflow-hidden ${theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`} onClick={e => e.stopPropagation()}>
        <div className={`flex items-center justify-between p-6 border-b ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.userProfile || 'User Profile'}</h2>
          <button onClick={handleClose} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-800' : 'hover:bg-gray-100'}`}>
            <X className={`w-5 h-5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto max-h-[calc(90vh-80px)] space-y-6">
          <div className="flex items-center gap-4">
            <div className={`w-20 h-20 bg-gradient-to-br from-purple-500 to-pink-500 rounded-full flex items-center justify-center text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              {user.avatar}
            </div>
            <div>
              <h3 className={`text-xl font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{user.name}</h3>
              <p className={`capitalize ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{user.role}</p>
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{user.practice}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className={`rounded-lg p-4 ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100/50'}`}>
              <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.firstName || 'First Name'}</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{user.firstName || t.notApplicable || 'N/A'}</p>
            </div>
            <div className={`rounded-lg p-4 ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100/50'}`}>
              <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.lastName || 'Last Name'}</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{user.lastName || t.notApplicable || 'N/A'}</p>
            </div>
            <div className={`rounded-lg p-4 ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100/50'}`}>
              <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.role || 'Role'}</p>
              <p className={`capitalize font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{user.role || t.notApplicable || 'N/A'}</p>
            </div>
            <div className={`rounded-lg p-4 ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100/50'}`}>
              <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.email || 'Email'}</p>
              <p className={`${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{user.email || t.notApplicable || 'N/A'}</p>
            </div>
            <div className={`rounded-lg p-4 ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100/50'}`}>
              <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.phone || 'Phone'}</p>
              <p className={`${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{user.phone || t.notApplicable || 'N/A'}</p>
            </div>
            <div className={`rounded-lg p-4 ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100/50'}`}>
              <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.license || 'License'}</p>
              <p className={`${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{user.license || t.notApplicable || 'N/A'}</p>
            </div>
            <div className={`rounded-lg p-4 ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100/50'}`}>
              <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.specialty || 'Specialty'}</p>
              <p className={`${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{user.specialty || t.notApplicable || 'N/A'}</p>
            </div>
          </div>

          {/* Security before preferences: this is the control that matters, and burying it
              under notification toggles is how it goes unused. */}
          <TwoFactorPanel theme={theme} api={api} addNotification={addNotification} />

          {/* Providers only: consent to appear on the practice's public profile. */}
          <ProviderListingPanel theme={theme} api={api} addNotification={addNotification} />

          <div className={`rounded-lg p-4 border ${theme === 'dark' ? 'border-red-900/60 bg-red-950/20' : 'border-red-200 bg-red-50'}`}>
            <h4 className={`font-semibold ${theme === 'dark' ? 'text-red-300' : 'text-red-700'}`}>Delete my account</h4>
            <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-600'}`}>
              Removes your sign-in and personal settings. Records you wrote stay with the practice and keep your name.
            </p>
            <button
              type="button"
              onClick={() => setShowDeleteAccount(true)}
              className="mt-3 px-4 py-2 rounded-lg text-sm font-medium bg-red-600 hover:bg-red-700 text-white"
            >
              Delete my account
            </button>
          </div>
          {showDeleteAccount && (
            <DeleteAccountDialog
              theme={theme}
              api={api}
              mode="staff"
              addNotification={addNotification}
              onClose={() => setShowDeleteAccount(false)}
              onDeleted={async () => {
                try { await api.logout(); } catch (e) { /* signed out locally anyway */ }
                api.clearToken();
                window.location.assign('/');
              }}
            />
          )}

          <div className={`rounded-lg p-4 ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100/50'}`}>
            <h4 className={`font-semibold mb-3 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.preferences || 'Preferences'}</h4>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className={`${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.emailNotifications || 'Email Notifications'}</span>
                <button
                  role="switch" aria-checked={!!((user.preferences?.emailNotifications ?? true))}
                  type="button"
                  onClick={async () => {
                    const newValue = !(user.preferences?.emailNotifications ?? true);
                    const success = await updateUserPreferences({ emailNotifications: newValue });
                    if (success) {
                      await addNotification('success', t.preferenceSaved);
                    }
                  }}
                  className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
                >
                  {(user.preferences?.emailNotifications ?? true) ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                </button>
              </div>
              {/* Moved here when the header settings dialog was removed. This modal is the
                  only place every staff role can reach their own preferences — the Settings
                  group in pane 1 is admin-only — so the toggle had to come with it. */}
              <div className="flex items-center justify-between">
                <span className={`${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.pushNotifications || 'Push Notifications'}
                </span>
                <button
                  role="switch" aria-checked={!!((user.preferences?.pushNotifications ?? true))}
                  type="button"
                  onClick={async () => {
                    const newValue = !(user.preferences?.pushNotifications ?? true);
                    const success = await updateUserPreferences({ pushNotifications: newValue });
                    if (success) {
                      await addNotification('success', t.preferenceSaved);
                    }
                  }}
                  className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
                >
                  {(user.preferences?.pushNotifications ?? true) ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                </button>
              </div>
              <div className="flex items-center justify-between">
                <span className={`${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.smsAlerts || 'SMS Alerts'}</span>
                <button
                  role="switch" aria-checked={!!((user.preferences?.smsAlerts ?? true))}
                  type="button"
                  onClick={async () => {
                    const newValue = !(user.preferences?.smsAlerts ?? true);
                    const success = await updateUserPreferences({ smsAlerts: newValue });
                    if (success) {
                      await addNotification('success', t.preferenceSaved);
                    }
                  }}
                  className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
                >
                  {(user.preferences?.smsAlerts ?? true) ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                </button>
              </div>
              {/* WhatsApp Number + Notification Toggle */}
              {whatsappAvailable && (<div className={`rounded-lg p-3 space-y-3 ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-gray-100'}`}>
                <div className="flex items-center gap-2 mb-1">
                  <MessageCircle className="w-4 h-4 text-green-500" />
                  <span className={`text-sm font-medium ${theme === 'dark' ? 'text-slate-200' : 'text-gray-800'}`}>
                    WhatsApp
                  </span>
                </div>

                {/* WhatsApp number field */}
                <div className="flex items-center gap-2">
                  <Phone className={`w-4 h-4 flex-shrink-0 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-400'}`} />
                  {editingWhatsapp ? (
                    <>
                      <div className="flex-1 flex flex-col gap-1">
                        <input
                          type="tel"
                          value={whatsappDraft}
                          onChange={e => { setWhatsappDraft(e.target.value); setWhatsappDraftError(''); }}
                          placeholder="+1 555 000 0000"
                          className={`w-full text-sm px-2 py-1 rounded border focus:outline-none ${
                            whatsappDraftError
                              ? 'border-red-500 focus:border-red-500'
                              : 'focus:border-green-500'
                          } ${
                            theme === 'dark'
                              ? 'bg-slate-600 border-slate-500 text-white'
                              : 'bg-white border-gray-300 text-gray-900'
                          }`}
                          autoFocus
                        />
                        {whatsappDraftError && (
                          <p className="text-xs text-red-500">{whatsappDraftError}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const trimmed = whatsappDraft.trim();
                          const err = validateOptionalPhone(trimmed);
                          if (err) { setWhatsappDraftError(err); return; }
                          setWhatsappNumber(trimmed);
                          setEditingWhatsapp(false);
                          setWhatsappDraftError('');
                          const success = await updateUserPreferences({ whatsappNumber: trimmed });
                          if (success) await addNotification('success', t.preferenceSaved || 'Preference saved');
                        }}
                        className="p-1 rounded text-green-500 hover:bg-green-500/10 transition-colors flex-shrink-0"
                        title="Save"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => { setEditingWhatsapp(false); setWhatsappDraftError(''); }}
                        className={`p-1 rounded transition-colors flex-shrink-0 ${theme === 'dark' ? 'text-slate-400 hover:bg-slate-600' : 'text-gray-400 hover:bg-gray-200'}`}
                        title="Cancel"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </>
                  ) : (
                    <>
                      <span className={`flex-1 text-sm ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                        {whatsappNumber || (t.notApplicable || 'N/A')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setWhatsappDraft(whatsappNumber);
                          setEditingWhatsapp(true);
                        }}
                        className={`p-1 rounded transition-colors ${
                          theme === 'dark' ? 'text-slate-400 hover:text-white hover:bg-slate-600' : 'text-gray-400 hover:text-gray-700 hover:bg-gray-200'
                        }`}
                        title="Edit WhatsApp number"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>

                {/* WhatsApp notifications toggle */}
                <div className="flex items-center justify-between">
                  <div>
                    <span className={`text-sm ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      {t.whatsappNotifications || 'WhatsApp Notifications'}
                    </span>
                    {!isPhoneValid(whatsappNumber) && (
                      <p className={`text-xs mt-0.5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                        {whatsappNumber ? 'Enter a valid WhatsApp number' : 'Enter a WhatsApp number first'}
                      </p>
                    )}
                  </div>
                  <button
                    role="switch" aria-checked={!!((user.preferences?.whatsappNotifications && isPhoneValid(whatsappNumber)))}
                    type="button"
                    disabled={!isPhoneValid(whatsappNumber)}
                    onClick={async () => {
                      if (!isPhoneValid(whatsappNumber)) return;
                      const newValue = !(user.preferences?.whatsappNotifications ?? false);
                      const success = await updateUserPreferences({ whatsappNotifications: newValue });
                      if (success) await addNotification('success', t.preferenceSaved || 'Preference saved');
                    }}
                    className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
                  >
                    {(user.preferences?.whatsappNotifications && isPhoneValid(whatsappNumber)) ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                  </button>
                </div>
              </div>)}

              <div className="flex items-center justify-between">
                <span className={`${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.darkMode || 'Dark Mode'}</span>
                <button
                  role="switch" aria-checked={!!(theme === 'dark')}
                  type="button"
                  onClick={async () => {
                    const isDark = theme !== 'dark';
                    setTheme(isDark ? 'dark' : 'light');
                    const success = await updateUserPreferences({ darkMode: isDark });
                    if (success) {
                      await addNotification('success', t.themePreferenceSaved);
                    }
                  }}
                  className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
                >
                  {(theme === 'dark') ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                </button>
              </div>
            </div>
          </div>

          {/* People at several practices switch here (it used to sit in the top bar). */}
          {practiceCount > 1 && (
            <div className={`rounded-lg p-4 flex items-center justify-between gap-3 ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100/50'}`}>
              <div>
                <h4 className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>Practice</h4>
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>You work at {practiceCount} practices.</p>
              </div>
              <button type="button" onClick={() => { handleClose(); openPracticeChooser(); }}
                      className="px-3 py-1.5 rounded-lg text-sm font-medium bg-teal-700 hover:bg-teal-800 text-white">
                Switch practice
              </button>
            </div>
          )}

          {/* Change Password Section */}
          <div className={`rounded-lg p-4 ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100/50'}`}>
            <div className="flex items-center justify-between mb-3">
              <h4 className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.security || 'Security'}</h4>
              <button
                onClick={() => {
                  setShowChangePassword(!showChangePassword);
                  if (!showChangePassword) {
                    setLocalPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' });
                  }
                }}
                className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                  showChangePassword
                    ? 'bg-red-500/20 hover:bg-red-500/30 text-red-400'
                    : 'bg-blue-500/20 hover:bg-blue-500/30 text-blue-400'
                }`}
              >
                {showChangePassword ? (t.cancel || 'Cancel') : (t.changePassword || 'Change Password')}
              </button>
            </div>

            {showChangePassword && (
              <form onSubmit={handlePasswordChange} className="space-y-3 mt-4">
                <div>
                  <label className={`block text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.currentPassword || 'Current Password'}
                  </label>
                  <input
                    type="password"
                    value={localPasswordData.currentPassword}
                    onChange={(e) => setLocalPasswordData({ ...localPasswordData, currentPassword: e.target.value })}
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-cyan-500 ${
                      theme === 'dark'
                        ? 'bg-slate-700 border-slate-600 text-white'
                        : 'bg-white border-gray-300 text-gray-900'
                    }`}
                    required
                  />
                </div>
                <div>
                  <label className={`block text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.newPassword || 'New Password'}
                  </label>
                  <input
                    type="password"
                    value={localPasswordData.newPassword}
                    onChange={(e) => setLocalPasswordData({ ...localPasswordData, newPassword: e.target.value })}
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-cyan-500 ${
                      theme === 'dark'
                        ? 'bg-slate-700 border-slate-600 text-white'
                        : 'bg-white border-gray-300 text-gray-900'
                    }`}
                    required
                    minLength={6}
                  />
                </div>
                <div>
                  <label className={`block text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.confirmNewPassword || 'Confirm New Password'}
                  </label>
                  <input
                    type="password"
                    value={localPasswordData.confirmPassword}
                    onChange={(e) => setLocalPasswordData({ ...localPasswordData, confirmPassword: e.target.value })}
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-cyan-500 ${
                      theme === 'dark'
                        ? 'bg-slate-700 border-slate-600 text-white'
                        : 'bg-white border-gray-300 text-gray-900'
                    }`}
                    required
                    minLength={6}
                  />
                </div>
                <button
                  type="submit"
                  className="w-full px-4 py-3 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 rounded-lg font-medium transition-colors text-white"
                >
                  {t.updatePassword || 'Update Password'}
                </button>
              </form>
            )}
          </div>

          <div className="flex gap-3">
            <button
              onClick={() => {
                setCurrentView('edit');
                setEditingItem({ type: 'userProfile', data: user });
              }}
              className={`flex-1 px-4 py-3 rounded-lg font-medium transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-white' : 'bg-gray-200 hover:bg-gray-300 text-gray-900'}`}
            >
              {t.editProfile || 'Edit Profile'}
            </button>
            <button onClick={handleClose} className={`flex-1 px-4 py-3 bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 rounded-lg font-medium transition-colors ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              {t.close || 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
    </>
  );
};

export default UserProfileModal;
