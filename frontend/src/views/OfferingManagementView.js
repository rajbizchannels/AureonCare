import React, { useState, useEffect, useCallback } from 'react';
import { showToast } from '../utils/toast';
import { useApp } from '../context/AppContext';
import { getTranslations } from '../config/translations';
import api from '../api/apiService';
import { formatCurrency } from '../utils/formatters';
import ConfirmationModal from '../components/modals/ConfirmationModal';
import NewHealthcareOfferingForm from '../components/forms/NewHealthcareOfferingForm';
import { useAudit } from '../hooks/useAudit';
import { useShellTab } from '../hooks/useShellTab';
import { FORM_TEMPLATES } from '../data/formTemplates';
import ThemedSelect from '../components/forms/ThemedSelect';
import { Package, FolderTree, DollarSign, Users, Star, Tag, TrendingUp, Plus, Edit2, Trash2, Eye, EyeOff, Search, Filter, X, Check, Clock, Calendar, Award, BarChart3, ShoppingCart, ClipboardList, ToggleLeft, ToggleRight } from 'lucide-react';

const OfferingManagementView = ({ activeTab: shellTab, onTabChange }) => {
  const { user, theme, currency, language } = useApp();
  const t = getTranslations(language || 'en');
  const [activeTab, setActiveTab, tabsInShell] = useShellTab(shellTab, onTabChange, 'offerings');
  const [offerings, setOfferings] = useState([]);
  const [packages, setPackages] = useState([]);
  const [categories, setCategories] = useState([]);
  const [promotions, setPromotions] = useState([]);
  const [statistics, setStatistics] = useState(null);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [showActiveOnly, setShowActiveOnly] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [modalType, setModalType] = useState('');
  const [selectedItem, setSelectedItem] = useState(null);
  const [formData, setFormData] = useState({});
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const [deleteInfo, setDeleteInfo] = useState({ id: null, type: null });
  const [showFormsPanel, setShowFormsPanel] = useState(false);
  const [selectedOfferingForForms, setSelectedOfferingForForms] = useState(null);
  const [offeringLinkedForms, setOfferingLinkedForms] = useState([]);
  const [availableFormTemplates, setAvailableFormTemplates] = useState([]);
  const [loadingForms, setLoadingForms] = useState(false);

  const { logViewAccess } = useAudit();

  useEffect(() => {
    logViewAccess('OfferingManagementView', {
      module: 'Offerings',
    });
  }, [logViewAccess]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      if (activeTab === 'offerings') {
        const filters = {
          category_id: selectedCategory !== 'all' ? selectedCategory : null,
          is_active: showActiveOnly ? true : null
        };
        const data = await api.getOfferings(filters);
        setOfferings(data);
      } else if (activeTab === 'packages') {
        const filters = {
          category_id: selectedCategory !== 'all' ? selectedCategory : null,
          is_active: showActiveOnly ? true : null
        };
        const data = await api.getOfferingPackages(filters);
        setPackages(data);
      } else if (activeTab === 'categories') {
        const data = await api.getServiceCategories();
        setCategories(data);
      } else if (activeTab === 'promotions') {
        const data = await api.getOfferingPromotions(showActiveOnly ? true : null);
        setPromotions(data);
      } else if (activeTab === 'statistics') {
        const data = await api.getOfferingStatistics();
        setStatistics(data);
      }

      // Always fetch categories for filter dropdown
      if (activeTab !== 'categories') {
        const cats = await api.getServiceCategories();
        setCategories(cats);
      }
    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      setLoading(false);
    }
  }, [activeTab, selectedCategory, showActiveOnly]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const openModal = (type, item = null) => {
    setModalType(type);
    setSelectedItem(item);
    if (item) {
      setFormData(item);
    } else {
      resetFormData(type);
    }
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    setModalType('');
    setSelectedItem(null);
    setFormData({});
  };

  const resetFormData = (type) => {
    const defaults = {
      offering: {
        name: '',
        description: '',
        category_id: '',
        duration_minutes: 30,
        is_active: true,
        is_featured: false,
        available_online: true,
        requires_referral: false,
        cpt_codes: [],
        allowed_provider_specializations: []
      },
      package: {
        name: '',
        description: '',
        category_id: '',
        package_type: 'bundle',
        validity_days: 365,
        base_price: 0,
        discount_percentage: 0,
        is_active: true,
        is_featured: false,
        benefits: [],
        offerings: []
      },
      category: {
        name: '',
        description: '',
        icon: 'Package',
        color: '#3B82F6',
        display_order: 0,
        is_active: true
      },
      promotion: {
        name: '',
        description: '',
        promo_code: '',
        discount_type: 'percentage',
        discount_value: 0,
        applicable_to: 'all',
        is_active: true,
        max_uses_per_patient: 1
      }
    };
    setFormData(defaults[type] || {});
  };

  const handleSave = async () => {
    try {
      setLoading(true);

      if (modalType === 'offering') {
        if (selectedItem) {
          await api.updateOffering(selectedItem.id, formData);
        } else {
          await api.createOffering({ ...formData, created_by: user.id });
        }
      } else if (modalType === 'package') {
        if (selectedItem) {
          await api.updateOfferingPackage(selectedItem.id, formData);
        } else {
          await api.createOfferingPackage({ ...formData, created_by: user.id });
        }
      } else if (modalType === 'category') {
        if (selectedItem) {
          await api.updateServiceCategory(selectedItem.id, formData);
        } else {
          await api.createServiceCategory(formData);
        }
      } else if (modalType === 'promotion') {
        if (selectedItem) {
          await api.updateOfferingPromotion(selectedItem.id, formData);
        } else {
          await api.createOfferingPromotion({ ...formData, created_by: user.id });
        }
      }

      closeModal();
      fetchData();
    } catch (error) {
      console.error('Error saving:', error);
      showToast('alert', (t.offeringMgmtSaveFailed || 'Failed to save: {error}').replace('{error}', error.message));
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteClick = (id, type) => {
    setDeleteInfo({ id, type });
    setShowDeleteConfirmation(true);
  };

  const handleDelete = async () => {
    const { id, type } = deleteInfo;

    try {
      setLoading(true);

      if (type === 'offering') {
        await api.deleteOffering(id);
      } else if (type === 'package') {
        await api.deleteOfferingPackage(id);
      } else if (type === 'category') {
        await api.deleteServiceCategory(id);
      }

      fetchData();
    } catch (error) {
      console.error('Error deleting:', error);
      // Error will be shown via notification if api service throws
    } finally {
      setLoading(false);
      setShowDeleteConfirmation(false);
      setDeleteInfo({ id: null, type: null });
    }
  };

  const toggleStatus = async (id, type, currentStatus) => {
    try {
      if (type === 'offering') {
        await api.updateOffering(id, { is_active: !currentStatus });
      } else if (type === 'package') {
        await api.updateOfferingPackage(id, { is_active: !currentStatus });
      } else if (type === 'category') {
        await api.updateServiceCategory(id, { is_active: !currentStatus });
      } else if (type === 'promotion') {
        await api.updateOfferingPromotion(id, { is_active: !currentStatus });
      }
      fetchData();
    } catch (error) {
      console.error('Error toggling status:', error);
    }
  };

  const openFormsPanel = async (offering) => {
    setSelectedOfferingForForms(offering);
    setShowFormsPanel(true);
    setLoadingForms(true);
    try {
      const [linked, apiTemplates] = await Promise.all([
        api.getOfferingLinkedForms(offering.id).catch(() => []),
        api.getFormTemplates().catch(() => [])
      ]);
      setOfferingLinkedForms(linked);
      // Merge DB templates with seed templates, deduplicating by slug/id
      const apiIds = new Set(apiTemplates.map(tpl => tpl.slug || tpl.id));
      const seedOnly = FORM_TEMPLATES.filter(tpl => !apiIds.has(tpl.id));
      setAvailableFormTemplates([...apiTemplates, ...seedOnly]);
    } catch (error) {
      console.error('Error loading forms:', error);
      setAvailableFormTemplates(FORM_TEMPLATES);
    } finally {
      setLoadingForms(false);
    }
  };

  const closeFormsPanel = () => {
    setShowFormsPanel(false);
    setSelectedOfferingForForms(null);
    setOfferingLinkedForms([]);
    setAvailableFormTemplates([]);
  };

  const handleToggleFormLink = async (formTemplate) => {
    // Use slug as the stable identifier (seed templates use slug as id)
    const templateKey = formTemplate.id || formTemplate.slug;
    const isLinked = offeringLinkedForms.some(f =>
      f.form_template_id === templateKey || f.form_template_id === formTemplate.slug
    );
    try {
      if (isLinked) {
        await api.unlinkFormFromOffering(selectedOfferingForForms.id, templateKey);
        setOfferingLinkedForms(prev => prev.filter(f =>
          f.form_template_id !== templateKey && f.form_template_id !== formTemplate.slug
        ));
      } else {
        const result = await api.linkFormToOffering(selectedOfferingForForms.id, {
          form_template_id: templateKey,
          form_template_name: formTemplate.name,
          trigger_on: 'order'
        });
        setOfferingLinkedForms(prev => [...prev, result]);
      }
    } catch (error) {
      console.error('Error toggling form link:', error);
    }
  };

  const filteredOfferings = offerings.filter(offering =>
    offering.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    offering.description?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredPackages = packages.filter(pkg =>
    pkg.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    pkg.description?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredCategories = categories.filter(cat =>
    cat.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredPromotions = promotions.filter(promo =>
    promo.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    promo.promo_code?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <>
      <ConfirmationModal
        theme={theme}
        isOpen={showDeleteConfirmation}
        onClose={() => {
          setShowDeleteConfirmation(false);
          setDeleteInfo({ id: null, type: null });
        }}
        onConfirm={handleDelete}
        title={t.offeringMgmtDeleteItem || 'Delete Item'}
        message={(t.offeringMgmtDeleteConfirm || 'Are you sure you want to delete this {type}? This action cannot be undone.').replace('{type}', ({ offering: t.offeringMgmtTypeOfferingLower || 'offering', package: t.offeringMgmtTypePackageLower || 'package', category: t.offeringMgmtTypeCategoryLower || 'category', promotion: t.offeringMgmtTypePromotionLower || 'promotion' })[deleteInfo.type] || deleteInfo.type)}
        type="danger"
        confirmText={t.delete || 'Delete'}
        cancelText={t.cancel || 'Cancel'}
      />

      <div className={`p-6 ${theme === 'dark' ? 'bg-gray-900 text-white' : 'bg-gray-50 text-gray-900'}`}>
      {/* Tabs — the app shell's secondary pane replaces these when present */}
      {!tabsInShell && (
      <div className="mb-6 border-b border-gray-200 dark:border-gray-700">
        <nav className="flex space-x-8">
          {[
            { id: 'offerings', label: t.services || 'Services', icon: Package },
            { id: 'packages', label: t.packages || 'Packages', icon: ShoppingCart },
            { id: 'categories', label: t.categories || 'Categories', icon: FolderTree },
            { id: 'promotions', label: t.promotions || 'Promotions', icon: Tag },
            { id: 'statistics', label: t.statistics || 'Statistics', icon: BarChart3 }
          ].map(tab => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 py-4 px-1 border-b-2 font-medium text-sm transition-colors ${
                  activeTab === tab.id
                    ? 'border-blue-500 text-blue-600'
                    : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                }`}
              >
                <Icon className="w-5 h-5" />
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>
      )}

      {/* Inline Offering Form - shown when adding/editing offering */}
      {showModal && modalType === 'offering' && activeTab === 'offerings' && (
        <div className="mb-6">
          <NewHealthcareOfferingForm
            theme={theme}
            api={api}
            editingOffering={selectedItem}
            onClose={closeModal}
            onSuccess={() => {
              closeModal();
              fetchData();
            }}
            addNotification={(type, message) => console.log(type, message)}
            t={t}
          />
        </div>
      )}

      {/* Inline Package Form - shown when adding/editing package */}
      {showModal && modalType === 'package' && activeTab === 'packages' && (
        <div className="mb-6">
          <InlineFormModal
            type={modalType}
            formData={formData}
            setFormData={setFormData}
            onSave={handleSave}
            onClose={closeModal}
            theme={theme}
            categories={categories}
            offerings={offerings}
            t={t}
          />
        </div>
      )}

      {/* Inline Category Form - shown when adding/editing category */}
      {showModal && modalType === 'category' && activeTab === 'categories' && (
        <div className="mb-6">
          <InlineFormModal
            type={modalType}
            formData={formData}
            setFormData={setFormData}
            onSave={handleSave}
            onClose={closeModal}
            theme={theme}
            categories={categories}
            offerings={offerings}
            t={t}
          />
        </div>
      )}

      {/* Inline Promotion Form - shown when adding/editing promotion */}
      {showModal && modalType === 'promotion' && activeTab === 'promotions' && (
        <div className="mb-6">
          <InlineFormModal
            type={modalType}
            formData={formData}
            setFormData={setFormData}
            onSave={handleSave}
            onClose={closeModal}
            theme={theme}
            categories={categories}
            offerings={offerings}
            t={t}
          />
        </div>
      )}

      {/* Filters and Search */}
      {activeTab !== 'statistics' && (
        <div className="mb-6 flex flex-wrap gap-4 items-center">
          <div className="flex gap-4 items-center">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
              <input
                type="text"
                placeholder={t.offeringMgmtSearch || 'Search...'}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`pl-10 pr-4 py-2 border rounded-lg ${
                  theme === 'dark'
                    ? 'bg-gray-800 border-gray-700 text-white'
                    : 'bg-white border-gray-300 text-gray-900'
                }`}
              />
            </div>

            {(activeTab === 'offerings' || activeTab === 'packages') && (
              <ThemedSelect
                theme={theme}
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
              >
                <option value="all">{t.tplLibAllCategories || 'All Categories'}</option>
                {categories.map(cat => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </ThemedSelect>
            )}

            <button
              onClick={() => setShowActiveOnly(!showActiveOnly)}
              className={`px-4 py-2 border rounded-lg flex items-center gap-2 ${
                showActiveOnly
                  ? 'bg-blue-500 text-white border-blue-500'
                  : theme === 'dark'
                  ? 'bg-gray-800 border-gray-700 text-white'
                  : 'bg-white border-gray-300 text-gray-900'
              }`}
            >
              <Filter className="w-4 h-4" />
              {showActiveOnly ? (t.offeringMgmtActiveOnly || 'Active Only') : (t.offeringMgmtShowAll || 'Show All')}
            </button>
          </div>

          <div className="ml-auto">
            {activeTab === 'offerings' && (
              <button
                onClick={() => openModal('offering')}
                className="flex items-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                {t.offeringMgmtAddService || 'Add New Service'}
              </button>
            )}
            {activeTab === 'packages' && (
              <button
                onClick={() => openModal('package')}
                className="flex items-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                {t.offeringMgmtAddPackage || 'Add New Package'}
              </button>
            )}
            {activeTab === 'categories' && (
              <button
                onClick={() => openModal('category')}
                className="flex items-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                {t.offeringMgmtAddCategory || 'Add New Category'}
              </button>
            )}
            {activeTab === 'promotions' && (
              <button
                onClick={() => openModal('promotion')}
                className="flex items-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                {t.offeringMgmtAddPromotion || 'Add New Promotion'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="flex justify-center items-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
        </div>
      ) : (
        <>
          {/* Offerings Tab */}
          {activeTab === 'offerings' && (
            <>
            {showFormsPanel && selectedOfferingForForms && (
              <OfferingFormsPanel
                offering={selectedOfferingForForms}
                linkedForms={offeringLinkedForms}
                availableTemplates={availableFormTemplates}
                loading={loadingForms}
                onToggle={handleToggleFormLink}
                onClose={closeFormsPanel}
                theme={theme}
                t={t}
              />
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredOfferings.map(offering => (
                <OfferingCard
                  key={offering.id}
                  offering={offering}
                  theme={theme}
                  onEdit={() => openModal('offering', offering)}
                  onDelete={() => handleDeleteClick(offering.id, 'offering')}
                  onToggleStatus={() => toggleStatus(offering.id, 'offering', offering.is_active)}
                  onManageForms={() => openFormsPanel(offering)}
                  isFormsActive={showFormsPanel && selectedOfferingForForms?.id === offering.id}
                  t={t}
                />
              ))}
              {filteredOfferings.length === 0 && (
                <div className="col-span-full text-center py-12 text-gray-500">
                  {t.offeringMgmtNoOfferings || 'No offerings found. Click "Add New" to create one.'}
                </div>
              )}
            </div>
            </>
          )}

          {/* Packages Tab */}
          {activeTab === 'packages' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredPackages.map(pkg => (
                <PackageCard
                  key={pkg.id}
                  package={pkg}
                  theme={theme}
                  onEdit={() => openModal('package', pkg)}
                  onDelete={() => handleDeleteClick(pkg.id, 'package')}
                  onToggleStatus={() => toggleStatus(pkg.id, 'package', pkg.is_active)}
                  t={t}
                />
              ))}
              {filteredPackages.length === 0 && (
                <div className="col-span-full text-center py-12 text-gray-500">
                  {t.offeringMgmtNoPackages || 'No packages found. Click "Add New" to create one.'}
                </div>
              )}
            </div>
          )}

          {/* Categories Tab */}
          {activeTab === 'categories' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {filteredCategories.map(category => (
                <CategoryCard
                  key={category.id}
                  category={category}
                  theme={theme}
                  onEdit={() => openModal('category', category)}
                  onDelete={() => handleDeleteClick(category.id, 'category')}
                  onToggleStatus={() => toggleStatus(category.id, 'category', category.is_active)}
                  t={t}
                />
              ))}
              {filteredCategories.length === 0 && (
                <div className="col-span-full text-center py-12 text-gray-500">
                  {t.offeringMgmtNoCategories || 'No categories found.'}
                </div>
              )}
            </div>
          )}

          {/* Promotions Tab */}
          {activeTab === 'promotions' && (
            <div className="space-y-4">
              {filteredPromotions.map(promo => (
                <PromotionCard
                  key={promo.id}
                  promotion={promo}
                  theme={theme}
                  onEdit={() => openModal('promotion', promo)}
                  onToggleStatus={() => toggleStatus(promo.id, 'promotion', promo.is_active)}
                  t={t}
                />
              ))}
              {filteredPromotions.length === 0 && (
                <div className="text-center py-12 text-gray-500">
                  {t.offeringMgmtNoPromotions || 'No promotions found. Click "Add New" to create one.'}
                </div>
              )}
            </div>
          )}

          {/* Statistics Tab */}
          {activeTab === 'statistics' && statistics && (
            <StatisticsView statistics={statistics} theme={theme} currency={currency} t={t} />
          )}
        </>
      )}
    </div>
    </>
  );
};

// Offering Card Component
const OfferingCard = ({ offering, theme, onEdit, onDelete, onToggleStatus, onManageForms, isFormsActive, t = {} }) => (
  <div className={`rounded-lg border p-6 ${
    theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
  } ${isFormsActive ? 'ring-2 ring-teal-500' : ''}`}>
    <div className="flex justify-between items-start mb-4">
      <div className="flex-1">
        <h3 className="text-lg font-semibold mb-1">{offering.name}</h3>
        <div className="flex items-center gap-2 mb-2">
          {offering.category_name && (
            <span
              className="text-xs px-2 py-1 rounded-full"
              style={{
                backgroundColor: offering.category_color + '20',
                color: offering.category_color
              }}
            >
              {offering.category_name}
            </span>
          )}
          {offering.is_featured && (
            <Star className="w-4 h-4 text-yellow-500 fill-yellow-500" />
          )}
        </div>
      </div>
      <div className="flex gap-2">
        <button
          onClick={onManageForms}
          title={t.offeringMgmtManageForms || 'Manage triggered forms'}
          className={`${isFormsActive ? 'text-teal-500' : 'text-gray-400 hover:text-teal-500'}`}
        >
          <ClipboardList className="w-5 h-5" />
        </button>
        <button onClick={onToggleStatus} className="text-gray-400 hover:text-gray-600">
          {offering.is_active ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
        </button>
        <button onClick={onEdit} className="text-blue-500 hover:text-blue-700">
          <Edit2 className="w-5 h-5" />
        </button>
        <button onClick={onDelete} className="text-red-500 hover:text-red-700">
          <Trash2 className="w-5 h-5" />
        </button>
      </div>
    </div>

    <p className="text-sm text-gray-500 mb-4 line-clamp-2">{offering.description}</p>

    <div className="space-y-2 text-sm">
      {offering.duration_minutes && (
        <div className="flex items-center gap-2 text-gray-600">
          <Clock className="w-4 h-4" />
          <span>{(t.offeringMgmtMinutes || '{count} minutes').replace('{count}', offering.duration_minutes)}</span>
        </div>
      )}
      {offering.pricing_options && offering.pricing_options.length > 0 && (
        <div className="flex items-center gap-2 text-gray-600">
          <DollarSign className="w-4 h-4" />
          <span>
            ${Math.min(...offering.pricing_options.map(p => p.final_price))} -
            ${Math.max(...offering.pricing_options.map(p => p.final_price))}
          </span>
        </div>
      )}
      {offering.average_rating > 0 && (
        <div className="flex items-center gap-2 text-gray-600">
          <Star className="w-4 h-4 text-yellow-500" />
          <span>{offering.average_rating.toFixed(1)} ({(t.offeringMgmtReviews || '{count} reviews').replace('{count}', offering.review_count)})</span>
        </div>
      )}
    </div>

    <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 flex justify-between text-xs text-gray-500">
      <span>{(t.offeringMgmtViews || '{count} views').replace('{count}', offering.view_count)}</span>
      <span>{(t.offeringMgmtBookings || '{count} bookings').replace('{count}', offering.booking_count)}</span>
    </div>
  </div>
);

// Package Card Component
const PackageCard = ({ package: pkg, theme, onEdit, onDelete, onToggleStatus, t = {} }) => (
  <div className={`rounded-lg border p-6 ${
    theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
  }`}>
    <div className="flex justify-between items-start mb-4">
      <div className="flex-1">
        <h3 className="text-lg font-semibold mb-1">{pkg.name}</h3>
        <div className="flex items-center gap-2 mb-2">
          {pkg.category_name && (
            <span
              className="text-xs px-2 py-1 rounded-full"
              style={{
                backgroundColor: pkg.category_color + '20',
                color: pkg.category_color
              }}
            >
              {pkg.category_name}
            </span>
          )}
          {pkg.is_featured && (
            <Award className="w-4 h-4 text-purple-500" />
          )}
        </div>
      </div>
      <div className="flex gap-2">
        <button onClick={onToggleStatus} className="text-gray-400 hover:text-gray-600">
          {pkg.is_active ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
        </button>
        <button onClick={onEdit} className="text-blue-500 hover:text-blue-700">
          <Edit2 className="w-5 h-5" />
        </button>
        <button onClick={onDelete} className="text-red-500 hover:text-red-700">
          <Trash2 className="w-5 h-5" />
        </button>
      </div>
    </div>

    <p className="text-sm text-gray-500 mb-4 line-clamp-2">{pkg.description}</p>

    <div className="mb-4">
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-bold text-green-600">${pkg.final_price}</span>
        {pkg.discount_percentage > 0 && (
          <>
            <span className="text-sm line-through text-gray-400">${pkg.base_price}</span>
            <span className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded">
              {(t.offeringMgmtPercentOff || '{percent}% OFF').replace('{percent}', pkg.discount_percentage)}
            </span>
          </>
        )}
      </div>
    </div>

    {pkg.included_offerings && pkg.included_offerings.length > 0 && (
      <div className="mb-4">
        <p className="text-xs font-semibold text-gray-600 mb-2">{t.offeringMgmtIncludes || 'Includes:'}</p>
        <ul className="text-xs text-gray-500 space-y-1">
          {pkg.included_offerings.slice(0, 3).map((offering, idx) => (
            <li key={idx} className="flex items-start gap-1">
              <Check className="w-3 h-3 text-green-500 mt-0.5 flex-shrink-0" />
              <span>{offering.offering_name} {offering.quantity > 1 && `(x${offering.quantity})`}</span>
            </li>
          ))}
          {pkg.included_offerings.length > 3 && (
            <li className="text-blue-500">{(t.offeringMgmtMore || '+{count} more').replace('{count}', pkg.included_offerings.length - 3)}</li>
          )}
        </ul>
      </div>
    )}

    <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 flex justify-between text-xs text-gray-500">
      <span className="flex items-center gap-1">
        <Calendar className="w-3 h-3" />
        {(t.offeringMgmtDays || '{count} days').replace('{count}', pkg.validity_days)}
      </span>
      <span>{(t.offeringMgmtEnrollments || '{count} enrollments').replace('{count}', pkg.enrollment_count)}</span>
    </div>
  </div>
);

// Category Card Component
const CategoryCard = ({ category, theme, onEdit, onDelete, onToggleStatus, t = {} }) => (
  <div
    className={`rounded-lg border p-4 ${
      theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
    }`}
    style={{ borderLeftWidth: '4px', borderLeftColor: category.color }}
  >
    <div className="flex justify-between items-start mb-2">
      <div className="flex items-center gap-2">
        <div
          className="w-10 h-10 rounded-lg flex items-center justify-center"
          style={{ backgroundColor: category.color + '20' }}
        >
          <Package className="w-5 h-5" style={{ color: category.color }} />
        </div>
        <div>
          <h3 className="font-semibold">{category.name}</h3>
          <p className="text-xs text-gray-500">{(t.offeringMgmtOfferingCount || '{count} offerings').replace('{count}', category.offering_count || 0)}</p>
        </div>
      </div>
      <div className="flex gap-1">
        <button onClick={onToggleStatus} className="text-gray-400 hover:text-gray-600">
          {category.is_active ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
        </button>
        <button onClick={onEdit} className="text-blue-500 hover:text-blue-700">
          <Edit2 className="w-4 h-4" />
        </button>
        <button onClick={onDelete} className="text-red-500 hover:text-red-700">
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
    {category.description && (
      <p className="text-xs text-gray-500 mt-2 line-clamp-2">{category.description}</p>
    )}
  </div>
);

// Promotion Card Component
const PromotionCard = ({ promotion, theme, onEdit, onToggleStatus, t = {} }) => (
  <div className={`rounded-lg border p-6 ${
    theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
  }`}>
    <div className="flex justify-between items-start">
      <div className="flex-1">
        <div className="flex items-center gap-3 mb-2">
          <Tag className="w-6 h-6 text-orange-500" />
          <div>
            <h3 className="text-lg font-semibold">{promotion.name}</h3>
            {promotion.promo_code && (
              <code className="text-sm bg-gray-100 dark:bg-gray-700 px-2 py-1 rounded">
                {promotion.promo_code}
              </code>
            )}
          </div>
        </div>
        <p className="text-sm text-gray-500 mb-4">{promotion.description}</p>

        <div className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <span className="text-gray-500">{t.offeringMgmtDiscountLabel || 'Discount:'}</span>
            <p className="font-semibold">
              {promotion.discount_type === 'percentage'
                ? `${promotion.discount_value}%`
                : `$${promotion.discount_value}`}
            </p>
          </div>
          <div>
            <span className="text-gray-500">{t.offeringMgmtUsage || 'Usage:'}</span>
            <p className="font-semibold">
              {promotion.current_uses || 0}
              {promotion.max_uses && ` / ${promotion.max_uses}`}
            </p>
          </div>
          {promotion.valid_from && (
            <div>
              <span className="text-gray-500">{t.offeringMgmtValidFrom || 'Valid From:'}</span>
              <p className="font-semibold">
                {new Date(promotion.valid_from).toLocaleDateString()}
              </p>
            </div>
          )}
          {promotion.valid_until && (
            <div>
              <span className="text-gray-500">{t.offeringMgmtValidUntil || 'Valid Until:'}</span>
              <p className="font-semibold">
                {new Date(promotion.valid_until).toLocaleDateString()}
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="flex gap-2">
        <button onClick={onToggleStatus} className="text-gray-400 hover:text-gray-600">
          {promotion.is_active ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
        </button>
        <button onClick={onEdit} className="text-blue-500 hover:text-blue-700">
          <Edit2 className="w-5 h-5" />
        </button>
      </div>
    </div>
  </div>
);

// Statistics View Component
const StatisticsView = ({ statistics, theme, currency, t = {} }) => (
  <div className="space-y-6">
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      <StatCard
        title={t.offeringMgmtActiveOfferings || 'Active Offerings'}
        value={statistics.overview.active_offerings}
        icon={Package}
        color="blue"
        theme={theme}
      />
      <StatCard
        title={t.offeringMgmtActivePackages || 'Active Packages'}
        value={statistics.overview.active_packages}
        icon={ShoppingCart}
        color="purple"
        theme={theme}
      />
      <StatCard
        title={t.offeringMgmtActiveEnrollments || 'Active Enrollments'}
        value={statistics.overview.active_enrollments}
        icon={Users}
        color="green"
        theme={theme}
      />
      <StatCard
        title={t.offeringMgmtTotalRevenue || 'Total Revenue'}
        value={formatCurrency(parseFloat(statistics.overview.total_revenue || 0), currency)}
        icon={DollarSign}
        color="emerald"
        theme={theme}
      />
      <StatCard
        title={t.offeringMgmtTotalReviews || 'Total Reviews'}
        value={statistics.overview.total_reviews}
        icon={Star}
        color="yellow"
        theme={theme}
      />
      <StatCard
        title={t.offeringMgmtAverageRating || 'Average Rating'}
        value={parseFloat(statistics.overview.average_rating || 0).toFixed(1)}
        icon={Award}
        color="orange"
        theme={theme}
      />
    </div>

    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className={`rounded-lg border p-6 ${
        theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
      }`}>
        <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <TrendingUp className="w-5 h-5" />
          {t.offeringMgmtTopOfferings || 'Top Offerings'}
        </h3>
        <div className="space-y-3">
          {statistics.top_offerings.map((offering, idx) => (
            <div key={offering.id} className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-sm font-semibold text-gray-400">#{idx + 1}</span>
                <span className="text-sm">{offering.name}</span>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold">{(t.offeringMgmtBookings || '{count} bookings').replace('{count}', offering.booking_count)}</p>
                <p className="text-xs text-gray-500">{(t.offeringMgmtViews || '{count} views').replace('{count}', offering.view_count)}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className={`rounded-lg border p-6 ${
        theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
      }`}>
        <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <Award className="w-5 h-5" />
          {t.offeringMgmtTopPackages || 'Top Packages'}
        </h3>
        <div className="space-y-3">
          {statistics.top_packages.map((pkg, idx) => (
            <div key={pkg.id} className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-sm font-semibold text-gray-400">#{idx + 1}</span>
                <span className="text-sm">{pkg.name}</span>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold">{(t.offeringMgmtEnrollments || '{count} enrollments').replace('{count}', pkg.enrollment_count)}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  </div>
);

// Stat Card Component
const StatCard = ({ title, value, icon: Icon, color, theme }) => {
  const colors = {
    blue: 'bg-blue-500',
    purple: 'bg-purple-500',
    green: 'bg-green-500',
    emerald: 'bg-emerald-500',
    yellow: 'bg-yellow-500',
    orange: 'bg-orange-500'
  };

  return (
    <div className={`rounded-lg border p-6 ${
      theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
    }`}>
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-gray-500 mb-1">{title}</p>
          <p className="text-2xl font-bold">{value}</p>
        </div>
        <div className={`w-12 h-12 rounded-lg ${colors[color]} flex items-center justify-center`}>
          <Icon className="w-6 h-6 text-white" />
        </div>
      </div>
    </div>
  );
};

// Inline Form Modal Component (without overlay)
const InlineFormModal = ({ type, formData, setFormData, onSave, onClose, theme, categories, offerings, t = {} }) => {
  const typeLabels = {
    offering: t.offeringMgmtTypeOffering || 'Offering',
    package: t.offeringMgmtTypePackage || 'Package',
    category: t.offeringMgmtTypeCategory || 'Category',
    promotion: t.offeringMgmtTypePromotion || 'Promotion',
  };
  const typeLabel = typeLabels[type] || (type.charAt(0).toUpperCase() + type.slice(1));
  return (
    <div className={`rounded-xl shadow-lg border ${theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`}>
      <div className={`p-6 border-b ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'} flex justify-between items-center`}>
        <h2 className="text-xl font-bold">
          {formData.id
            ? (t.offeringMgmtEditType || 'Edit {type}').replace('{type}', typeLabel)
            : (t.offeringMgmtCreateType || 'Create {type}').replace('{type}', typeLabel)}
        </h2>
        <button onClick={onClose} className={`text-gray-400 hover:text-gray-600 p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-gray-700' : 'hover:bg-gray-100'}`}>
          <X className="w-6 h-6" />
        </button>
      </div>

      <div className="p-6 space-y-4 overflow-y-auto max-h-[70vh]">
        {type === 'offering' && (
          <OfferingForm formData={formData} setFormData={setFormData} categories={categories} theme={theme} t={t} />
        )}
        {type === 'package' && (
          <PackageForm formData={formData} setFormData={setFormData} categories={categories} offerings={offerings} theme={theme} t={t} />
        )}
        {type === 'category' && (
          <CategoryForm formData={formData} setFormData={setFormData} theme={theme} t={t} />
        )}
        {type === 'promotion' && (
          <PromotionForm formData={formData} setFormData={setFormData} theme={theme} t={t} />
        )}
      </div>

      <div className={`p-6 border-t ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'} flex justify-end gap-3`}>
        <button
          onClick={onClose}
          className={`px-4 py-2 border rounded-lg ${
            theme === 'dark'
              ? 'border-gray-700 text-gray-300 hover:bg-gray-700'
              : 'border-gray-300 text-gray-700 hover:bg-gray-50'
          }`}
        >
          {t.cancel || 'Cancel'}
        </button>
        <button
          onClick={onSave}
          className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600"
        >
          {t.save || 'Save'}
        </button>
      </div>
    </div>
  );
};


// Offering Form
const OfferingForm = ({ formData, setFormData, categories, theme, t = {} }) => (
  <>
    <InputField label={t.offeringMgmtServiceName || 'Service Name'} value={formData.name} onChange={(v) => setFormData({...formData, name: v})} theme={theme} required />
    <TextAreaField label={t.description || 'Description'} value={formData.description} onChange={(v) => setFormData({...formData, description: v})} theme={theme} />
    <SelectField label={t.offeringMgmtCategory || 'Category'} value={formData.category_id} onChange={(v) => setFormData({...formData, category_id: v})} options={categories.map(c => ({value: c.id, label: c.name}))} theme={theme} t={t} />
    <InputField label={t.durationMinutes || 'Duration (minutes)'} type="number" value={formData.duration_minutes} onChange={(v) => setFormData({...formData, duration_minutes: parseInt(v)})} theme={theme} />
    <CheckboxField label={t.active || 'Active'} checked={formData.is_active} onChange={(v) => setFormData({...formData, is_active: v})} theme={theme} />
    <CheckboxField label={t.featured || 'Featured'} checked={formData.is_featured} onChange={(v) => setFormData({...formData, is_featured: v})} theme={theme} />
    <CheckboxField label={t.availableOnline || 'Available Online'} checked={formData.available_online} onChange={(v) => setFormData({...formData, available_online: v})} theme={theme} />
  </>
);

// Package Form
const PackageForm = ({ formData, setFormData, categories, offerings, theme, t = {} }) => (
  <>
    <InputField label={t.offeringMgmtPackageName || 'Package Name'} value={formData.name} onChange={(v) => setFormData({...formData, name: v})} theme={theme} required />
    <TextAreaField label={t.description || 'Description'} value={formData.description} onChange={(v) => setFormData({...formData, description: v})} theme={theme} />
    <SelectField label={t.offeringMgmtCategory || 'Category'} value={formData.category_id} onChange={(v) => setFormData({...formData, category_id: v})} options={categories.map(c => ({value: c.id, label: c.name}))} theme={theme} t={t} />
    <InputField label={t.offeringMgmtBasePrice || 'Base Price'} type="number" step="0.01" value={formData.base_price} onChange={(v) => setFormData({...formData, base_price: parseFloat(v)})} theme={theme} required />
    <InputField label={t.offeringMgmtDiscountPercent || 'Discount %'} type="number" value={formData.discount_percentage} onChange={(v) => setFormData({...formData, discount_percentage: parseFloat(v)})} theme={theme} />
    <InputField label={t.offeringMgmtValidityDays || 'Validity (days)'} type="number" value={formData.validity_days} onChange={(v) => setFormData({...formData, validity_days: parseInt(v)})} theme={theme} />
    <CheckboxField label={t.active || 'Active'} checked={formData.is_active} onChange={(v) => setFormData({...formData, is_active: v})} theme={theme} />
    <CheckboxField label={t.featured || 'Featured'} checked={formData.is_featured} onChange={(v) => setFormData({...formData, is_featured: v})} theme={theme} />
  </>
);

// Category Form
const CategoryForm = ({ formData, setFormData, theme, t = {} }) => (
  <>
    <InputField label={t.offeringMgmtCategoryName || 'Category Name'} value={formData.name} onChange={(v) => setFormData({...formData, name: v})} theme={theme} required />
    <TextAreaField label={t.description || 'Description'} value={formData.description} onChange={(v) => setFormData({...formData, description: v})} theme={theme} />
    <InputField label={t.color || 'Color'} type="color" value={formData.color} onChange={(v) => setFormData({...formData, color: v})} theme={theme} />
    <InputField label={t.displayOrder || 'Display Order'} type="number" value={formData.display_order} onChange={(v) => setFormData({...formData, display_order: parseInt(v)})} theme={theme} />
    <CheckboxField label={t.active || 'Active'} checked={formData.is_active} onChange={(v) => setFormData({...formData, is_active: v})} theme={theme} />
  </>
);

// Promotion Form
const PromotionForm = ({ formData, setFormData, theme, t = {} }) => (
  <>
    <InputField label={t.offeringMgmtPromotionName || 'Promotion Name'} value={formData.name} onChange={(v) => setFormData({...formData, name: v})} theme={theme} required />
    <InputField label={t.offeringMgmtPromoCode || 'Promo Code'} value={formData.promo_code} onChange={(v) => setFormData({...formData, promo_code: v.toUpperCase()})} theme={theme} />
    <TextAreaField label={t.description || 'Description'} value={formData.description} onChange={(v) => setFormData({...formData, description: v})} theme={theme} />
    <SelectField
      label={t.discountType || 'Discount Type'}
      value={formData.discount_type}
      onChange={(v) => setFormData({...formData, discount_type: v})}
      options={[
        {value: 'percentage', label: t.offeringMgmtPercentage || 'Percentage'},
        {value: 'fixed_amount', label: t.offeringMgmtFixedAmount || 'Fixed Amount'}
      ]}
      theme={theme}
      t={t}
    />
    <InputField label={t.discountValue || 'Discount Value'} type="number" step="0.01" value={formData.discount_value} onChange={(v) => setFormData({...formData, discount_value: parseFloat(v)})} theme={theme} required />
    <CheckboxField label={t.active || 'Active'} checked={formData.is_active} onChange={(v) => setFormData({...formData, is_active: v})} theme={theme} />
  </>
);

// Form Field Components
const InputField = ({ label, value, onChange, type = 'text', theme, required, ...props }) => (
  <div>
    <label className="block text-sm font-medium mb-1">
      {label} {required && <span className="text-red-500">*</span>}
    </label>
    <input
      type={type}
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full px-3 py-2 border rounded-lg ${
        theme === 'dark'
          ? 'bg-gray-700 border-gray-600 text-white'
          : 'bg-white border-gray-300 text-gray-900'
      }`}
      required={required}
      {...props}
    />
  </div>
);

const TextAreaField = ({ label, value, onChange, theme }) => (
  <div>
    <label className="block text-sm font-medium mb-1">{label}</label>
    <textarea
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
      rows={3}
      className={`w-full px-3 py-2 border rounded-lg ${
        theme === 'dark'
          ? 'bg-gray-700 border-gray-600 text-white'
          : 'bg-white border-gray-300 text-gray-900'
      }`}
    />
  </div>
);

const SelectField = ({ label, value, onChange, options, theme, t = {} }) => (
  <div>
    <label className="block text-sm font-medium mb-1">{label}</label>
    <ThemedSelect
      theme={theme}
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{t.offeringMgmtSelect || 'Select...'}</option>
      {options.map(opt => (
        <option key={opt.value} value={opt.value}>{opt.label}</option>
      ))}
    </ThemedSelect>
  </div>
);

const CheckboxField = ({ label, checked, onChange, theme }) => (
  <div className="flex items-center justify-between">
    <label className={`text-sm font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
      {label}
    </label>
    <button
      role="switch" aria-checked={!!(checked)}
      type="button"
      onClick={() => onChange(!checked)}
      className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
    >
      {(checked) ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
    </button>
  </div>
);

// Offering Forms Panel — assign form templates that auto-trigger on order
const OfferingFormsPanel = ({ offering, linkedForms, availableTemplates, loading, onToggle, onClose, theme, t = {} }) => {
  const linkedIds = new Set(linkedForms.flatMap(f => [f.form_template_id, f.id].filter(Boolean)));

  return (
    <div className={`mb-6 rounded-xl shadow-lg border ${theme === 'dark' ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`}>
      <div className={`p-5 border-b flex justify-between items-start ${theme === 'dark' ? 'border-gray-700' : 'border-gray-200'}`}>
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-teal-500" />
            {(t.offeringMgmtTriggeredForms || 'Triggered Forms — {name}').replace('{name}', offering.name)}
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            {t.offeringMgmtTriggeredHelp || 'Selected forms will automatically be sent to the patient when they order this offering.'}
          </p>
        </div>
        <button
          onClick={onClose}
          className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-gray-700 text-gray-400' : 'hover:bg-gray-100 text-gray-500'}`}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-5">
        {loading ? (
          <div className="flex justify-center py-8">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-teal-500" />
          </div>
        ) : availableTemplates.length === 0 ? (
          <p className="text-sm text-gray-500 text-center py-8">
            {t.offeringMgmtNoTemplates || 'No form templates found. Create templates in the Form Management module first.'}
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {availableTemplates.map(template => {
              const templateKey = template.id || template.slug;
              const linked = linkedIds.has(templateKey) || linkedIds.has(template.slug);
              return (
                <button
                  key={templateKey}
                  onClick={() => onToggle(template)}
                  className={`flex items-start gap-3 p-4 rounded-lg border text-left transition-colors ${
                    linked
                      ? theme === 'dark'
                        ? 'bg-teal-900/40 border-teal-600 text-teal-300'
                        : 'bg-teal-50 border-teal-400 text-teal-800'
                      : theme === 'dark'
                      ? 'bg-gray-700 border-gray-600 hover:border-gray-500'
                      : 'bg-gray-50 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <div className={`mt-0.5 flex-shrink-0 w-5 h-5 rounded border-2 flex items-center justify-center ${
                    linked
                      ? 'bg-teal-500 border-teal-500'
                      : theme === 'dark' ? 'border-gray-500' : 'border-gray-300'
                  }`}>
                    {linked && <Check className="w-3 h-3 text-white" />}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{template.name}</p>
                    {template.specialty && (
                      <p className="text-xs text-gray-500 mt-0.5">{template.specialty}</p>
                    )}
                    {template.description && (
                      <p className="text-xs text-gray-400 mt-1 line-clamp-2">{template.description}</p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {!loading && linkedForms.length > 0 && (
          <p className="mt-4 text-xs text-gray-500">
            {linkedForms.length !== 1
              ? (t.offeringMgmtFormsTriggeredOther || '{count} forms will be triggered when a patient orders this offering.').replace('{count}', linkedForms.length)
              : (t.offeringMgmtFormsTriggeredOne || '{count} form will be triggered when a patient orders this offering.').replace('{count}', linkedForms.length)}
          </p>
        )}
      </div>
    </div>
  );
};

export default OfferingManagementView;
