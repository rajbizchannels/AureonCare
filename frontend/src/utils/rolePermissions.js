/**
 * Role-Based Access Control (RBAC) Utilities
 * Maps user roles to their default permissions for modules and features
 */

// Default permissions for each role
// These match the permissions defined in the database migration 014_create_rbac_and_plans.sql
export const rolePermissions = {
  admin: {
    patients: { view: true, create: true, edit: true, delete: true },
    appointments: { view: true, create: true, edit: true, delete: true },
    claims: { view: true, create: true, edit: true, delete: true },
    ehr: { view: true, create: true, edit: true, delete: true },
    telehealth: { view: true, create: true, edit: true, delete: true },
    messages: { view: true, create: true, edit: true, delete: true },
    crm: { view: true, create: true, edit: true, delete: true },
    rcm: { view: true, create: true, edit: true, delete: true },
    accounts: { view: true, create: true, edit: true, delete: true },
    practiceManagement: { view: true, create: true, edit: true, delete: true },
    clinicalServices: { view: true, create: true, edit: true, delete: true },
    reports: { view: true, create: true, edit: true, delete: true },
    users: { view: true, create: true, edit: true, delete: true },
    settings: { view: true, create: true, edit: true, delete: true },
    backup: { view: true, create: true, edit: true, delete: true },
    audit: { view: true, create: false, edit: false, delete: true },
    admin: { users: true, roles: true, plans: true, settings: true }
  },
  doctor: {
    patients: { view: true, create: true, edit: true, delete: false },
    appointments: { view: true, create: true, edit: true, delete: false },
    claims: { view: true, create: true, edit: false, delete: false },
    ehr: { view: true, create: true, edit: true, delete: false },
    telehealth: { view: true, create: true, edit: true, delete: false },
    messages: { view: true, create: true, edit: false, delete: false },
    crm: { view: true, create: false, edit: false, delete: false },
    rcm: { view: true, create: false, edit: false, delete: false },
    accounts: { view: true, create: false, edit: false, delete: false },
    practiceManagement: { view: true, create: true, edit: true, delete: false },
    clinicalServices: { view: true, create: true, edit: true, delete: false },
    reports: { view: true, create: true, edit: false, delete: false },
    users: { view: true, create: false, edit: false, delete: false },
    settings: { view: false, create: false, edit: false, delete: false },
    backup: { view: false, create: false, edit: false, delete: false },
    audit: { view: false, create: false, edit: false, delete: false },
    admin: { users: false, roles: false, plans: false, settings: false }
  },
  patient: {
    patients: { view: true, create: false, edit: false, delete: false },
    appointments: { view: true, create: true, edit: false, delete: false },
    claims: { view: true, create: false, edit: false, delete: false },
    ehr: { view: true, create: false, edit: false, delete: false },
    telehealth: { view: true, create: false, edit: false, delete: false },
    messages: { view: true, create: true, edit: false, delete: false },
    crm: { view: false, create: false, edit: false, delete: false },
    rcm: { view: true, create: false, edit: false, delete: false },
    practiceManagement: { view: true, create: false, edit: false, delete: false },
    clinicalServices: { view: true, create: false, edit: false, delete: false },
    reports: { view: false, create: false, edit: false, delete: false },
    users: { view: false, create: false, edit: false, delete: false },
    settings: { view: false, create: false, edit: false, delete: false },
    backup: { view: false, create: false, edit: false, delete: false },
    audit: { view: false, create: false, edit: false, delete: false },
    admin: { users: false, roles: false, plans: false, settings: false }
  },
  nurse: {
    patients: { view: true, create: true, edit: true, delete: false },
    appointments: { view: true, create: true, edit: true, delete: false },
    claims: { view: true, create: false, edit: false, delete: false },
    ehr: { view: true, create: true, edit: true, delete: false },
    telehealth: { view: true, create: true, edit: false, delete: false },
    messages: { view: true, create: true, edit: false, delete: false },
    crm: { view: false, create: false, edit: false, delete: false },
    rcm: { view: false, create: false, edit: false, delete: false },
    accounts: { view: true, create: false, edit: false, delete: false },
    practiceManagement: { view: true, create: true, edit: true, delete: false },
    clinicalServices: { view: true, create: true, edit: false, delete: false },
    reports: { view: true, create: false, edit: false, delete: false },
    users: { view: false, create: false, edit: false, delete: false },
    settings: { view: false, create: false, edit: false, delete: false },
    backup: { view: false, create: false, edit: false, delete: false },
    audit: { view: false, create: false, edit: false, delete: false },
    admin: { users: false, roles: false, plans: false, settings: false }
  },
  receptionist: {
    patients: { view: true, create: true, edit: true, delete: false },
    appointments: { view: true, create: true, edit: true, delete: false },
    claims: { view: true, create: false, edit: false, delete: false },
    ehr: { view: false, create: false, edit: false, delete: false },
    telehealth: { view: true, create: false, edit: false, delete: false },
    messages: { view: true, create: true, edit: false, delete: false },
    crm: { view: true, create: true, edit: true, delete: false },
    rcm: { view: true, create: false, edit: false, delete: false },
    accounts: { view: true, create: false, edit: false, delete: false },
    practiceManagement: { view: true, create: true, edit: true, delete: false },
    clinicalServices: { view: false, create: false, edit: false, delete: false },
    reports: { view: false, create: false, edit: false, delete: false },
    users: { view: false, create: false, edit: false, delete: false },
    settings: { view: false, create: false, edit: false, delete: false },
    backup: { view: false, create: false, edit: false, delete: false },
    audit: { view: false, create: false, edit: false, delete: false },
    admin: { users: false, roles: false, plans: false, settings: false }
  },
  billing_manager: {
    patients: { view: true, create: false, edit: false, delete: false },
    appointments: { view: true, create: false, edit: false, delete: false },
    claims: { view: true, create: true, edit: true, delete: false },
    ehr: { view: false, create: false, edit: false, delete: false },
    telehealth: { view: false, create: false, edit: false, delete: false },
    messages: { view: true, create: true, edit: false, delete: false },
    crm: { view: false, create: false, edit: false, delete: false },
    rcm: { view: true, create: true, edit: true, delete: false },
    accounts: { view: true, create: true, edit: true, delete: false },
    practiceManagement: { view: true, create: false, edit: false, delete: false },
    clinicalServices: { view: false, create: false, edit: false, delete: false },
    reports: { view: true, create: true, edit: false, delete: false },
    users: { view: false, create: false, edit: false, delete: false },
    settings: { view: false, create: false, edit: false, delete: false },
    backup: { view: false, create: false, edit: false, delete: false },
    audit: { view: false, create: false, edit: false, delete: false },
    admin: { users: false, roles: false, plans: false, settings: false }
  },
  crm_manager: {
    patients: { view: true, create: false, edit: false, delete: false },
    appointments: { view: true, create: false, edit: false, delete: false },
    claims: { view: false, create: false, edit: false, delete: false },
    ehr: { view: false, create: false, edit: false, delete: false },
    telehealth: { view: false, create: false, edit: false, delete: false },
    messages: { view: true, create: true, edit: false, delete: false },
    crm: { view: true, create: true, edit: true, delete: true },
    rcm: { view: false, create: false, edit: false, delete: false },
    practiceManagement: { view: true, create: false, edit: false, delete: false },
    clinicalServices: { view: false, create: false, edit: false, delete: false },
    reports: { view: true, create: true, edit: false, delete: false },
    users: { view: false, create: false, edit: false, delete: false },
    settings: { view: false, create: false, edit: false, delete: false },
    backup: { view: false, create: false, edit: false, delete: false },
    audit: { view: false, create: false, edit: false, delete: false },
    admin: { users: false, roles: false, plans: false, settings: false }
  },
  staff: {
    patients: { view: true, create: true, edit: true, delete: false },
    appointments: { view: true, create: true, edit: true, delete: false },
    claims: { view: true, create: true, edit: false, delete: false },
    ehr: { view: true, create: false, edit: false, delete: false },
    telehealth: { view: true, create: true, edit: false, delete: false },
    messages: { view: true, create: true, edit: false, delete: false },
    crm: { view: true, create: true, edit: true, delete: false },
    rcm: { view: true, create: true, edit: true, delete: false },
    accounts: { view: true, create: false, edit: false, delete: false },
    practiceManagement: { view: true, create: true, edit: true, delete: false },
    clinicalServices: { view: true, create: false, edit: false, delete: false },
    reports: { view: true, create: false, edit: false, delete: false },
    users: { view: false, create: false, edit: false, delete: false },
    settings: { view: false, create: false, edit: false, delete: false },
    backup: { view: false, create: false, edit: false, delete: false },
    audit: { view: false, create: false, edit: false, delete: false },
    admin: { users: false, roles: false, plans: false, settings: false }
  }
};

