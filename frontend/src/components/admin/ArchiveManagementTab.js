import React, { useState, useEffect, useCallback } from 'react';

import { apiFetch } from '../../api/apiService';
import {
  Archive,
  Upload,
  Trash2,
  RefreshCw,
  Plus,
  X,
  Database,
  CheckCircle,
  Info,
  FileArchive,
  HardDrive,
  ChevronDown,
  ChevronUp,
  Eye,
  Table,
  Clock,
  Play,
  Power,
  Settings,
} from 'lucide-react';
import Toggle from '../Toggle';
import ConfirmationModal from '../modals/ConfirmationModal';
import ThemedSelect from '../../components/forms/ThemedSelect';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';

const useT = () => getTranslations(useOptionalApp()?.language || 'en');

/**
 * ArchiveManagementTab - Comprehensive archive management for AdminPanel
 *
 * Features:
 * - Create archives with module selection
 * - View existing archives
 * - Restore archives with deduplication
 * - Delete archives
 * - Archive statistics
 */


const ArchiveManagementTab = ({ theme, api, addNotification }) => {
  const t = useT();
  const [archives, setArchives] = useState([]);
  const [modules, setModules] = useState([]);
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState(null);
  // The server answers 503 ARCHIVE_NOT_CONFIGURED when no archive database is set up (archiveDb.js).
  const [notConfigured, setNotConfigured] = useState(false);

  // Create archive state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [archiveName, setArchiveName] = useState('');
  const [archiveDescription, setArchiveDescription] = useState('');
  const [selectedModules, setSelectedModules] = useState([]);
  const [creating, setCreating] = useState(false);

  // Archive details state
  const [selectedArchive, setSelectedArchive] = useState(null);
  const [expandedArchive, setExpandedArchive] = useState(null);

  // Restore state
  const [restoring, setRestoring] = useState(false);

  // Browse state
  const [showBrowseModal, setShowBrowseModal] = useState(false);
  const [browseData, setBrowseData] = useState(null);
  const [browsing, setBrowsing] = useState(false);
  const [selectedTable, setSelectedTable] = useState(null);

  // Archive Rules state
  const [archiveRules, setArchiveRules] = useState([]);
  const [showRulesSection, setShowRulesSection] = useState(true);
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [ruleForm, setRuleForm] = useState({
    ruleName: '',
    description: '',
    enabled: true,
    selectedModules: [],
    scheduleType: 'daily',
    scheduleTime: '02:00',
    scheduleDayOfWeek: 0,
    scheduleDayOfMonth: 1,
    retentionDays: null
  });

  // Confirmation modal state
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    type: 'confirm',
    onConfirm: null
  });

  // Load archives
  const loadArchives = useCallback(async () => {
    setLoading(true);
    try {
      // Don't filter by status - get ALL archives
      const response = await apiFetch(`/archive/list?status=`);

      if (response.status === 503) {
        const body = await response.json().catch(() => ({}));
        if (body.code === 'ARCHIVE_NOT_CONFIGURED') { setNotConfigured(true); setArchives([]); return; }
      }
      if (!response.ok) {
        throw new Error('Failed to load archives');
      }

      const data = await response.json();
      setArchives(data.archives || []);
    } catch (error) {
      console.error('Error loading archives:', error);
      addNotification('error', t.archiveFailedLoadArchives || 'Failed to load archives');
    } finally {
      setLoading(false);
    }
  }, [addNotification, t]);

  // Load available modules
  const loadModules = useCallback(async () => {
    try {
      const response = await apiFetch(`/archive/modules`);

      if (!response.ok) {
        throw new Error('Failed to load modules');
      }

      const data = await response.json();
      setModules(data.modules || []);
    } catch (error) {
      console.error('Error loading modules:', error);
      addNotification('error', t.archiveFailedLoadModules || 'Failed to load archive modules');
    }
  }, [addNotification, t]);

  // Load statistics
  const loadStats = useCallback(async () => {
    try {
      const response = await apiFetch(`/archive/stats/summary`);

      if (!response.ok) {
        throw new Error('Failed to load stats');
      }

      const data = await response.json();
      setStats(data.stats);
    } catch (error) {
      console.error('Error loading stats:', error);
    }
  }, []);

  // Load archive rules
  const loadArchiveRules = useCallback(async () => {
    try {
      const response = await apiFetch(`/archive-rules`);

      if (!response.ok) {
        throw new Error('Failed to load archive rules');
      }

      const data = await response.json();
      setArchiveRules(data.rules || []);
    } catch (error) {
      console.error('Error loading archive rules:', error);
      addNotification('error', t.archiveFailedLoadRules || 'Failed to load archive rules');
    }
  }, [addNotification, t]);

  // Initial load
  useEffect(() => {
    loadArchives();
    loadModules();
    loadStats();
    loadArchiveRules();
  }, [loadArchives, loadModules, loadStats, loadArchiveRules]);

  // Handle module toggle
  const toggleModule = (moduleKey) => {
    setSelectedModules(prev => {
      if (prev.includes(moduleKey)) {
        return prev.filter(m => m !== moduleKey);
      } else {
        return [...prev, moduleKey];
      }
    });
  };

  // Handle select all modules
  const handleSelectAll = () => {
    if (selectedModules.length === modules.length) {
      setSelectedModules([]);
    } else {
      setSelectedModules(modules.map(m => m.key));
    }
  };

  // Handle create archive
  const handleCreateArchive = async () => {
    if (!archiveName.trim()) {
      addNotification('error', t.archiveEnterName || 'Please enter an archive name');
      return;
    }

    if (selectedModules.length === 0) {
      addNotification('error', t.archiveSelectAtLeastOne || 'Please select at least one module');
      return;
    }

    setCreating(true);
    try {
      const response = await apiFetch(`/archive/create`, {
        method: 'POST',
        body: JSON.stringify({
          archiveName,
          description: archiveDescription,
          selectedModules,
        }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || t.archiveFailedCreate || 'Failed to create archive');
      }

      await response.json();
      addNotification('success', (t.archiveCreatedReloading || 'Archive "{name}" created successfully. Reloading...').replace('{name}', archiveName));

      // Reset form and close
      setShowCreateModal(false);
      setArchiveName('');
      setArchiveDescription('');
      setSelectedModules([]);

      // Reload archives immediately
      loadArchives();
      loadStats();

      // Reload again after delays to ensure the archive appears
      setTimeout(() => {
        loadArchives();
        loadStats();
      }, 3000);

      setTimeout(() => {
        loadArchives();
        loadStats();
      }, 8000);

      setTimeout(() => {
        loadArchives();
        loadStats();
      }, 15000);
    } catch (error) {
      console.error('Error creating archive:', error);
      addNotification('error', error.message || t.archiveFailedCreate || 'Failed to create archive');
    } finally {
      setCreating(false);
    }
  };

  // Handle restore archive
  const handleRestoreArchive = (archiveId, archiveName) => {
    setConfirmModal({
      isOpen: true,
      title: t.archiveRestoreTitle || 'Restore Archive',
      message: (t.archiveRestoreConfirm || 'Are you sure you want to restore archive "{name}"?').replace('{name}', archiveName) + '\n\n' + (t.archiveRestoreMergeNote || 'This will merge the archived data with existing data. Duplicates will be skipped automatically.'),
      type: 'confirm',
      onConfirm: async () => {
        setRestoring(true);
        try {
          const response = await apiFetch(`/archive/${archiveId}/restore`, {
            method: 'POST'
          });

          if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || t.archiveFailedRestore || 'Failed to restore archive');
          }

          const data = await response.json();

          const message = (t.archiveRestoredOk || 'Archive restored successfully!') + '\n\n' +
            (t.archiveAddedRecords || 'Added: {count} records').replace('{count}', data.totalAdded) + '\n' +
            (t.archiveSkippedRecords || 'Skipped (duplicates): {count} records').replace('{count}', data.totalSkipped) + '\n' +
            (t.archiveTablesCount || 'Tables: {count}').replace('{count}', data.totalTables);

          addNotification('success', message);
          loadArchives();
          loadStats();
        } catch (error) {
          console.error('Error restoring archive:', error);
          addNotification('error', error.message || t.archiveFailedRestore || 'Failed to restore archive');
        } finally {
          setRestoring(false);
        }
      }
    });
  };

  // Handle delete archive
  const handleDeleteArchive = (archiveId, archiveName) => {
    setConfirmModal({
      isOpen: true,
      title: t.archiveDeleteTitle || 'Delete Archive',
      message: (t.archiveDeleteConfirm || 'Are you sure you want to delete archive "{name}"?').replace('{name}', archiveName) + '\n\n' + (t.archiveCannotUndo || 'This action cannot be undone.'),
      type: 'warning',
      onConfirm: async () => {
        try {
          const response = await apiFetch(`/archive/${archiveId}`, {
            method: 'DELETE'
          });

          if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || t.archiveFailedDelete || 'Failed to delete archive');
          }

          addNotification('success', (t.archiveDeletedOk || 'Archive "{name}" deleted successfully').replace('{name}', archiveName));
          loadArchives();
          loadStats();
        } catch (error) {
          console.error('Error deleting archive:', error);
          addNotification('error', error.message || t.archiveFailedDelete || 'Failed to delete archive');
        }
      }
    });
  };

  // Handle browse archive
  const handleBrowseArchive = async (archiveId, archiveName) => {
    setBrowsing(true);
    setShowBrowseModal(true);
    setSelectedArchive({ id: archiveId, name: archiveName });
    setSelectedTable(null);

    try {
      const response = await apiFetch(`/archive/${archiveId}/browse`);

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || t.archiveFailedBrowse || 'Failed to browse archive');
      }

      const data = await response.json();
      setBrowseData(data);
    } catch (error) {
      console.error('Error browsing archive:', error);
      addNotification('error', error.message || t.archiveFailedBrowse || 'Failed to browse archive');
      setShowBrowseModal(false);
    } finally {
      setBrowsing(false);
    }
  };

  // Handle browse specific table
  const handleBrowseTable = async (archiveId, tableName) => {
    setBrowsing(true);
    setSelectedTable(tableName);

    try {
      const response = await apiFetch(`/archive/${archiveId}/browse?table=${tableName}&limit=100`);

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || t.archiveFailedBrowseTable || 'Failed to browse table');
      }

      const data = await response.json();
      setBrowseData(prev => ({
        ...prev,
        selectedTableData: data
      }));
    } catch (error) {
      console.error('Error browsing table:', error);
      addNotification('error', error.message || t.archiveFailedBrowseTable || 'Failed to browse table');
    } finally {
      setBrowsing(false);
    }
  };

  // Format bytes to human readable
  const formatBytes = (bytes) => {
    if (!bytes) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
  };

  // Format date
  const formatDate = (dateString) => {
    return new Date(dateString).toLocaleString();
  };

  const ARCHIVE_STATUS_LABELS = {
    active: t.archiveStatusActive || 'active',
    restored: t.archiveStatusRestored || 'restored',
  };
  const RUN_STATUS_LABELS = {
    success: t.archiveRunSuccess || 'success',
    failed: t.archiveRunFailed || 'failed',
  };

  // Handle create/edit rule form
  const openRuleModal = (rule = null) => {
    // If form is open and clicking without a rule, close it
    if (showRuleModal && !rule) {
      setShowRuleModal(false);
      setEditingRule(null);
      return;
    }

    if (rule) {
      setEditingRule(rule);
      setRuleForm({
        ruleName: rule.rule_name,
        description: rule.description || '',
        enabled: rule.enabled,
        selectedModules: rule.selected_modules || [],
        scheduleType: rule.schedule_type,
        scheduleTime: rule.schedule_time?.substring(0, 5) || '02:00',
        scheduleDayOfWeek: rule.schedule_day_of_week !== null ? rule.schedule_day_of_week : 0,
        scheduleDayOfMonth: rule.schedule_day_of_month || 1,
        retentionDays: rule.retention_days || null
      });
    } else {
      setEditingRule(null);
      setRuleForm({
        ruleName: '',
        description: '',
        enabled: true,
        selectedModules: [],
        scheduleType: 'daily',
        scheduleTime: '02:00',
        scheduleDayOfWeek: 0,
        scheduleDayOfMonth: 1,
        retentionDays: null
      });
    }
    setShowRuleModal(true);
  };

  // Handle save rule
  const handleSaveRule = async () => {
    if (!ruleForm.ruleName.trim()) {
      addNotification('error', t.archiveEnterRuleName || 'Please enter a rule name');
      return;
    }

    if (ruleForm.selectedModules.length === 0) {
      addNotification('error', t.archiveSelectAtLeastOne || 'Please select at least one module');
      return;
    }

    try {
      const path = editingRule ? `/archive-rules/${editingRule.id}` : '/archive-rules';

      const response = await apiFetch(path, {
        method: editingRule ? 'PUT' : 'POST',
        body: JSON.stringify(ruleForm),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || t.archiveFailedSaveRule || 'Failed to save rule');
      }

      addNotification('success', editingRule ? t.archiveRuleUpdatedOk || 'Archive rule updated successfully' : t.archiveRuleCreatedOk || 'Archive rule created successfully');

      // Close the form and reset
      setShowRuleModal(false);
      setEditingRule(null);

      loadArchiveRules();
    } catch (error) {
      console.error('Error saving rule:', error);
      addNotification('error', error.message || t.archiveFailedSaveRule || 'Failed to save rule');
    }
  };

  // Handle delete rule
  const handleDeleteRule = (ruleId, ruleName) => {
    setConfirmModal({
      isOpen: true,
      title: t.archiveDeleteRuleTitle || 'Delete Archive Rule',
      message: (t.archiveDeleteRuleConfirm || 'Are you sure you want to delete rule "{name}"?').replace('{name}', ruleName) + '\n\n' + (t.archiveDeleteRuleNote || 'This will stop automatic archiving for this rule.'),
      type: 'warning',
      onConfirm: async () => {
        try {
          const response = await apiFetch(`/archive-rules/${ruleId}`, {
            method: 'DELETE'
          });

          if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || t.archiveFailedDeleteRule || 'Failed to delete rule');
          }

          addNotification('success', t.archiveRuleDeletedOk || 'Archive rule deleted successfully');
          loadArchiveRules();
        } catch (error) {
          console.error('Error deleting rule:', error);
          addNotification('error', error.message || t.archiveFailedDeleteRule || 'Failed to delete rule');
        }
      }
    });
  };

  // Handle toggle rule enabled/disabled
  const handleToggleRule = async (ruleId) => {
    try {
      const response = await apiFetch(`/archive-rules/${ruleId}/toggle`, {
        method: 'POST'
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || t.archiveFailedToggleRule || 'Failed to toggle rule');
      }

      addNotification('success', t.archiveRuleStatusUpdated || 'Rule status updated');
      loadArchiveRules();
    } catch (error) {
      console.error('Error toggling rule:', error);
      addNotification('error', error.message || t.archiveFailedToggleRule || 'Failed to toggle rule');
    }
  };

  // Handle trigger rule manually
  const handleTriggerRule = (ruleId, ruleName) => {
    setConfirmModal({
      isOpen: true,
      title: t.archiveTriggerTitle || 'Trigger Archive Rule',
      message: (t.archiveTriggerConfirm || 'Trigger archive rule "{name}" now?').replace('{name}', ruleName) + '\n\n' + (t.archiveTriggerNote || 'This will create a new archive based on the rule settings.'),
      type: 'info',
      onConfirm: async () => {
        try {
          const response = await apiFetch(`/archive-rules/${ruleId}/trigger`, {
            method: 'POST'
          });

          if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || t.archiveFailedTrigger || 'Failed to trigger rule');
          }

          addNotification('success', t.archiveTriggeredOk || 'Archive rule triggered successfully. The archive will appear in a few moments...');
          loadArchiveRules();

          // Reload archives immediately
          loadArchives();

          // Reload again after delays to catch the newly created archive
          setTimeout(() => {
            loadArchives();
            loadStats();
          }, 3000);

          setTimeout(() => {
            loadArchives();
            loadStats();
          }, 8000);

          // Final reload for large archives
          setTimeout(() => {
            loadArchives();
            loadStats();
          }, 15000);
        } catch (error) {
          console.error('Error triggering rule:', error);
          addNotification('error', error.message || t.archiveFailedTrigger || 'Failed to trigger rule');
        }
      }
    });
  };

  // Toggle rule module selection
  const toggleRuleModule = (moduleKey) => {
    setRuleForm(prev => ({
      ...prev,
      selectedModules: prev.selectedModules.includes(moduleKey)
        ? prev.selectedModules.filter(m => m !== moduleKey)
        : [...prev.selectedModules, moduleKey]
    }));
  };

  // Get schedule display text
  const getScheduleText = (rule) => {
    const time = rule.schedule_time?.substring(0, 5) || '02:00';

    switch (rule.schedule_type) {
      case 'daily':
        return (t.archiveDailyAt || 'Daily at {time}').replace('{time}', time);
      case 'weekly':
        const days = [
          t.sunday || 'Sunday',
          t.monday || 'Monday',
          t.tuesday || 'Tuesday',
          t.wednesday || 'Wednesday',
          t.thursday || 'Thursday',
          t.friday || 'Friday',
          t.saturday || 'Saturday',
        ];
        const day = days[rule.schedule_day_of_week] || (t.sunday || 'Sunday');
        return (t.archiveWeeklyOn || 'Weekly on {day} at {time}').replace('{day}', day).replace('{time}', time);
      case 'monthly':
        return (t.archiveMonthlyOn || 'Monthly on day {day} at {time}').replace('{day}', rule.schedule_day_of_month || 1).replace('{time}', time);
      case 'custom':
        return (t.archiveCustomCron || 'Custom: {cron}').replace('{cron}', rule.schedule_cron || (t.notConfigured || 'Not configured'));
      default:
        return t.notConfigured || 'Not configured';
    }
  };

  return (
    <div className={`space-y-6 ${theme === 'dark' ? 'text-gray-100' : 'text-gray-900'}`}>
      {notConfigured && (
        <div role="status" data-testid="archive-not-configured" className={`p-4 rounded-lg border text-sm ${theme === 'dark' ? 'bg-amber-900/30 border-amber-700 text-amber-100' : 'bg-amber-50 border-amber-300 text-amber-900'}`}>
          Archive storage is not set up on this server, so records cannot be archived yet. Your data stays in the main database.
          An administrator can enable it by setting <code>AC_ARCH_URI</code> to an archive database connection (use the Supabase pooler host).
        </div>
      )}
      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <Archive className="w-6 h-6" />
            {t.archiveManagement || 'Archive Management'}
          </h2>
          <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
            {t.archiveSubtitle || 'Create, manage, and restore data archives with module selection and deduplication'}
          </p>
          <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-gray-500' : 'text-gray-500'}`}>
            Archives are copies: nothing is removed from your live records. They are kept separately for your practice and encrypted, and only your practice's administrators can see or restore them. Due rules run at least once a day.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => {
              loadArchives();
              loadStats();
            }}
            disabled={loading}
            className={`px-4 py-2 rounded-lg flex items-center gap-2 ${
              theme === 'dark'
                ? 'bg-gray-700 hover:bg-gray-600'
                : 'bg-gray-200 hover:bg-gray-300'
            } transition-colors`}
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            {t.refresh || 'Refresh'}
          </button>
          <button
            onClick={() => setShowCreateModal(!showCreateModal)}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg flex items-center gap-2 transition-colors"
          >
            <Plus className="w-4 h-4" />
            {showCreateModal ? (t.cancel || 'Cancel') : (t.archiveCreateArchive || 'Create Archive')}
          </button>
        </div>
      </div>

      {/* Inline Create Archive Form */}
      {showCreateModal && (
        <div className={`rounded-lg ${theme === 'dark' ? 'bg-gray-800' : 'bg-white'} shadow`}>
          <div className="p-6 space-y-6">
            {/* Form Header */}
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <Database className="w-5 h-5 text-blue-600" />
                {t.archiveCreateNew || 'Create New Archive'}
              </h3>
            </div>

            {/* Archive Name */}
            <div>
              <label className="block text-sm font-medium mb-2">
                {t.archiveNameLabel || 'Archive Name *'}
              </label>
              <input
                type="text"
                value={archiveName}
                onChange={(e) => setArchiveName(e.target.value)}
                placeholder={t.archiveNamePlaceholder || 'e.g., Q4-2024-Archive'}
                className={`w-full px-4 py-2 rounded-lg ${
                  theme === 'dark'
                    ? 'bg-gray-700 border-gray-600'
                    : 'bg-white border-gray-300'
                } border focus:ring-2 focus:ring-blue-500`}
              />
            </div>

            {/* Description */}
            <div>
              <label className="block text-sm font-medium mb-2">
                {t.archiveDescOptional || 'Description (Optional)'}
              </label>
              <textarea
                value={archiveDescription}
                onChange={(e) => setArchiveDescription(e.target.value)}
                placeholder={t.archiveDescPlaceholder || 'Brief description of what this archive contains...'}
                rows={2}
                className={`w-full px-4 py-2 rounded-lg ${
                  theme === 'dark'
                    ? 'bg-gray-700 border-gray-600'
                    : 'bg-white border-gray-300'
                } border focus:ring-2 focus:ring-blue-500`}
              />
            </div>

            {/* Module Selection */}
            <div>
              <div className="flex justify-between items-center mb-3">
                <label className="block text-sm font-medium">
                  {t.archiveSelectModulesLabel || 'Select Modules to Archive *'}
                </label>
                <button
                  onClick={handleSelectAll}
                  className={`text-sm ${theme === 'dark' ? 'text-blue-400 hover:text-blue-300' : 'text-blue-600 hover:text-blue-700'}`}
                >
                  {selectedModules.length === modules.length ? (t.archiveDeselectAll || 'Deselect All') : (t.archiveSelectAll || 'Select All')}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-3 max-h-96 overflow-auto p-2">
                {modules.map((module) => (
                  <div
                    key={module.key}
                    onClick={() => toggleModule(module.key)}
                    className={`p-3 rounded-lg border-2 cursor-pointer transition-all ${
                      selectedModules.includes(module.key)
                        ? 'border-blue-600 bg-blue-600/10'
                        : theme === 'dark'
                        ? 'border-gray-700 bg-gray-750 hover:border-gray-600'
                        : 'border-gray-200 bg-gray-50 hover:border-gray-300'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <div className="flex-shrink-0 mt-0.5">
                        {selectedModules.includes(module.key) ? (
                          <CheckCircle className="w-4 h-4 text-blue-600" />
                        ) : (
                          <div className="w-4 h-4 rounded-full border-2 border-gray-400" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="font-semibold text-xs mb-0.5 truncate">{module.name}</h4>
                        <p className={`text-xs ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'} truncate`}>
                          {module.description}
                        </p>
                        <p className="text-xs mt-0.5 opacity-70">
                          {(module.tableCount !== 1 ? t.archiveTablesOther || '{count} tables' : t.archiveTableOne || '{count} table').replace('{count}', module.tableCount)}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Selected Summary */}
              {selectedModules.length > 0 && (
                <div className={`mt-3 p-3 rounded-lg ${theme === 'dark' ? 'bg-gray-750' : 'bg-gray-100'}`}>
                  <p className="text-sm font-medium mb-2">
                    {(selectedModules.length !== 1 ? t.archiveSelectedOther || 'Selected: {count} modules' : t.archiveSelectedOne || 'Selected: {count} module').replace('{count}', selectedModules.length)}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {selectedModules.map((key) => {
                      const module = modules.find(m => m.key === key);
                      return (
                        <span
                          key={key}
                          className="px-2 py-1 bg-blue-600 text-white rounded text-xs"
                        >
                          {module?.name || key}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Form Actions */}
            <div className="flex justify-end gap-3 pt-4 border-t border-gray-700">
              <button
                onClick={() => setShowCreateModal(false)}
                disabled={creating}
                className={`px-6 py-2 rounded-lg ${
                  theme === 'dark'
                    ? 'bg-gray-700 hover:bg-gray-600'
                    : 'bg-gray-200 hover:bg-gray-300'
                } transition-colors`}
              >
                {t.cancel || 'Cancel'}
              </button>
              <button
                onClick={handleCreateArchive}
                disabled={creating || !archiveName.trim() || selectedModules.length === 0}
                className="px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {creating && <RefreshCw className="w-4 h-4 animate-spin" />}
                {creating ? (t.archiveCreating || 'Creating Archive...') : (t.archiveCreateArchive || 'Create Archive')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Statistics */}
      {stats && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-gray-800' : 'bg-white'} shadow`}>
            <div className="flex items-center gap-3">
              <Database className="w-8 h-8 text-blue-600" />
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>{t.archiveTotalArchives || 'Total Archives'}</p>
                <p className="text-2xl font-bold">{stats.total_archives || 0}</p>
              </div>
            </div>
          </div>

          <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-gray-800' : 'bg-white'} shadow`}>
            <div className="flex items-center gap-3">
              <FileArchive className="w-8 h-8 text-green-600" />
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>{t.archiveTotalRecords || 'Total Records'}</p>
                <p className="text-2xl font-bold">{Number(stats.total_records || 0).toLocaleString()}</p>
              </div>
            </div>
          </div>

          <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-gray-800' : 'bg-white'} shadow`}>
            <div className="flex items-center gap-3">
              <HardDrive className="w-8 h-8 text-purple-600" />
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>{t.archiveTotalSize || 'Total Size'}</p>
                <p className="text-2xl font-bold">{formatBytes(stats.total_size_bytes)}</p>
              </div>
            </div>
          </div>

          <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-gray-800' : 'bg-white'} shadow`}>
            <div className="flex items-center gap-3">
              <CheckCircle className="w-8 h-8 text-orange-600" />
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>{t.archiveActiveRestored || 'Active / Restored'}</p>
                <p className="text-2xl font-bold">{stats.active_archives || 0} / {stats.restored_archives || 0}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Info Banner */}
      <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-blue-900/30 border-blue-700' : 'bg-blue-50 border-blue-200'} border`}>
        <div className="flex gap-3">
          <Info className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-semibold mb-1">{t.archiveHowItWorks || 'How Archive Restoration Works:'}</p>
            <ul className="list-disc list-inside space-y-1 text-sm opacity-90">
              <li>
                {(t.archiveInfoMerge || 'Archives are {merged} with existing data (not replaced)').split('{merged}')[0]}
                <strong>{t.archiveMergedWord || 'merged'}</strong>
                {(t.archiveInfoMerge || 'Archives are {merged} with existing data (not replaced)').split('{merged}')[1]}
              </li>
              <li>
                {(t.archiveInfoDup || 'Duplicate records are automatically detected and {skipped}').split('{skipped}')[0]}
                <strong>{t.archiveSkippedWord || 'skipped'}</strong>
                {(t.archiveInfoDup || 'Duplicate records are automatically detected and {skipped}').split('{skipped}')[1]}
              </li>
              <li>{t.archiveInfoNew || 'Only new records are added to your database'}</li>
              <li>{t.archiveInfoSafe || 'You can safely restore archives without losing current data'}</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Archive Rules Section */}
      <div className={`rounded-lg ${theme === 'dark' ? 'bg-gray-800' : 'bg-white'} shadow`}>
        <div className="p-4 border-b border-gray-700 flex justify-between items-center">
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <Clock className="w-5 h-5" />
            {t.archiveAutoRules || 'Automatic Archive Rules'}
          </h3>
          <div className="flex gap-2">
            <button
              onClick={() => setShowRulesSection(!showRulesSection)}
              className={`p-2 rounded-lg transition-colors ${
                theme === 'dark' ? 'hover:bg-gray-700' : 'hover:bg-gray-100'
              }`}
              title={showRulesSection ? (t.archiveCollapse || 'Collapse') : (t.archiveExpand || 'Expand')}
            >
              {showRulesSection ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
            </button>
            <button
              onClick={() => openRuleModal()}
              className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg flex items-center gap-2 transition-colors"
            >
              <Plus className="w-4 h-4" />
              {showRuleModal ? (t.cancel || 'Cancel') : (t.archiveCreateRule || 'Create Rule')}
            </button>
          </div>
        </div>

        {/* Inline Create/Edit Rule Form */}
        {showRuleModal && (
          <div className={`p-6 border-b ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
            <div className="space-y-6">
              {/* Form Header */}
              <div className="flex items-center justify-between">
                <h4 className="text-lg font-semibold flex items-center gap-2">
                  <Settings className="w-5 h-5 text-purple-600" />
                  {editingRule ? (t.archiveEditRule || 'Edit Archive Rule') : (t.archiveCreateNewRule || 'Create New Archive Rule')}
                </h4>
              </div>

              {/* Rule Name */}
              <div>
                <label className="block text-sm font-medium mb-2">
                  {t.archiveRuleNameLabel || 'Rule Name *'}
                </label>
                <input
                  type="text"
                  value={ruleForm.ruleName}
                  onChange={(e) => setRuleForm({ ...ruleForm, ruleName: e.target.value })}
                  placeholder={t.archiveRuleNamePlaceholder || 'e.g., Monthly Patient Data Archive'}
                  className={`w-full px-4 py-2 rounded-lg ${
                    theme === 'dark'
                      ? 'bg-gray-700 border-gray-600'
                      : 'bg-white border-gray-300'
                  } border focus:ring-2 focus:ring-purple-500`}
                />
              </div>

              {/* Description */}
              <div>
                <label className="block text-sm font-medium mb-2">
                  {t.archiveDescOptional || 'Description (Optional)'}
                </label>
                <textarea
                  value={ruleForm.description}
                  onChange={(e) => setRuleForm({ ...ruleForm, description: e.target.value })}
                  placeholder={t.archiveRuleDescPlaceholder || 'Describe what this rule does...'}
                  rows={2}
                  className={`w-full px-4 py-2 rounded-lg ${
                    theme === 'dark'
                      ? 'bg-gray-700 border-gray-600'
                      : 'bg-white border-gray-300'
                  } border focus:ring-2 focus:ring-purple-500`}
                />
              </div>

              {/* Module Selection */}
              <div>
                <div className="flex justify-between items-center mb-3">
                  <label className="block text-sm font-medium">
                    {t.archiveSelectModulesLabel || 'Select Modules to Archive *'}
                  </label>
                  <button
                    onClick={() => {
                      if (ruleForm.selectedModules.length === modules.length) {
                        setRuleForm({ ...ruleForm, selectedModules: [] });
                      } else {
                        setRuleForm({ ...ruleForm, selectedModules: modules.map(m => m.key) });
                      }
                    }}
                    className="text-sm text-purple-600 hover:text-purple-700"
                  >
                    {ruleForm.selectedModules.length === modules.length ? (t.archiveDeselectAll || 'Deselect All') : (t.archiveSelectAll || 'Select All')}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-3 max-h-64 overflow-auto p-2">
                  {modules.map((module) => (
                    <div
                      key={module.key}
                      onClick={() => toggleRuleModule(module.key)}
                      className={`p-3 rounded-lg border-2 cursor-pointer transition-all ${
                        ruleForm.selectedModules.includes(module.key)
                          ? 'border-purple-600 bg-purple-600/10'
                          : theme === 'dark'
                          ? 'border-gray-700 bg-gray-750 hover:border-gray-600'
                          : 'border-gray-200 bg-gray-50 hover:border-gray-300'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <div className="flex-shrink-0 mt-0.5">
                          {ruleForm.selectedModules.includes(module.key) ? (
                            <CheckCircle className="w-4 h-4 text-purple-600" />
                          ) : (
                            <div className="w-4 h-4 rounded-full border-2 border-gray-400" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <h4 className="font-semibold text-xs mb-0.5 truncate">{module.name}</h4>
                          <p className={`text-xs ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                            {(module.tableCount !== 1 ? t.archiveTablesOther || '{count} tables' : t.archiveTableOne || '{count} table').replace('{count}', module.tableCount)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Selected Summary */}
                {ruleForm.selectedModules.length > 0 && (
                  <div className={`mt-3 p-3 rounded-lg ${theme === 'dark' ? 'bg-gray-750' : 'bg-gray-100'}`}>
                    <p className="text-sm">
                      {(ruleForm.selectedModules.length !== 1 ? t.archiveSelectedOther || 'Selected: {count} modules' : t.archiveSelectedOne || 'Selected: {count} module').replace('{count}', ruleForm.selectedModules.length)}
                    </p>
                  </div>
                )}
              </div>

              {/* Schedule Configuration */}
              <div className="space-y-4">
                <h4 className="text-sm font-medium">{t.archiveScheduleConfig || 'Schedule Configuration'}</h4>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Schedule Type */}
                  <div>
                    <label className="block text-sm font-medium mb-2">
                      {t.archiveScheduleType || 'Schedule Type *'}
                    </label>
                    <ThemedSelect
                      theme={theme}
                      focusClass="focus:ring-2 focus:ring-purple-500"
                      value={ruleForm.scheduleType}
                      onChange={(e) => setRuleForm({ ...ruleForm, scheduleType: e.target.value })}
                    >
                      <option value="daily">{t.archiveDaily || 'Daily'}</option>
                      <option value="weekly">{t.archiveWeekly || 'Weekly'}</option>
                      <option value="monthly">{t.archiveMonthly || 'Monthly'}</option>
                      <option value="custom">{t.archiveCustomCronOpt || 'Custom (Cron)'}</option>
                    </ThemedSelect>
                  </div>

                  {/* Schedule Time */}
                  <div>
                    <label className="block text-sm font-medium mb-2">
                      {t.archiveTimeLabel || 'Time *'}
                    </label>
                    <input
                      type="time"
                      value={ruleForm.scheduleTime}
                      onChange={(e) => setRuleForm({ ...ruleForm, scheduleTime: e.target.value })}
                      className={`w-full px-4 py-2 rounded-lg ${
                        theme === 'dark'
                          ? 'bg-gray-700 border-gray-600'
                          : 'bg-white border-gray-300'
                      } border focus:ring-2 focus:ring-purple-500`}
                    />
                  </div>
                </div>

                {/* Conditional Schedule Fields */}
                {ruleForm.scheduleType === 'weekly' && (
                  <div>
                    <label className="block text-sm font-medium mb-2">
                      {t.archiveDayOfWeek || 'Day of Week *'}
                    </label>
                    <ThemedSelect
                      theme={theme}
                      focusClass="focus:ring-2 focus:ring-purple-500"
                      value={ruleForm.scheduleDayOfWeek}
                      onChange={(e) => setRuleForm({ ...ruleForm, scheduleDayOfWeek: parseInt(e.target.value) })}
                    >
                      <option value="0">{t.sunday || 'Sunday'}</option>
                      <option value="1">{t.monday || 'Monday'}</option>
                      <option value="2">{t.tuesday || 'Tuesday'}</option>
                      <option value="3">{t.wednesday || 'Wednesday'}</option>
                      <option value="4">{t.thursday || 'Thursday'}</option>
                      <option value="5">{t.friday || 'Friday'}</option>
                      <option value="6">{t.saturday || 'Saturday'}</option>
                    </ThemedSelect>
                  </div>
                )}

                {ruleForm.scheduleType === 'monthly' && (
                  <div>
                    <label className="block text-sm font-medium mb-2">
                      {t.archiveDayOfMonth || 'Day of Month * (1-31)'}
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="31"
                      value={ruleForm.scheduleDayOfMonth}
                      onChange={(e) => setRuleForm({ ...ruleForm, scheduleDayOfMonth: parseInt(e.target.value) || 1 })}
                      className={`w-full px-4 py-2 rounded-lg ${
                        theme === 'dark'
                          ? 'bg-gray-700 border-gray-600'
                          : 'bg-white border-gray-300'
                      } border focus:ring-2 focus:ring-purple-500`}
                    />
                  </div>
                )}

                {ruleForm.scheduleType === 'custom' && (
                  <div>
                    <label className="block text-sm font-medium mb-2">
                      {t.archiveCronExpression || 'Cron Expression'}
                    </label>
                    <input
                      type="text"
                      placeholder={t.archiveCronPlaceholder || 'e.g., 0 2 * * *'}
                      className={`w-full px-4 py-2 rounded-lg ${
                        theme === 'dark'
                          ? 'bg-gray-700 border-gray-600'
                          : 'bg-white border-gray-300'
                      } border focus:ring-2 focus:ring-purple-500`}
                    />
                    <p className="text-xs mt-1 text-gray-400">
                      {t.archiveCronHelp || 'Standard cron format: minute hour day month weekday'}
                    </p>
                  </div>
                )}
              </div>

              {/* Retention Configuration */}
              <div>
                <label className="block text-sm font-medium mb-2">
                  {t.archiveRetentionLabel || 'Retention Days (Optional)'}
                </label>
                <input
                  type="number"
                  min="1"
                  value={ruleForm.retentionDays || ''}
                  onChange={(e) => setRuleForm({ ...ruleForm, retentionDays: e.target.value ? parseInt(e.target.value) : null })}
                  placeholder={t.archiveRetentionPlaceholder || 'e.g., 365 (archive data older than 365 days)'}
                  className={`w-full px-4 py-2 rounded-lg ${
                    theme === 'dark'
                      ? 'bg-gray-700 border-gray-600'
                      : 'bg-white border-gray-300'
                  } border focus:ring-2 focus:ring-purple-500`}
                />
                <p className="text-xs mt-1 text-gray-400">
                  {t.archiveRetentionHelp || 'If set, only data older than this many days will be archived. Leave empty to archive all data.'}
                </p>
              </div>

              {/* Enable/Disable */}
              <div>
                <Toggle
                  checked={ruleForm.enabled}
                  onChange={(checked) => setRuleForm({ ...ruleForm, enabled: checked })}
                  label={t.archiveEnableImmediately || 'Enable this rule immediately'}
                  theme={theme}
                  size="md"
                />
              </div>

              {/* Form Actions */}
              <div className="flex justify-end gap-3 pt-4 border-t border-gray-700">
                <button
                  onClick={() => setShowRuleModal(false)}
                  className={`px-6 py-2 rounded-lg ${
                    theme === 'dark'
                      ? 'bg-gray-700 hover:bg-gray-600'
                      : 'bg-gray-200 hover:bg-gray-300'
                  } transition-colors`}
                >
                  {t.cancel || 'Cancel'}
                </button>
                <button
                  onClick={handleSaveRule}
                  disabled={!ruleForm.ruleName.trim() || ruleForm.selectedModules.length === 0}
                  className="px-6 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  {editingRule ? (t.archiveUpdateRule || 'Update Rule') : (t.archiveCreateRule || 'Create Rule')}
                </button>
              </div>
            </div>
          </div>
        )}

        {showRulesSection && (
          <div className="p-4">
            {archiveRules.length === 0 && !showRuleModal ? (
              <div className="text-center py-8">
                <Clock className="w-12 h-12 mx-auto mb-2 opacity-50" />
                <p className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveNoRules || 'No automatic archive rules configured'}</p>
                <button
                  onClick={() => openRuleModal()}
                  className="mt-4 px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg"
                >
                  {t.archiveCreateFirstRule || 'Create Your First Rule'}
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {archiveRules.map((rule) => (
                  <div
                    key={rule.id}
                    className={`border rounded-lg p-4 ${
                      theme === 'dark' ? 'border-gray-700 bg-gray-750' : 'border-gray-200 bg-gray-50'
                    }`}
                  >
                    <div className="flex justify-between items-start">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          <Clock className="w-5 h-5 text-purple-600" />
                          <h4 className="font-semibold text-lg">{rule.rule_name}</h4>
                          <span className={`px-2 py-1 rounded text-xs ${
                            rule.enabled
                              ? 'bg-green-700 text-white'
                              : 'bg-gray-600 text-white'
                          }`}>
                            {rule.enabled ? (t.enabled || 'Enabled') : (t.disabled || 'Disabled')}
                          </span>
                          {rule.last_run_status && (
                            <span className={`px-2 py-1 rounded text-xs ${
                              rule.last_run_status === 'success'
                                ? 'bg-blue-600 text-white'
                                : rule.last_run_status === 'failed'
                                ? 'bg-red-600 text-white'
                                : 'bg-orange-700 text-white'
                            }`}>
                              {RUN_STATUS_LABELS[rule.last_run_status] || rule.last_run_status}
                            </span>
                          )}
                        </div>

                        {rule.description && (
                          <p className={`text-sm mb-3 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                            {rule.description}
                          </p>
                        )}

                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm mb-3">
                          <div>
                            <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveScheduleColon || 'Schedule:'}</span>
                            <p className="font-medium">{getScheduleText(rule)}</p>
                          </div>
                          <div>
                            <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveModulesColon || 'Modules:'}</span>
                            <p className="font-medium">{rule.selected_modules?.length || 0}</p>
                          </div>
                          <div>
                            <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveLastRun || 'Last Run:'}</span>
                            <p className="font-medium">
                              {rule.last_run_at ? formatDate(rule.last_run_at) : (t.archiveNever || 'Never')}
                            </p>
                          </div>
                          <div>
                            <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveNextRun || 'Next Run:'}</span>
                            <p className="font-medium">
                              {rule.next_run_at ? formatDate(rule.next_run_at) : (t.archiveNotScheduled || 'Not scheduled')}
                            </p>
                          </div>
                        </div>

                        {rule.retention_days && (
                          <p className="text-sm text-gray-400 mb-2">
                            {(t.archiveRetentionInfo || '📅 Retention: Archive data older than {days} days').replace('{days}', rule.retention_days)}
                          </p>
                        )}

                        {/* Module Tags */}
                        <div className="flex flex-wrap gap-2">
                          {rule.selected_modules?.map((moduleKey) => {
                            const module = modules.find(m => m.key === moduleKey);
                            return (
                              <span
                                key={moduleKey}
                                className={`px-2 py-1 rounded text-xs ${
                                  theme === 'dark' ? 'bg-purple-900/30' : 'bg-purple-100'
                                }`}
                              >
                                {module?.name || moduleKey}
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex gap-2 ml-4">
                        <button
                          onClick={() => handleToggleRule(rule.id)}
                          className={`p-2 rounded-lg transition-colors ${
                            rule.enabled
                              ? 'bg-gray-600 hover:bg-gray-700 text-white'
                              : 'bg-green-700 hover:bg-green-800 text-white'
                          }`}
                          title={rule.enabled ? (t.aiDisable || 'Disable') : (t.aiEnable || 'Enable')}
                        >
                          <Power className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleTriggerRule(rule.id, rule.rule_name)}
                          className="p-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors"
                          title={t.archiveTriggerNow || 'Trigger Now'}
                        >
                          <Play className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => openRuleModal(rule)}
                          className="p-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg transition-colors"
                          title={t.archiveEditRuleTitle || 'Edit Rule'}
                        >
                          <Settings className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDeleteRule(rule.id, rule.rule_name)}
                          className="p-2 bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors"
                          title={t.archiveDeleteRuleBtn || 'Delete Rule'}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Archives List */}
      <div className={`rounded-lg ${theme === 'dark' ? 'bg-gray-800' : 'bg-white'} shadow`}>
        <div className="p-4 border-b border-gray-700">
          <h3 className="text-lg font-semibold">{t.archiveArchives || 'Archives'}</h3>
        </div>

        <div className="p-4">
          {loading ? (
            <div className="text-center py-8">
              <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-2 text-blue-600" />
              <p>{t.archiveLoading || 'Loading archives...'}</p>
            </div>
          ) : archives.length === 0 ? (
            <div className="text-center py-8">
              <Archive className="w-12 h-12 mx-auto mb-2 opacity-50" />
              <p className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveNoneYet || 'No archives created yet'}</p>
              <button
                onClick={() => setShowCreateModal(true)}
                className="mt-4 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
              >
                {t.archiveCreateFirst || 'Create Your First Archive'}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {archives.map((archive) => (
                <div
                  key={archive.id}
                  className={`border rounded-lg p-4 ${
                    theme === 'dark' ? 'border-gray-700 bg-gray-750' : 'border-gray-200 bg-gray-50'
                  }`}
                >
                  <div className="flex justify-between items-start">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-2">
                        <FileArchive className="w-5 h-5 text-blue-600" />
                        <h4 className="font-semibold text-lg">{archive.archive_name}</h4>
                        <span className={`px-2 py-1 rounded text-xs ${
                          archive.status === 'active'
                            ? 'bg-green-700 text-white'
                            : archive.status === 'restored'
                            ? 'bg-orange-700 text-white'
                            : 'bg-gray-600 text-white'
                        }`}>
                          {ARCHIVE_STATUS_LABELS[archive.status] || archive.status}
                        </span>
                      </div>

                      {archive.description && (
                        <p className={`text-sm mb-2 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                          {archive.description}
                        </p>
                      )}

                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm mb-3">
                        <div>
                          <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveCreatedColon || 'Created:'}</span>
                          <p className="font-medium">{archive.archive_date ? formatDate(archive.archive_date) : (t.notApplicable || 'N/A')}</p>
                        </div>
                        <div>
                          <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveRecordsColon || 'Records:'}</span>
                          <p className="font-medium">{Number(archive.record_count || 0).toLocaleString()}</p>
                        </div>
                        <div>
                          <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveSizeColon || 'Size:'}</span>
                          <p className="font-medium">{formatBytes(archive.size_bytes || 0)}</p>
                        </div>
                        <div>
                          <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveModulesColon || 'Modules:'}</span>
                          <p className="font-medium">{archive.modules?.length || 0}</p>
                        </div>
                      </div>

                      {/* Module Tags */}
                      <div className="flex flex-wrap gap-2 mb-3">
                        {archive.modules?.map((moduleKey) => {
                          const module = modules.find(m => m.key === moduleKey);
                          return (
                            <span
                              key={moduleKey}
                              className={`px-2 py-1 rounded text-xs ${
                                theme === 'dark' ? 'bg-gray-700' : 'bg-gray-200'
                              }`}
                            >
                              {module?.name || moduleKey}
                            </span>
                          );
                        })}
                      </div>

                      {/* Expandable Record Counts */}
                      {archive.metadata?.recordCounts && (
                        <div>
                          <button
                            onClick={() => setExpandedArchive(expandedArchive === archive.id ? null : archive.id)}
                            className={`text-sm flex items-center gap-1 ${theme === 'dark' ? 'text-blue-400 hover:text-blue-300' : 'text-blue-600 hover:text-blue-700'}`}
                          >
                            {expandedArchive === archive.id ? (
                              <>
                                <ChevronUp className="w-4 h-4" />
                                {t.archiveHideDetails || 'Hide Details'}
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-4 h-4" />
                                {t.archiveShowCounts || 'Show Record Counts'}
                              </>
                            )}
                          </button>

                          {expandedArchive === archive.id && (
                            <div className={`mt-3 p-3 rounded ${theme === 'dark' ? 'bg-gray-800' : 'bg-white'}`}>
                              <p className="text-sm font-semibold mb-2">{t.archiveRecordsPerTable || 'Records per Table:'}</p>
                              <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-sm">
                                {Object.entries(archive.metadata.recordCounts).map(([table, count]) => (
                                  <div key={table} className="flex justify-between">
                                    <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{table}:</span>
                                    <span className="font-medium">{count}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex gap-2 ml-4">
                      <button
                        onClick={() => handleBrowseArchive(archive.id, archive.archive_name)}
                        className="p-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors"
                        title={t.archiveBrowseData || 'Browse Archive Data'}
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleRestoreArchive(archive.id, archive.archive_name)}
                        disabled={restoring}
                        className="p-2 bg-green-700 hover:bg-green-800 text-white rounded-lg transition-colors disabled:opacity-50"
                        title={t.archiveRestoreTitleMerge || 'Restore Archive (Merge with existing data)'}
                      >
                        <Upload className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteArchive(archive.id, archive.archive_name)}
                        className="p-2 bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors"
                        title={t.archiveDeleteTitle || 'Delete Archive'}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Browse Archive Modal */}
      {showBrowseModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className={`max-w-6xl w-full rounded-lg shadow-xl max-h-[90vh] overflow-auto ${
            theme === 'dark' ? 'bg-gray-800' : 'bg-white'
          }`}>
            <div className="p-6 border-b border-gray-700 flex justify-between items-center sticky top-0 bg-inherit z-10">
              <h3 className="text-xl font-bold flex items-center gap-2">
                <Eye className="w-5 h-5" />
                {(t.archiveBrowseTitle || 'Browse Archive: {name}').replace('{name}', selectedArchive?.name)}
              </h3>
              <button
                onClick={() => {
                  setShowBrowseModal(false);
                  setBrowseData(null);
                  setSelectedTable(null);
                }}
                className="p-2 hover:bg-gray-700 rounded-lg transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6">
              {browsing ? (
                <div className="text-center py-8">
                  <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-2 text-blue-600" />
                  <p>{t.archiveLoadingData || 'Loading archive data...'}</p>
                </div>
              ) : browseData ? (
                <div className="space-y-6">
                  {/* Archive Info */}
                  {browseData.archive && (
                    <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-gray-750' : 'bg-gray-50'}`}>
                      <h4 className="font-semibold mb-2">{t.archiveInformation || 'Archive Information'}</h4>
                      <div className="grid grid-cols-2 gap-3 text-sm">
                        <div>
                          <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveNameColon || 'Name:'}</span>
                          <p className="font-medium">{browseData.archive.name}</p>
                        </div>
                        <div>
                          <span className={theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}>{t.archiveDateColon || 'Date:'}</span>
                          <p className="font-medium">{formatDate(browseData.archive.date)}</p>
                        </div>
                      </div>
                      {browseData.archive.description && (
                        <p className="text-sm mt-2">{browseData.archive.description}</p>
                      )}
                    </div>
                  )}

                  {/* Tables List */}
                  {browseData.tables && !selectedTable && (
                    <div>
                      <h4 className="font-semibold mb-3">{t.archiveArchivedTables || 'Archived Tables'}</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {browseData.tables.map((tableInfo) => (
                          <div
                            key={tableInfo.table}
                            className={`p-4 rounded-lg border ${
                              theme === 'dark' ? 'border-gray-700 bg-gray-750' : 'border-gray-200 bg-gray-50'
                            }`}
                          >
                            <div className="flex justify-between items-start mb-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <Table className="w-4 h-4 text-blue-600" />
                                  <h5 className="font-semibold">{tableInfo.table}</h5>
                                </div>
                                <p className="text-sm text-gray-400 mt-1">
                                  {(tableInfo.recordCount !== 1 ? t.archiveRecordsOther || '{count} records' : t.archiveRecordOne || '{count} record').replace('{count}', tableInfo.recordCount)}
                                </p>
                              </div>
                              <button
                                onClick={() => handleBrowseTable(selectedArchive.id, tableInfo.table)}
                                className="px-3 py-1 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded transition-colors"
                              >
                                {t.archiveViewData || 'View Data'}
                              </button>
                            </div>

                            {/* Preview */}
                            {tableInfo.preview && tableInfo.preview.length > 0 && (
                              <div className="mt-3 text-sm">
                                <p className="text-gray-400 mb-2">{t.archivePreviewFirst || 'Preview (first row):'}</p>
                                <div className={`p-2 rounded text-xs overflow-auto ${
                                  theme === 'dark' ? 'bg-gray-800' : 'bg-white'
                                }`}>
                                  <pre>{JSON.stringify(tableInfo.preview[0], null, 2)}</pre>
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Selected Table Data */}
                  {selectedTable && browseData.selectedTableData && (
                    <div>
                      <div className="flex justify-between items-center mb-3">
                        <h4 className="font-semibold flex items-center gap-2">
                          <Table className="w-5 h-5" />
                          {selectedTable}
                        </h4>
                        <button
                          onClick={() => {
                            setSelectedTable(null);
                            handleBrowseArchive(selectedArchive.id, selectedArchive.name);
                          }}
                          className={`text-sm ${theme === 'dark' ? 'text-blue-400 hover:text-blue-300' : 'text-blue-600 hover:text-blue-700'}`}
                        >
                          {t.archiveBackToTables || '← Back to Tables'}
                        </button>
                      </div>

                      <p className="text-sm text-gray-400 mb-3">
                        {(t.archiveShowing || 'Showing {shown} of {total} records')
                          .replace('{shown}', browseData.selectedTableData.data?.length || 0)
                          .replace('{total}', browseData.selectedTableData.pagination?.total || 0)}
                      </p>

                      {/* Data Table */}
                      <div className="overflow-x-auto">
                        <table className={`min-w-full text-sm ${theme === 'dark' ? 'bg-gray-750' : 'bg-white'}`}>
                          <thead className={theme === 'dark' ? 'bg-gray-800' : 'bg-gray-100'}>
                            <tr>
                              {browseData.selectedTableData.data && browseData.selectedTableData.data[0] &&
                                Object.keys(browseData.selectedTableData.data[0]).map((column) => (
                                  <th key={column} className="px-4 py-2 text-left font-medium">
                                    {column}
                                  </th>
                                ))
                              }
                            </tr>
                          </thead>
                          <tbody>
                            {browseData.selectedTableData.data?.map((row, idx) => (
                              <tr key={idx} className={theme === 'dark' ? 'border-t border-gray-700' : 'border-t border-gray-200'}>
                                {Object.values(row).map((value, cellIdx) => (
                                  <td key={cellIdx} className="px-4 py-2">
                                    {typeof value === 'object' && value !== null
                                      ? JSON.stringify(value)
                                      : String(value || '')}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {browseData.selectedTableData.data && browseData.selectedTableData.data.length === 0 && (
                        <div className="text-center py-8 text-gray-400">
                          {t.archiveNoDataTable || 'No data found in this table'}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center py-8 text-gray-400">
                  {t.archiveNoData || 'No data available'}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      <ConfirmationModal
        theme={theme}
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal({ ...confirmModal, isOpen: false })}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        message={confirmModal.message}
        type={confirmModal.type}
        confirmText={t.confirm || 'Confirm'}
        cancelText={t.cancel || 'Cancel'}
      />
    </div>
  );
};

export default ArchiveManagementTab;
