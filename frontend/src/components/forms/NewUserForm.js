import React, { useState, useEffect } from 'react';
import { showToast } from '../../utils/toast';
import { X, Save } from 'lucide-react';
import ConfirmationModal from '../modals/ConfirmationModal';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from './ThemedSelect';
import { passwordProblem, PASSWORD_MIN_LENGTH } from '../../utils/passwordPolicy';

const NewUserForm = ({ theme, api, user, onClose, onSuccess, addNotification }) => {
  const { logFormView, logCreate, logError, startAction } = useAudit();
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    role: '',
    specialty: '',
    license: '',
    practice: user?.practice || 'Medical Practice'
  });
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [showSuccessConfirmation, setShowSuccessConfirmation] = useState(false);
  const [availableRoles, setAvailableRoles] = useState([]);
  const [loadingRoles, setLoadingRoles] = useState(true);

  // Log form view on mount
  useEffect(() => {
    startAction();
    logFormView('NewUserForm', {
      module: 'Admin',
      metadata: {
        mode: 'create',
      },
    });
  }, [logFormView, startAction]);

  // Fetch available roles (including system roles for assignment)
  useEffect(() => {
    const fetchRoles = async () => {
      // Set system roles as default fallback (must match database roles table)
      const systemRoles = [
        { id: 'admin', name: 'admin', display_name: 'Administrator', is_system: true },
        { id: 'doctor', name: 'doctor', display_name: 'Doctor/Provider', is_system: true },
        { id: 'patient', name: 'patient', display_name: 'Patient', is_system: true },
        { id: 'nurse', name: 'nurse', display_name: 'Nurse', is_system: true },
        { id: 'receptionist', name: 'receptionist', display_name: 'Receptionist', is_system: true },
        { id: 'billing_manager', name: 'billing_manager', display_name: 'Billing Manager', is_system: true },
        { id: 'crm_manager', name: 'crm_manager', display_name: 'CRM Manager', is_system: true },
        { id: 'staff', name: 'staff', display_name: 'Staff', is_system: true }
      ];

      try {
        const roles = await api.getRoles(false); // false = include all roles (system + custom)

        // If API returns roles, use them; otherwise use system roles as fallback
        if (roles && Array.isArray(roles) && roles.length > 0) {
          setAvailableRoles(roles);
          // Set default role to first available role
          setFormData(prev => prev.role ? prev : { ...prev, role: roles[0].name });
        } else {
          // Use system roles as fallback
          setAvailableRoles(systemRoles);
          setFormData(prev => prev.role ? prev : { ...prev, role: systemRoles[0].name });
        }
      } catch (error) {
        console.error('Error fetching roles:', error);
        // Use system roles as fallback on error
        setAvailableRoles(systemRoles);
        setFormData(prev => prev.role ? prev : { ...prev, role: systemRoles[0].name });
        addNotification('alert', 'Failed to load roles from server, using defaults');
      } finally {
        setLoadingRoles(false);
      }
    };
    fetchRoles();
  }, [api, addNotification]);

  // ESC key handler
  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc, true); // Use capture phase
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Validate passwords
    if (formData.password !== formData.confirmPassword) {
      showToast('alert', 'Passwords do not match');
      return;
    }

    if (formData.password && passwordProblem(formData.password)) {
      showToast('alert', passwordProblem(formData.password));
      return;
    }

    // Show confirmation before submitting
    setShowConfirmation(true);
  };

  const handleActualSubmit = async () => {
    // NOT closed here: ConfirmationModal awaits this handler and closes itself
    // afterwards, showing a spinner meanwhile. Closing it first took that away and
    // left the user on a screen with no sign that anything was happening.

    const initials = `${formData.firstName.charAt(0)}${formData.lastName.charAt(0)}`.toUpperCase();

    const userData = {
      firstName: formData.firstName,
      lastName: formData.lastName,
      email: formData.email,
      phone: formData.phone,
      password: formData.password, // Include password in user data
      role: formData.role,
      specialty: formData.specialty,
      license: formData.license,
      practice: formData.practice,
      avatar: initials,
      preferences: {
        emailNotifications: true,
        smsAlerts: false,
        darkMode: false
      }
    };

    try {
      const newUser = await api.createUser(userData);

      await addNotification('alert', 'User created successfully');

      // Log successful creation
      logCreate('NewUserForm', { ...userData, password: '[REDACTED]' }, {
        module: 'Admin',
        resource_id: newUser.id,
        metadata: {
          role: formData.role,
          email: formData.email,
        },
      });

      // Show success confirmation
      setShowSuccessConfirmation(true);

      // Auto-close after 2 seconds
      setTimeout(() => {
        onSuccess(newUser);
        onClose();
      }, 2000);
    } catch (err) {
      console.error('Error creating user:', err);
      addNotification('alert', 'Failed to create user. Please try again.');

      // Log error
      logError('NewUserForm', 'form', err.message || 'Failed to create user', {
        module: 'Admin',
        metadata: { formData: { ...userData, password: '[REDACTED]' } },
      });
    }
  };

  return (
    <>
      <ConfirmationModal
        theme={theme}
        isOpen={showConfirmation}
        onClose={() => setShowConfirmation(false)}
        onConfirm={handleActualSubmit}
        title="Create User"
        message="Are you sure you want to create this user?"
        type="confirm"
        confirmText="Create"
        cancelText="Cancel"
      />
      <ConfirmationModal
        theme={theme}
        isOpen={showSuccessConfirmation}
        onClose={() => setShowSuccessConfirmation(false)}
        onConfirm={() => {
          setShowSuccessConfirmation(false);
          onClose();
        }}
        title="Success!"
        message="User has been created successfully."
        type="success"
        confirmText="OK"
        showCancel={false}
      />
      <div className={`h-full flex flex-col ${theme === 'dark' ? 'bg-slate-900' : 'bg-gray-50'}`}>
        <div className={`p-6 border-b flex items-center justify-between bg-gradient-to-r from-purple-500/10 to-pink-500/10 ${theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`}>
          <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>Add New User</h2>
          <button onClick={onClose} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-800' : 'hover:bg-gray-100'}`}>
            <X className={`w-5 h-5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>First Name *</label>
                <input
                  type="text"
                  required
                  value={formData.firstName}
                  onChange={(e) => setFormData({...formData, firstName: e.target.value})}
                  className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-500'}`}
                  placeholder="John"
                />
              </div>
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>Last Name *</label>
                <input
                  type="text"
                  required
                  value={formData.lastName}
                  onChange={(e) => setFormData({...formData, lastName: e.target.value})}
                  className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-500'}`}
                  placeholder="Smith"
                />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>Email *</label>
                <input
                  type="email"
                  required
                  value={formData.email}
                  onChange={(e) => setFormData({...formData, email: e.target.value})}
                  className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-500'}`}
                  placeholder="john.smith@aureoncare.tech"
                />
              </div>

              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>Phone</label>
                <input
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => setFormData({...formData, phone: e.target.value})}
                  className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-500'}`}
                  placeholder="(555) 123-4567"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  Password <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <input
                  type="password"
                  required
                  value={formData.password}
                  onChange={(e) => setFormData({...formData, password: e.target.value})}
                  className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-500'}`}
                  placeholder={`Minimum ${PASSWORD_MIN_LENGTH} characters`}
                  minLength={PASSWORD_MIN_LENGTH}
                />
              </div>

              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  Confirm Password <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <input
                  type="password"
                  required
                  value={formData.confirmPassword}
                  onChange={(e) => setFormData({...formData, confirmPassword: e.target.value})}
                  className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-500'}`}
                  placeholder="Re-enter password"
                  minLength={PASSWORD_MIN_LENGTH}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>Role *</label>
                <ThemedSelect
                  theme={theme}
                  focusClass="focus:border-purple-500"
                  required
                  value={formData.role}
                  onChange={(e) => setFormData({...formData, role: e.target.value})}
                  disabled={loadingRoles}
                >
                  {loadingRoles ? (
                    <option>Loading roles...</option>
                  ) : availableRoles.length === 0 ? (
                    <option value="">No custom roles available</option>
                  ) : (
                    <>
                      <option value="">Select a role</option>
                      {availableRoles.map(role => (
                        <option key={role.id} value={role.name}>
                          {role.display_name}
                        </option>
                      ))}
                    </>
                  )}
                </ThemedSelect>
              </div>

              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>License Number</label>
                <input
                  type="text"
                  value={formData.license}
                  onChange={(e) => setFormData({...formData, license: e.target.value})}
                  className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-500'}`}
                  placeholder="MD-123456"
                />
              </div>
            </div>

            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>Specialty</label>
              <input
                type="text"
                value={formData.specialty}
                onChange={(e) => setFormData({...formData, specialty: e.target.value})}
                className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-500'}`}
                placeholder="Internal Medicine"
              />
            </div>

            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>Practice</label>
              <input
                type="text"
                value={formData.practice}
                onChange={(e) => setFormData({...formData, practice: e.target.value})}
                className={`w-full px-4 py-3 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-500'}`}
                placeholder="Central Medical Group"
              />
            </div>
          </div>

          <div className="flex gap-3 mt-6">
            <button
              type="button"
              onClick={onClose}
              className={`flex-1 px-6 py-3 rounded-lg font-medium transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-white' : 'bg-gray-200 hover:bg-gray-300 text-gray-900'}`}
            >Cancel
            </button>
            <button
              type="submit"
              className={`flex-1 px-6 py-3 bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 rounded-lg font-medium transition-colors flex items-center justify-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}
            >
              <Save className="w-5 h-5" />
              Add User
            </button>
          </div>
          </div>
        </form>
      </div>
    </>
  );
};

export default NewUserForm;