// Map modules to required permissions
export const modulePermissions = {
  dashboard: null, // Dashboard is accessible to all authenticated users
  practiceManagement: 'appointments', // Requires appointments.view
  providerManagement: 'patients', // Requires patients.view
  ehr: 'ehr', // Requires ehr.view
  uploadReview: 'ehr', // Patient uploads awaiting review: the chart's own permission
  telehealth: 'appointments', // Requires appointments.view
  rcm: 'rcm', // Requires rcm.view
  accounts: 'accounts', // Requires accounts.view
  inventory: null, // No dedicated permission yet — open to all authenticated staff
  camps: 'appointments', // Camps are scheduled work — anyone who can see appointments can see camps
  crm: 'crm', // Requires crm.view
  reports: 'reports', // Requires reports.view
  integrations: 'admin', // Requires admin permissions
  messages: 'messages', // Requires messages.view
  clinicalServices: 'ehr', // Requires ehr.view (includes FHIR, pharmacies, laboratories)
  formManagement: 'ehr', // Requires ehr.view (providers, staff, and admins)
  patientPortal: null, // Patients can access their own portal
  adminPanel: 'admin', // Requires admin.users
  offeringManagement: 'admin' // Requires admin.settings
};

/**
 * Check if a user has a specific permission
 * @param {Object} user - User object with role property
 * @param {string} module - Module name (e.g., 'patients', 'appointments')
 * @param {string} action - Action name (e.g., 'view', 'create', 'edit', 'delete')
 * @returns {boolean} - True if user has permission
 */
