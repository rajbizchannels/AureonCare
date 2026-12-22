import React, { useState, useEffect, useCallback } from 'react';
import { Bot, Shield, Users, ChevronRight, Calendar, Clock, DollarSign, Check, FileText, Activity, ChevronDown, Zap, FileWarning } from 'lucide-react';
import StatCard from '../components/cards/StatCard';
import { HIPAA_BAAS_SIGNED } from '../config/compliance';
import ModuleCard from '../components/cards/ModuleCard';
import { formatTime, formatDate, getCurrencySymbol, toLocalDateString } from '../utils/formatters';
import { hasPermission } from '../utils/rolePermissions';
import NewAppointmentForm from '../components/forms/NewAppointmentForm';
import NewPatientForm from '../components/forms/NewPatientForm';
import NewTaskForm from '../components/forms/NewTaskForm';
import NewClaimForm from '../components/forms/NewClaimForm';
import DiagnosisForm from '../components/forms/DiagnosisForm';
import EPrescribeModal from '../components/modals/ePrescribeModal';
import { useAudit } from '../hooks/useAudit';

const DashboardView = ({
  theme,
  t,
  user,
  appointments,
  tasks,
  claims,
  patients,
  users,
  modules,
  hasAccess,
  setSelectedItem,
  showForm,
  setShowForm,
  setCurrentModule,
  setAppointmentViewType,
  setCalendarViewType,
  setAppointments,
  setPatients,
  setTasks,
  setClaims,
  api,
  completeTask,
  updateUserPreferences,
  addNotification,
  planTier,
  currency = 'USD'
}) => {
  const [clinicName, setClinicName] = useState('Medical Practice');
  const [showQuickActions, setShowQuickActions] = useState(false);
  const [showEPrescribeModal, setShowEPrescribeModal] = useState(false);
  const [prescribePatient, setPrescribePatient] = useState(null);
  const [, setPrescribeDiagnosis] = useState(null);
  // Documents patients sent through secure messages that nobody has verified.
  const [pendingDocuments, setPendingDocuments] = useState([]);

  // Load clinic name from database dynamically
  const { logViewAccess } = useAudit();

  useEffect(() => {
    logViewAccess('DashboardView', {
      module: 'Dashboard',
    });
  }, [logViewAccess]);

  // Patients only ever see their own portal, and the endpoint refuses them
  // anyway — don't ask on their behalf.
  const canReviewDocuments = user?.role && user.role !== 'patient';

  const loadPendingDocuments = useCallback(async () => {
    if (!canReviewDocuments) return;
    try {
      setPendingDocuments(await api.getPendingDocumentReviews(10));
    } catch (error) {
      // The queue is one panel on a busy page; a failure here should not
      // raise a toast over everything else the dashboard is showing.
      console.error('Error loading documents awaiting review:', error);
    }
  }, [api, canReviewDocuments]);

  useEffect(() => {
    loadPendingDocuments();
  }, [loadPendingDocuments]);


  // Load clinic name from localStorage
  useEffect(() => {
    const fetchClinicInfo = async () => {
      try {
        const clinicInfo = await api.getClinicInfo();
        if (clinicInfo && clinicInfo.name) {
          setClinicName(clinicInfo.name);
        }
      } catch (error) {
        console.error('Error loading clinic name:', error);
        // Fallback to localStorage if API fails
        try {
          const savedSettings = localStorage.getItem('clinicSettings');
          if (savedSettings) {
            const settings = JSON.parse(savedSettings);
            if (settings.name) {
              setClinicName(settings.name);
            }
          }
        } catch (localError) {
          console.error('Error loading clinic name from localStorage:', localError);
        }
      }
    };

    fetchClinicInfo();
  }, [api]);

  // Define all available quick actions with permission requirements
  const allQuickActions = [
    { id: 'appointment', label: t.newAppointment, icon: Calendar, color: 'blue', module: 'appointments', action: 'create' },
    { id: 'patient', label: t.addPatient, icon: FileText, color: 'purple', module: 'patients', action: 'create' },
    { id: 'diagnosis', label: t.newDiagnosis || 'New Diagnosis', icon: Activity, color: 'orange', module: 'ehr', action: 'create' },
    { id: 'task', label: t.newTask, icon: Check, color: 'green', module: null, action: null }, // All roles can create tasks
    { id: 'claim', label: t.newClaim, icon: DollarSign, color: 'yellow', module: 'claims', action: 'create' }
  ];

  // Filter quick actions based on user role permissions
  const permittedQuickActions = allQuickActions.filter(action => {
    // If no permission requirement, allow for all users
    if (!action.module || !action.action) return true;
    // Check if user has required permission
    return hasPermission(user, action.module, action.action);
  });

  // Get enabled actions from user preferences or default to all permitted actions
  const enabledQuickActions = user?.preferences?.quickActions || permittedQuickActions.map(a => a.id);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
            {t.welcome}, {user?.firstName || user?.first_name || 'User'}
          </h1>
          <p className={`text-sm mt-0.5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
            {user?.practice || clinicName} {planTier && `| ${planTier.charAt(0).toUpperCase() + planTier.slice(1)} Plan`}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-cyan-500/20 to-blue-500/20 border border-cyan-500/30 rounded-lg whitespace-nowrap">
            <Bot className="w-4 h-4 text-cyan-500" />
            <span className="text-xs text-cyan-500 font-medium">AI Enabled</span>
          </div>
          {/* HIPAA: "compliant" only once the hosting BAAs are signed (docs/compliance/HIPAA_ASSESSMENT.md). */}
          <a href="/hipaa.html" target="_blank" rel="noopener noreferrer" data-testid="hipaa-badge"
            title={HIPAA_BAAS_SIGNED ? 'HIPAA compliant: safeguards in place and Business Associate Agreements signed' : 'HIPAA Security Rule safeguards are built in; see what they cover'}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-green-500/20 to-emerald-500/20 border border-green-500/30 rounded-lg whitespace-nowrap hover:border-green-500/60">
            <Shield className="w-4 h-4 text-green-700 dark:text-green-400" />
            <span className="text-xs text-green-700 dark:text-green-400 font-medium">{HIPAA_BAAS_SIGNED ? 'HIPAA compliant' : 'HIPAA safeguards'}</span>
          </a>

          {/* Quick Actions Dropdown */}
          {permittedQuickActions.length > 0 && (
            <div className="relative">
              <button
                onClick={() => setShowQuickActions(!showQuickActions)}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${
                  showQuickActions
                    ? 'bg-blue-600 text-white'
                    : theme === 'dark'
                      ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                }`}
              >
                <Zap className="w-4 h-4" />
                <span className="font-medium text-sm">Quick Actions</span>
                <ChevronDown className={`w-4 h-4 transition-transform ${showQuickActions ? 'rotate-180' : ''}`} />
              </button>

              {/* Dropdown Menu */}
              {showQuickActions && (
                <>
                  {/* Backdrop to close dropdown */}
                  <div
                    className="fixed inset-0 z-10"
                    onClick={() => setShowQuickActions(false)}
                  />

                  {/* Dropdown Content */}
                  <div className={`absolute right-0 mt-2 w-64 rounded-lg shadow-lg border z-20 ${
                    theme === 'dark'
                      ? 'bg-slate-800 border-slate-700'
                      : 'bg-white border-gray-200'
                  }`}>
                    <div className="p-2">
                      {permittedQuickActions
                        .filter(action => enabledQuickActions.includes(action.id))
                        .map(action => {
                          const Icon = action.icon;
                          return (
                            <button
                              key={action.id}
                              onClick={() => {
                                setShowForm(action.id);
                                setShowQuickActions(false);
                              }}
                              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors text-left ${
                                theme === 'dark'
                                  ? 'hover:bg-slate-700 text-slate-200'
                                  : 'hover:bg-gray-100 text-gray-700'
                              }`}
                            >
                              <div className={`w-8 h-8 rounded-lg flex items-center justify-center bg-${action.color}-500/10`}>
                                <Icon className={`w-4 h-4 text-${action.color}-500`} />
                              </div>
                              <span className="font-medium text-sm">{action.label}</span>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Today's Appointments - Show if user can view appointments */}
        {hasPermission(user, 'appointments', 'view') && (
          <StatCard
            title={t.todaysAppointments}
            value={(() => {
              const todayStr = toLocalDateString(new Date());
              return appointments.filter(a => {
                if (a.date && a.date.startsWith(todayStr)) return true;
                if (a.start_time) {
                  const startDate = new Date(a.start_time.replace(' ', 'T'));
                  return toLocalDateString(startDate) === todayStr;
                }
                return false;
              }).length.toString();
            })()}
            icon={Calendar}
            trend={(() => {
              const todayStr = toLocalDateString(new Date());
              const todayCount = appointments.filter(a => {
                if (a.date && a.date.startsWith(todayStr)) return true;
                if (a.start_time) {
                  const startDate = new Date(a.start_time.replace(' ', 'T'));
                  return toLocalDateString(startDate) === todayStr;
                }
                return false;
              }).length;
              const avgPerDay = Math.ceil(appointments.length / 7);
              const change = avgPerDay > 0 ? Math.round(((todayCount - avgPerDay) / avgPerDay) * 100) : 0;
              return change >= 0 ? `+${change}% ${t.fromAverage || 'from average'}` : `${change}% ${t.fromAverage || 'from average'}`;
            })()}
            theme={theme}
            color="from-blue-500 to-cyan-500"
            onClick={() => {
              if (setAppointmentViewType && setCalendarViewType) {
                setAppointmentViewType('calendar');
                setCalendarViewType('day');
              }
              setCurrentModule('practiceManagement');
            }}
          />
        )}

        {/* Pending Tasks - Show for all authenticated users */}
        <StatCard
          title={t.pendingTasks}
          value={tasks.filter(t => t.status === 'Pending').length.toString()}
          icon={Clock}
          trend={`${tasks.filter(t => t.priority === 'High' && t.status === 'Pending').length} ${t.urgent}`}
          theme={theme}
          color="from-purple-500 to-pink-500"
          onClick={() => setSelectedItem('tasks')}
        />

        {/* Revenue This Month - Show for all authenticated users */}
        <StatCard
          title={t.revenue}
          value={(() => {
            const sym = getCurrencySymbol(currency);
            const now = new Date();
            const thisMonthRevenue = claims.filter(c => {
              const dateStr = c.service_date || c.created_at;
              if (!dateStr) return false;
              const d = new Date(dateStr);
              return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
            }).reduce((sum, c) => {
              const amount = typeof c.amount === 'string' ? parseFloat(c.amount) : (c.amount || 0);
              return sum + amount;
            }, 0);
            return thisMonthRevenue >= 1000 ? `${sym}${(thisMonthRevenue / 1000).toFixed(1)}K` : `${sym}${thisMonthRevenue.toFixed(0)}`;
          })()}
          icon={DollarSign}
          trend={(() => {
            const now = new Date();
            const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);

            const getMonthRevenue = (year, month) =>
              claims.filter(c => {
                const dateStr = c.service_date || c.created_at;
                if (!dateStr) return false;
                const d = new Date(dateStr);
                return d.getFullYear() === year && d.getMonth() === month;
              }).reduce((sum, c) => sum + (parseFloat(c.amount) || 0), 0);

            const thisMonthRevenue = getMonthRevenue(now.getFullYear(), now.getMonth());
            const lastMonthRevenue = getMonthRevenue(prevMonthDate.getFullYear(), prevMonthDate.getMonth());

            if (lastMonthRevenue === 0) {
              return thisMonthRevenue > 0 ? `+100% ${t.vsLastMonth || 'vs last month'}` : `${getCurrencySymbol(currency)}0 ${t.vsLastMonth || 'vs last month'}`;
            }
            const change = Math.round(((thisMonthRevenue - lastMonthRevenue) / lastMonthRevenue) * 100);
            return change >= 0 ? `+${change}% ${t.vsLastMonth || 'vs last month'}` : `${change}% ${t.vsLastMonth || 'vs last month'}`;
          })()}
          theme={theme}
          color="from-green-500 to-emerald-500"
          onClick={() => setSelectedItem('revenue')}
        />

        {/* Active Patients - Show if user can view patients */}
        {hasPermission(user, 'patients', 'view') && (
          <StatCard
            title={t.activePatients}
            value={patients.length.toString()}
            icon={Users}
            trend={(() => {
              const recentPatients = patients.filter(p => {
                if (!p.created_at && !p.dob) return false;
                const dateStr = p.created_at || p.dob;
                const patientDate = new Date(dateStr);
                const weekAgo = new Date();
                weekAgo.setDate(weekAgo.getDate() - 7);
                return patientDate >= weekAgo;
              }).length;
              return `+${recentPatients} ${t.thisWeek}`;
            })()}
            theme={theme}
            color="from-yellow-500 to-orange-500"
            onClick={() => setCurrentModule('ehr')}
          />
        )}

      </div>

      {/* Forms - Quick actions are now in header dropdown */}
      {showForm === 'appointment' && (
        <div className={`mb-6 rounded-xl border overflow-hidden ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          {/* `user` is passed so a doctor booking from their dashboard is defaulted into
              the provider field instead of whichever provider happens to come first. */}
          <NewAppointmentForm
            theme={theme}
            api={api}
            patients={patients}
            users={users}
            user={user}
            onClose={() => setShowForm(null)}
            onSuccess={(newAppointment, extra) => {
              // A recurring series returns every session; add them all.
              const added = (extra && Array.isArray(extra.appointments) && extra.appointments.length) ? extra.appointments : [newAppointment];
              setAppointments([...appointments.filter((a) => !added.some((n) => n.id === a.id)), ...added]);
              setShowForm(null);
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {showForm === 'patient' && (
        <div className={`mb-6 rounded-xl border overflow-hidden ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <NewPatientForm
            theme={theme}
            api={api}
            patients={patients}
            onClose={() => setShowForm(null)}
            onSuccess={(newPatient) => {
              setPatients([...patients, newPatient]);
              setShowForm(null);
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {showForm === 'task' && (
        <div className={`mb-6 rounded-xl border overflow-hidden ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <NewTaskForm
            theme={theme}
            api={api}
            users={users}
            patients={patients}
            onClose={() => setShowForm(null)}
            onSuccess={(newTask) => {
              setTasks([...tasks, newTask]);
              setShowForm(null);
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {showForm === 'claim' && (
        <div className={`mb-6 rounded-xl border overflow-hidden ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <NewClaimForm
            theme={theme}
            api={api}
            patients={patients}
            claims={claims}
            onClose={() => setShowForm(null)}
            onSuccess={(newClaim) => {
              setClaims([...claims, newClaim]);
              setShowForm(null);
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {showForm === 'diagnosis' && (
        <div className={`mb-6 rounded-xl border overflow-hidden ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <DiagnosisForm
            theme={theme}
            api={api}
            patient={null}
            patients={patients}
            providers={users}
            user={user}
            allowPatientSelection={true}
            onClose={() => setShowForm(null)}
            onSuccess={() => {
              setShowForm(null);
              addNotification('success', t.diagnosisCreated || 'Diagnosis created successfully');
            }}
            onPrescribe={(patient, diagnosis) => {
              setPrescribePatient(patient);
              setPrescribeDiagnosis(diagnosis);
              setShowEPrescribeModal(true);
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      <div>
        <h2 className={`text-lg font-semibold mb-3 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.availableModules}</h2>
        <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3">
          {modules.map(module => (
            <ModuleCard
              key={module.id}
              module={module}
              onClick={(id) => {
                setCurrentModule(id);
              }}
              hasAccess={hasAccess}
              theme={theme}
            />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div
          onClick={() => {
            if (setAppointmentViewType && setCalendarViewType) {
              setAppointmentViewType('calendar');
              setCalendarViewType('day');
            }
            setCurrentModule('practiceManagement');
          }}
          className={`bg-gradient-to-br rounded-xl p-6 border cursor-pointer transition-all ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50 hover:border-blue-500/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50 hover:border-blue-600/50'}`}
        >
          <div className="flex items-center justify-between mb-4">
            <h3 className={`text-lg font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.upcomingAppointments}</h3>
            <ChevronRight className={`w-5 h-5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
          </div>
          <div className="space-y-3">
            {appointments
              .filter(apt => {
                // Only show scheduled appointments
                const status = (apt.status || '').toLowerCase().trim();
                if (status !== 'scheduled') return false;

                // Only show appointments from today onwards
                if (apt.start_time) {
                  const startTimeStr = apt.start_time.replace(' ', 'T');
                  const startDate = new Date(startTimeStr);
                  const today = new Date();
                  today.setHours(0, 0, 0, 0); // Reset time to start of day

                  // Return true only if appointment is today or later
                  return startDate >= today;
                }

                return false;
              })
              // Soonest first. The list arrives in whatever order the caller holds it (newest
              // first from the server, or re-sorted elsewhere), so the next three were not
              // necessarily the three shown.
              .sort((a, b) => new Date(String(a.start_time).replace(' ', 'T')) - new Date(String(b.start_time).replace(' ', 'T')))
              .slice(0, 3)
              .map(apt => {
              const patient = patients.find(p => p.id === apt.patient_id);
              const patientName = apt.patient || (patient?.first_name && patient?.last_name ? `${patient.first_name} ${patient.last_name}` : patient?.first_name || patient?.last_name || 'Unknown Patient');

              // Parse appointment date/time from start_time
              let appointmentDateTime = '';
              if (apt.start_time) {
                const startTimeStr = apt.start_time.replace(' ', 'T');
                const startDate = new Date(startTimeStr);
                if (!isNaN(startDate.getTime())) {
                  appointmentDateTime = `${formatDate(startDate)} ${formatTime(startDate)}`;
                }
              }
              const appointmentType = apt.appointment_type || apt.type || 'N/A';

              return (
                <div key={apt.id} className={`flex items-center justify-between p-3 rounded-lg transition-colors ${theme === 'dark' ? 'bg-slate-800/30 hover:bg-slate-800/50' : 'bg-gray-100/30 hover:bg-gray-200/50'}`}>
                  <div>
                    <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{patientName}</p>
                    <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{appointmentDateTime} - {appointmentType}</p>
                  </div>
                  <span className={`px-2 py-1 rounded text-xs ${
                    apt.status === 'Confirmed' ? 'bg-green-500/20 text-green-700 dark:text-green-400' : 'bg-blue-500/20 text-blue-700 dark:text-blue-400'
                  }`}>
                    {apt.status}{apt.responded_via === 'whatsapp' ? ' · via WhatsApp' : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div
          onClick={() => setSelectedItem('tasks')}
          className={`bg-gradient-to-br rounded-xl p-6 border cursor-pointer transition-all ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50 hover:border-purple-500/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50 hover:border-purple-600/50'}`}
        >
          <div className="flex items-center justify-between mb-4">
            <h3 className={`text-lg font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.highPriorityTasks}</h3>
            <ChevronRight className={`w-5 h-5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
          </div>
          <div className="space-y-3">
            {tasks.filter(t => t.priority === 'High' && t.status === 'Pending').slice(0, 3).map(task => (
              <div key={task.id} className={`flex items-center justify-between p-3 rounded-lg transition-colors ${theme === 'dark' ? 'bg-slate-800/30 hover:bg-slate-800/50' : 'bg-gray-100/30 hover:bg-gray-200/50'}`}>
                <div className="flex-1">
                  <p className={`font-medium text-sm ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{task.title}</p>
                  <p className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Due: {formatDate(task.due_date || task.dueDate)}</p>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    completeTask(task.id);
                  }}
                  className="p-2 hover:bg-green-500/20 rounded-lg transition-colors"
                >
                  <Check className="w-4 h-4 text-green-400" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Approvals pending: patient uploads waiting to be accepted into the chart.
            Shown only while something is waiting. */}
        {canReviewDocuments && pendingDocuments.length > 0 && (
          <div
            onClick={() => setCurrentModule('uploadReview')}
            className={`bg-gradient-to-br rounded-xl p-6 border cursor-pointer transition-all ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-amber-500/40 hover:border-amber-400/70' : 'from-amber-50/70 to-white border-amber-300/70 hover:border-amber-500'}`}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className={`text-lg font-semibold flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                <FileWarning className="w-5 h-5 text-amber-600" />
                {t.approvalsPending || 'Approvals pending'}
                <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-500/15 text-amber-700">{pendingDocuments.length}</span>
              </h3>
              <ChevronRight className={`w-5 h-5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
            </div>
            <div className="space-y-3">
              {pendingDocuments.slice(0, 3).map((record) => (
                <div key={record.id} className={`p-3 rounded-lg ${theme === 'dark' ? 'bg-slate-800/30' : 'bg-white/60'}`}>
                  <p className={`font-medium text-sm truncate ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{record.title || 'Untitled document'}</p>
                  <p className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {record.patient_name || 'Unknown patient'} · patient upload · {formatDate(record.created_at)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ePrescribe Modal */}
      {showEPrescribeModal && prescribePatient && (
        <EPrescribeModal
          theme={theme}
          patient={prescribePatient}
          provider={user}
          api={api}
          onClose={() => {
            setShowEPrescribeModal(false);
            setPrescribePatient(null);
            setPrescribeDiagnosis(null);
          }}
          onSuccess={() => {
            setShowEPrescribeModal(false);
            setPrescribePatient(null);
            setPrescribeDiagnosis(null);
            addNotification('success', 'Prescription sent successfully');
          }}
          addNotification={addNotification}
        />
      )}
    </div>
  );
};

export default DashboardView;