export const hasPermission = (user, module, action) => {
  if (!user || !user.role) return false;

  const role = user.role;
  const permissions = rolePermissions[role];

  if (!permissions) return false;
  if (!permissions[module]) return false;

  return permissions[module][action] === true;
};

/**
 * Check if a user can access a module
 * @param {Object} user - User object with role property
 * @param {string} moduleId - Module ID (e.g., 'practiceManagement', 'ehr')
 * @returns {boolean} - True if user can access the module
 */
export const canAccessModule = (user, moduleId) => {
  if (!user || !user.role) return false;

  // Admin can access everything
  if (user.role === 'admin') return true;

  // Patient portal is accessible to patients only
  if (moduleId === 'patientPortal') {
    return user.role === 'patient';
  }

  // Patients only ever get the portal and the dashboard. Their permission rows
  // (ehr.view, appointments.view, …) describe access to *their own* data
  // through the portal, not to the staff-facing consoles, so the shell must not
  // offer those consoles in the navigation.
  if (user.role === 'patient') {
    return moduleId === 'dashboard';
  }

  // Admin panel is only for admin
  if (moduleId === 'adminPanel' || moduleId === 'offeringManagement') {
    return user.role === 'admin';
  }

  // Dashboard is accessible to all
  if (moduleId === 'dashboard') return true;

  // Get required permission for module
  const requiredModule = modulePermissions[moduleId];
  if (!requiredModule) return true; // No specific permission required

  // Check if user has view permission for the required module
  return hasPermission(user, requiredModule, 'view');
};

/**
 * Check if a user can perform an action (for buttons, forms, etc.)
 * @param {Object} user - User object with role property
 * @param {string} module - Module name
 * @param {string} action - Action name
 * @returns {boolean} - True if user can perform the action
 */
export const canPerformAction = (user, module, action) => {
  return hasPermission(user, module, action);
};

/**
 * Get all accessible modules for a user
 * @param {Object} user - User object with role property
 * @param {Array} allModules - Array of all available modules
 * @returns {Array} - Filtered array of accessible modules
 */
export const getAccessibleModules = (user, allModules) => {
  if (!user || !allModules) return [];

  return allModules.filter(module => canAccessModule(user, module.id));
};

/**
 * Check if user is admin
 * @param {Object} user - User object with role property
 * @returns {boolean} - True if user is admin
 */
export const isAdmin = (user) => {
  return user?.role === 'admin';
};

/**
 * Check if user is a medical provider (doctor/nurse)
 * @param {Object} user - User object with role property
 * @returns {boolean} - True if user is a provider
 */
export const isProvider = (user) => {
  return user?.role === 'doctor' || user?.role === 'nurse';
};

/**
 * Check if user is a patient
 * @param {Object} user - User object with role property
 * @returns {boolean} - True if user is a patient
 */
export const isPatient = (user) => {
  return user?.role === 'patient';
};
