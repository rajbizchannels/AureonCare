import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Eye, Edit, Trash2, CreditCard, Shield, FileCheck, DollarSign, Search, AlertCircle, TrendingUp, X, Receipt, FileText, Tag, Bell, ArrowRightLeft, Link2 } from 'lucide-react';
import { formatCurrency, formatDate } from '../utils/formatters';
import NewPaymentForm from '../components/forms/NewPaymentForm';
import NewClaimForm from '../components/forms/NewClaimForm';
import NewInsurancePayerForm from '../components/forms/NewInsurancePayerForm';
import NewPreapprovalForm from '../components/forms/NewPreapprovalForm';
import NewPaymentPostingForm from '../components/forms/NewPaymentPostingForm';
import NewDenialForm from '../components/forms/NewDenialForm';
import NewQuoteForm from '../components/forms/NewQuoteForm';
import NewInvoiceForm from '../components/forms/NewInvoiceForm';
import NewCouponForm from '../components/forms/NewCouponForm';
import NewBillingPaymentForm from '../components/forms/NewBillingPaymentForm';
import ConfirmationModal from '../components/modals/ConfirmationModal';
import { useAudit } from '../hooks/useAudit';
import ClaimCheckDialog from '../components/rcm/ClaimCheckDialog';
import { useShellTab } from '../hooks/useShellTab';
import { checkUpload, guidelineText, noteFor } from '../utils/uploadGuidelines';
import { useOptionalApp } from '../context/AppContext';

const RCMView = ({
  theme,
  activeTab: shellTab,
  onTabChange,
  claims,
  patients,
  setShowForm,
  setEditingItem,
  setCurrentView,
  setClaims,
  addNotification,
  api,
  setCurrentModule,
  tasks,
  setTasks,
  t = {},
  currency = 'USD',
  user = null,
}) => {
  const uploadLang = useOptionalApp()?.language || 'en';
  const [activeTab, setActiveTab, tabsInShell] = useShellTab(shellTab, onTabChange, 'claims');
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [showClaimForm, setShowClaimForm] = useState(false);
  const [showInsurancePayerForm, setShowInsurancePayerForm] = useState(false);
  const [showPreapprovalForm, setShowPreapprovalForm] = useState(false);
  // Claim check before submission (services/claimScrubber.js on the server, which also enforces it).
  const [claimCheck, setClaimCheck] = useState(null); // { claim, scrub, loading }
  const canOverrideScrub = ['admin', 'billing_manager'].includes(user && user.role);
  const startSubmit = async (claim) => {
    setClaimCheck({ claim, scrub: null, loading: true });
    try {
      const scrub = await api.scrubClaim(claim.id, { payerId: claim.payer_id });
      setClaimCheck({ claim, scrub, loading: false });
    } catch (err) {
      setClaimCheck(null);
      addNotification('error', err.message || (t.rcmClaimCheckFailed || 'The claim could not be checked'));
    }
  };
  const overrideAndSubmit = async (reason) => {
    const claim = claimCheck && claimCheck.claim;
    try {
      await api.overrideClaimScrub(claim.id, reason);
    } catch (err) {
      addNotification('error', err.message);
      return;
    }
    setClaimCheck(null);
    await submitNow(claim);
  };
  const submitNow = async (claim) => {
    try {
      // Try to submit to clearinghouse first
      try {
        const result = await api.submit837ToClearinghouse(claim.id);
        addNotification('success', result.message);
        // Refresh claims to update status
        const updatedClaims = await api.getClaims();
        setClaims(updatedClaims);
      } catch (submitError) {
        // If clearinghouse submission fails, offer to download
        setConfirmModal({
          isOpen: true,
          title: (t.rcmClearinghouseFailedTitle || 'Clearinghouse Submission Failed'),
          message: `${submitError.message}\n\n${t.rcmEdi837DownloadPrompt || 'Would you like to download the EDI 837 file instead?'}`,
          type: 'confirm',
          onConfirm: async () => {
            try {
              const result = await api.generate837File(claim.id);

              // Create a download link
              const blob = new Blob([result.ediContent], { type: 'text/plain' });
              const url = window.URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = result.fileName;
              document.body.appendChild(a);
              a.click();
              window.URL.revokeObjectURL(url);
              document.body.removeChild(a);

              addNotification('success', (t.rcmEdi837Downloaded || 'EDI 837 file downloaded successfully'));
            } catch (err) {
              addNotification('error', (t.rcmEdi837GenerateFailed || 'Failed to generate EDI 837 file'));
            }
            setConfirmModal({ ...confirmModal, isOpen: false });
          }
        });
      }
    } catch (error) {
      console.error('Error with EDI 837:', error);
      addNotification('error', error.message || (t.rcmEdi837ProcessFailed || 'Failed to process EDI 837'));
    }
  };

  const [showPaymentPostingForm, setShowPaymentPostingForm] = useState(false);
  const [showDenialForm, setShowDenialForm] = useState(false);
  const [editingPayer, setEditingPayer] = useState(null);
  const [viewingClaim, setViewingClaim] = useState(null);
  const [editingClaim, setEditingClaim] = useState(null);
  const [editingPayment, setEditingPayment] = useState(null);

  // Billing state
  const [billingSubTab, setBillingSubTab] = useState('quotes');
  const [billingQuotes, setBillingQuotes] = useState([]);
  const [billingInvoices, setBillingInvoices] = useState([]);
  const [billingCoupons, setBillingCoupons] = useState([]);
  const [billingPayments, setBillingPayments] = useState([]);
  const [showQuoteForm, setShowQuoteForm] = useState(false);
  const [showInvoiceForm, setShowInvoiceForm] = useState(false);
  const [showCouponForm, setShowCouponForm] = useState(false);
  const [showBillingPaymentForm, setShowBillingPaymentForm] = useState(false);
  const [editingQuote, setEditingQuote] = useState(null);
  const [editingInvoice, setEditingInvoice] = useState(null);
  const [editingCoupon, setEditingCoupon] = useState(null);
  const [editingBillingPayment, setEditingBillingPayment] = useState(null);
  const [quoteSearch, setQuoteSearch] = useState('');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [couponSearch, setCouponSearch] = useState('');
  const [billingPaymentSearch, setBillingPaymentSearch] = useState('');
  const [reminderSearch, setReminderSearch] = useState('');

  // Confirmation modal states
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: null,
    type: 'confirm'
  });

  // Data states
  const [preapprovals, setPreapprovals] = useState([]);
  const [payments, setPayments] = useState([]);
  const [paymentPostings, setPaymentPostings] = useState([]);
  const [denials, setDenials] = useState([]);
  const [insurancePayers, setInsurancePayers] = useState([]);
  const [, setLoading] = useState(true);

  // Search states
  const [claimSearch, setClaimSearch] = useState('');
  const [preapprovalSearch, setPreapprovalSearch] = useState('');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentPostingSearch, setPaymentPostingSearch] = useState('');
  const [denialSearch, setDenialSearch] = useState('');
  const [payerSearch, setPayerSearch] = useState('');

  const { logViewAccess } = useAudit();

  useEffect(() => {
    logViewAccess('RCMView', {
      module: 'RCM',
    });
  }, [logViewAccess]);

  // Close all forms when tab changes
  useEffect(() => {
    setShowClaimForm(false);
    setShowPreapprovalForm(false);
    setShowPaymentForm(false);
    setShowPaymentPostingForm(false);
    setShowDenialForm(false);
    setShowInsurancePayerForm(false);
    setShowQuoteForm(false);
    setShowInvoiceForm(false);
    setShowCouponForm(false);
    setShowBillingPaymentForm(false);
    setEditingPayer(null);
    setViewingClaim(null);
    setEditingClaim(null);
    setEditingPayment(null);
    setEditingQuote(null);
    setEditingInvoice(null);
    setEditingCoupon(null);
    setEditingBillingPayment(null);
  }, [activeTab]);

  // Close billing forms when billing sub-tab changes
  useEffect(() => {
    setShowQuoteForm(false);
    setShowInvoiceForm(false);
    setShowCouponForm(false);
    setShowBillingPaymentForm(false);
    setEditingQuote(null);
    setEditingInvoice(null);
    setEditingCoupon(null);
    setEditingBillingPayment(null);
  }, [billingSubTab]);

  // Fetch all RCM data
  const fetchRCMData = useCallback(async () => {
    setLoading(true);
    try {
      const [preapprovalsData, paymentsData, paymentPostingsData, denialsData, payersData, quotesData, invoicesData, couponsData, billingPaymentsData] = await Promise.all([
        api.getPreapprovals().catch(() => []),
        api.getPayments().catch(() => []),
        api.getPaymentPostings().catch(() => []),
        api.getDenials().catch(() => []),
        api.getInsurancePayers().catch(() => []),
        api.getBillingQuotes().catch(() => []),
        api.getBillingInvoices().catch(() => []),
        api.getBillingCoupons().catch(() => []),
        api.getBillingPayments().catch(() => [])
      ]);

      setPreapprovals(preapprovalsData || []);
      setPayments(paymentsData || []);
      setPaymentPostings(paymentPostingsData || []);
      setDenials(denialsData || []);
      setInsurancePayers(payersData || []);
      setBillingQuotes(quotesData || []);
      setBillingInvoices(invoicesData || []);
      setBillingCoupons(couponsData || []);
      setBillingPayments(billingPaymentsData || []);
    } catch (error) {
      console.error('Error fetching RCM data:', error);
      addNotification('error', (t.rcmLoadFailed || 'Failed to load RCM data'));
    } finally {
      setLoading(false);
    }
  }, [api, addNotification]);

  // Load on mount. Without this the module only ever populated as a side effect
  // of saving something, so opening Pre-Authorizations, Denials, Payment
  // Postings, Quotes & Invoices or Insurance Payers showed an empty list on a
  // fresh visit — including the payer dropdowns those forms depend on.
  useEffect(() => {
    fetchRCMData();
  }, [fetchRCMData]);

  // Filter functions
  const filteredClaims = claims.filter(claim => {
    if (!claimSearch) return true;
    const searchLower = claimSearch.toLowerCase();
    const patient = patients.find(p => p.id === claim.patient_id);
    const patientName = patient ? `${patient.first_name || ''} ${patient.last_name || ''}`.toLowerCase() : '';
    return (
      claim.claim_number?.toLowerCase().includes(searchLower) ||
      patientName.includes(searchLower) ||
      claim.payer?.toLowerCase().includes(searchLower) ||
      claim.status?.toLowerCase().includes(searchLower)
    );
  });

  const filteredPreapprovals = preapprovals.filter(pa => {
    if (!preapprovalSearch) return true;
    const searchLower = preapprovalSearch.toLowerCase();
    return (
      pa.preapproval_number?.toLowerCase().includes(searchLower) ||
      pa.patient_name?.toLowerCase().includes(searchLower) ||
      pa.requested_service?.toLowerCase().includes(searchLower) ||
      pa.status?.toLowerCase().includes(searchLower)
    );
  });

  const filteredPayments = payments.filter(payment => {
    if (!paymentSearch) return true;
    const searchLower = paymentSearch.toLowerCase();
    const patient = patients.find(p => p.id === payment.patient_id);
    const patientName = patient ? `${patient.first_name || ''} ${patient.last_name || ''}`.toLowerCase() : '';
    return (
      patientName.includes(searchLower) ||
      payment.payment_method?.toLowerCase().includes(searchLower) ||
      payment.status?.toLowerCase().includes(searchLower)
    );
  });

  const filteredInsurancePayers = insurancePayers.filter(payer => {
    if (!payerSearch) return true;
    const searchLower = payerSearch.toLowerCase();
    return (
      payer.name?.toLowerCase().includes(searchLower) ||
      payer.payer_id?.toLowerCase().includes(searchLower) ||
      payer.payer_type?.toLowerCase().includes(searchLower)
    );
  });

  const filteredPaymentPostings = paymentPostings.filter(posting => {
    if (!paymentPostingSearch) return true;
    const searchLower = paymentPostingSearch.toLowerCase();
    return (
      posting.posting_number?.toLowerCase().includes(searchLower) ||
      posting.patient_name?.toLowerCase().includes(searchLower) ||
      posting.claim_number?.toLowerCase().includes(searchLower) ||
      posting.insurance_payer_name?.toLowerCase().includes(searchLower) ||
      posting.status?.toLowerCase().includes(searchLower)
    );
  });

  const filteredDenials = denials.filter(denial => {
    if (!denialSearch) return true;
    const searchLower = denialSearch.toLowerCase();
    return (
      denial.denial_number?.toLowerCase().includes(searchLower) ||
      denial.patient_name?.toLowerCase().includes(searchLower) ||
      denial.claim_number?.toLowerCase().includes(searchLower) ||
      denial.insurance_payer_name?.toLowerCase().includes(searchLower) ||
      denial.denial_category?.toLowerCase().includes(searchLower) ||
      denial.status?.toLowerCase().includes(searchLower) ||
      denial.appeal_status?.toLowerCase().includes(searchLower)
    );
  });

  // Status / priority values come from the API in English; show them in the user's language.
  const ENUM_LABELS = {
    draft: t.draft || 'Draft', sent: t.sent || 'Sent', accepted: t.rcmStatusAccepted || 'Accepted', declined: t.rcmStatusDeclined || 'Declined', expired: t.rcmStatusExpired || 'Expired', converted: t.rcmStatusConverted || 'Converted',
    paid: t.paid || 'Paid', 'partially paid': t.rcmStatusPartiallyPaid || 'Partially Paid', overdue: t.rcmStatusOverdue || 'Overdue', cancelled: t.cancelled || 'Cancelled', refunded: t.rcmStatusRefunded || 'Refunded',
    approved: t.rcmStatusApproved || 'Approved', submitted: t.rcmStatusSubmitted || 'Submitted', pending: t.pending || 'Pending', denied: t.rcmStatusDenied || 'Denied', completed: t.completed || 'Completed',
    failed: t.failed || 'Failed', 'partially refunded': t.rcmStatusPartiallyRefunded || 'Partially Refunded', posted: t.posted || 'Posted', reversed: t.reversed || 'Reversed',
    voided: t.rcmStatusVoided || 'Voided', void: t.rcmStatusVoid || 'Void', 'in progress': t.inProgress || 'In Progress', open: t.rcmStatusOpen || 'Open', closed: t.rcmStatusClosed || 'Closed', active: t.active || 'Active',
    inactive: t.inactive || 'Inactive', rejected: t.rcmStatusRejected || 'Rejected', partial: t.rcmStatusPartial || 'Partial', disputed: t.disputed || 'Disputed', viewed: t.rcmStatusViewed || 'Viewed',
    issued: t.rcmStatusIssued || 'Issued', 'written off': t.rcmStatusWrittenOff || 'Written Off', collections: t.rcmStatusCollections || 'Collections', acknowledged: t.rcmStatusAcknowledged || 'Acknowledged', 'under review': t.rcmStatusUnderReview || 'Under Review', appealing: t.rcmStatusAppealing || 'Appealing', resolved: t.rcmStatusResolved || 'Resolved',
    low: t.low || 'Low', medium: t.medium || 'Medium', high: t.high || 'High', urgent: t.rcmPriorityUrgent || 'Urgent', normal: t.rcmPriorityNormal || 'Normal',
  };
  const enumLabel = (v) => {
    if (typeof v !== 'string') return v;
    return ENUM_LABELS[v.toLowerCase().replace(/_/g, ' ')] || v.replace('_', ' ');
  };
  const CATEGORY_LABELS = {
    'Medical Necessity': t.denialFormCatMedicalNecessity || 'Medical Necessity',
    'Prior Authorization Required': t.priorAuthorizationRequired || 'Prior Authorization Required',
    'Timely Filing': t.denialFormCatTimelyFiling || 'Timely Filing',
    'Coordination of Benefits': t.denialFormCatCoordination || 'Coordination of Benefits',
    'Duplicate Claim': t.denialFormCatDuplicate || 'Duplicate Claim',
    'Invalid/Missing Information': t.denialFormCatInvalid || 'Invalid/Missing Information',
    'Non-Covered Service': t.denialFormCatNonCovered || 'Non-Covered Service',
    'Patient Eligibility': t.denialFormCatEligibility || 'Patient Eligibility',
    'Coding Error': t.denialFormCatCoding || 'Coding Error',
    'Other': t.other || 'Other',
  };

  const renderClaims = () => (
    <div>
      {/* Search */}
      <div className="mb-4">
        <div className="relative">
          <Search className={`absolute left-3 top-3 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input
            type="text"
            value={claimSearch}
            onChange={(e) => setClaimSearch(e.target.value)}
            placeholder={t.rcmSearchClaims || 'Search claims by claim #, patient, payer, or status...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${
              theme === 'dark'
                ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400'
                : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
            } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
          />
        </div>
      </div>

      {/* Inline New Claim Form - Between Search and List */}
      {showClaimForm && (
        <div className={`mb-4 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewClaimForm
            theme={theme}
            api={api}
            patients={patients}
            claims={claims}
            onClose={() => setShowClaimForm(false)}
            onSuccess={(newClaim) => {
              setShowClaimForm(false);
              setClaims([...claims, newClaim]);
              addNotification('success', t.claimCreated || 'Claim Created');
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {/* Claims Table */}
      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmClaimNumber || 'Claim #'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.patient || 'Patient'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.amount || 'Amount'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmPayer || 'Payer'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.date || 'Date'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.status || 'Status'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {filteredClaims.length === 0 ? (
                <tr>
                  <td colSpan="7" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                    {claimSearch ? (t.rcmNoClaimsFound || 'No claims found matching your search') : (t.rcmNoClaimsYet || 'No claims yet')}
                  </td>
                </tr>
              ) : (
                filteredClaims.map((claim, idx) => {
                  const patient = patients.find(p => p.id === claim.patient_id);
                  const patientName = patient ? `${patient.first_name || ''} ${patient.last_name || ''}`.trim() : (t.unknownPatient || 'Unknown Patient');

                  return (
                    <tr key={claim.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                      <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{claim.claim_number || (t.notApplicable || 'N/A')}</td>
                      <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{patientName}</td>
                      <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatCurrency(claim.amount, currency)}</td>
                      <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{claim.payer}</td>
                      <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatDate(claim.service_date || claim.serviceDate || claim.date)}</td>
                      <td className="px-6 py-4">
                        <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                          claim.status === 'Approved' ? 'bg-green-500/20 text-green-400' :
                          claim.status === 'Submitted' ? 'bg-blue-500/20 text-blue-400' :
                          'bg-yellow-500/20 text-yellow-400'
                        }`}>
                          {enumLabel(claim.status)}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex gap-2">
                          <button
                            onClick={() => {
                              setViewingClaim(viewingClaim?.id === claim.id ? null : claim);
                              setShowClaimForm(false);
                            }}
                            className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                            title={t.view || 'View'}
                          >
                            <Eye className={`w-4 h-4 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
                          </button>
                          <button
                            onClick={() => {
                              setEditingClaim(claim);
                              setShowClaimForm(true);
                              setViewingClaim(null);
                            }}
                            className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                            title={t.edit || 'Edit'}
                          >
                            <Edit className={`w-4 h-4 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
                          </button>
                          <button
                            onClick={() => startSubmit(claim)}
                            className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                            title={t.rcmCheckAndSubmit || 'Check and submit (EDI 837)'}
                          >
                            <svg className={`w-4 h-4 ${theme === 'dark' ? 'text-blue-400' : 'text-blue-600'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                            </svg>
                          </button>
                          <button
                            onClick={() => {
                              setConfirmModal({
                                isOpen: true,
                                title: (t.rcmDeleteClaim || 'Delete Claim'),
                                message: (t.rcmDeleteClaimConfirm || 'Are you sure you want to delete this claim? This action cannot be undone.'),
                                type: 'danger',
                                onConfirm: async () => {
                                  try {
                                    await api.deleteClaim(claim.id);
                                    setClaims(prev => prev.filter(c => c.id !== claim.id));
                                    await addNotification('alert', (t.rcmClaimDeleted || 'Claim deleted successfully'));
                                  } catch (err) {
                                    console.error('Error deleting claim:', err);
                                    addNotification('error', (t.rcmDeleteClaimFailed || 'Failed to delete claim'));
                                  }
                                  setConfirmModal({ ...confirmModal, isOpen: false });
                                }
                              });
                            }}
                            className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                            title={t.delete || 'Delete'}
                          >
                            <Trash2 className="w-4 h-4 text-red-400" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  const renderPreapprovals = () => (
    <div>
      {/* Search */}
      <div className="mb-4">
        <div className="relative">
          <Search className={`absolute left-3 top-3 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input
            type="text"
            value={preapprovalSearch}
            onChange={(e) => setPreapprovalSearch(e.target.value)}
            placeholder={t.rcmSearchPreauths || 'Search pre-authorizations by number, patient, service, or status...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${
              theme === 'dark'
                ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400'
                : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
            } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
          />
        </div>
      </div>

      {/* Inline Pre-Authorization Form - Between Search and List */}
      {/* Tab-guarded like every other inline form here: without it the request
          form stayed on screen after switching to another tab. */}
      {activeTab === 'preapprovals' && showPreapprovalForm && (
        <div className={`mb-4 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewPreapprovalForm
            theme={theme}
            api={api}
            patients={patients}
            onClose={() => setShowPreapprovalForm(false)}
            onSuccess={(newPreapproval) => {
              setShowPreapprovalForm(false);
              setPreapprovals([...preapprovals, newPreapproval]);
              addNotification('success', t.preauthorizationCreated || 'Pre-authorization created');
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {/* PreAuthorizations Table */}
      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmPaNumber || 'PA Number'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.patient || 'Patient'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.service || 'Service'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmPayer || 'Payer'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.date || 'Date'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.status || 'Status'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {filteredPreapprovals.length === 0 ? (
                <tr>
                  <td colSpan="7" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                    {preapprovalSearch ? (t.rcmNoPreauthsFound || 'No pre-authorizations found matching your search') : (t.rcmNoPreauthsYet || 'No pre-authorizations yet')}
                  </td>
                </tr>
              ) : (
                filteredPreapprovals.map((pa, idx) => (
                  <tr key={pa.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                    <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{pa.preapproval_number}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{pa.patient_name || (t.notApplicable || 'N/A')}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{pa.requested_service}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{pa.insurance_payer_name || (t.notApplicable || 'N/A')}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatDate(pa.created_at)}</td>
                    <td className="px-6 py-4">
                      <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                        pa.status === 'Approved' ? 'bg-green-500/20 text-green-400' :
                        pa.status === 'Submitted' ? 'bg-blue-500/20 text-blue-400' :
                        pa.status === 'Denied' ? 'bg-red-500/20 text-red-400' :
                        'bg-yellow-500/20 text-yellow-400'
                      }`}>
                        {enumLabel(pa.status)}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex gap-2">
                        <button
                          onClick={() => {
                            setConfirmModal({
                              isOpen: true,
                              title: (t.rcmDeletePreauth || 'Delete Pre-Authorization'),
                              message: (t.rcmDeletePreauthConfirm || 'Are you sure you want to delete this pre-authorization? This action cannot be undone.'),
                              type: 'danger',
                              onConfirm: async () => {
                                try {
                                  await api.deletePreapproval(pa.id);
                                  setPreapprovals(prev => prev.filter(p => p.id !== pa.id));
                                  await addNotification('success', (t.rcmPreauthDeleted || 'Pre-authorization deleted successfully'));
                                } catch (err) {
                                  console.error('Error deleting pre-authorization:', err);
                                  addNotification('error', (t.rcmDeletePreauthFailed || 'Failed to delete pre-authorization'));
                                }
                                setConfirmModal({ ...confirmModal, isOpen: false });
                              }
                            });
                          }}
                          className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                          title={t.delete || 'Delete'}
                        >
                          <Trash2 className="w-4 h-4 text-red-400" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  const renderPayments = () => (
    <div>
      {/* Search */}
      <div className="mb-4">
        <div className="relative">
          <Search className={`absolute left-3 top-3 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input
            type="text"
            value={paymentSearch}
            onChange={(e) => setPaymentSearch(e.target.value)}
            placeholder={t.rcmSearchPayments || 'Search payments by patient, payment method, or status...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${
              theme === 'dark'
                ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400'
                : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
            } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
          />
        </div>
      </div>

      {/* Inline Payment Form - Between Search and List */}
      {showPaymentForm && (
        <div className={`mb-4 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewPaymentForm
            theme={theme}
            api={api}
            patients={patients}
            claims={claims}
            onClose={() => setShowPaymentForm(false)}
            onSuccess={(newPayment) => {
              setShowPaymentForm(false);
              setPayments([...payments, newPayment]);
              addNotification('success', t.paymentRecordedSuccessfully || 'Payment recorded successfully');
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {/* Payments Table */}
      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.patient || 'Patient'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.amount || 'Amount'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.method || 'Method'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.date || 'Date'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.status || 'Status'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {filteredPayments.length === 0 ? (
                <tr>
                  <td colSpan="6" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                    {paymentSearch ? (t.noPaymentsFound || 'No payments found matching your search') : (t.rcmNoPaymentsYet || 'No payments yet')}
                  </td>
                </tr>
              ) : (
                filteredPayments.map((payment, idx) => {
                  const patient = patients.find(p => p.id === payment.patient_id);
                  const patientName = patient ? `${patient.first_name || ''} ${patient.last_name || ''}`.trim() : (t.unknownPatient || 'Unknown Patient');

                  return (
                    <tr key={payment.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                      <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{patientName}</td>
                      <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{formatCurrency(payment.amount, currency)}</td>
                      <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{payment.payment_method || (t.notApplicable || 'N/A')}</td>
                      <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatDate(payment.payment_date)}</td>
                      <td className="px-6 py-4">
                        <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                          payment.status === 'completed' ? 'bg-green-500/20 text-green-400' :
                          payment.status === 'pending' ? 'bg-yellow-500/20 text-yellow-400' :
                          'bg-red-500/20 text-red-400'
                        }`}>
                          {enumLabel(payment.status)}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex gap-2">
                          <button
                            onClick={() => {
                              setEditingPayment(payment);
                              setShowPaymentForm(true);
                            }}
                            className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                            title={t.edit || 'Edit'}
                          >
                            <Edit className={`w-4 h-4 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
                          </button>
                          <button
                            onClick={() => {
                              setConfirmModal({
                                isOpen: true,
                                title: (t.deletePayment || 'Delete Payment'),
                                message: (t.confirmDeletePayment || 'Are you sure you want to delete this payment? This action cannot be undone.'),
                                type: 'danger',
                                onConfirm: async () => {
                                  try {
                                    await api.deletePayment(payment.id);
                                    setPayments(prev => prev.filter(p => p.id !== payment.id));
                                    await addNotification('success', (t.paymentDeleted || 'Payment deleted successfully'));
                                  } catch (err) {
                                    console.error('Error deleting payment:', err);
                                    addNotification('error', (t.failedToDeletePayment || 'Failed to delete payment'));
                                  }
                                  setConfirmModal({ ...confirmModal, isOpen: false });
                                }
                              });
                            }}
                            className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                            title={t.delete || 'Delete'}
                          >
                            <Trash2 className="w-4 h-4 text-red-400" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  const renderInsurancePayers = () => (
    <div>
      {/* Search */}
      <div className="mb-4">
        <div className="relative">
          <Search className={`absolute left-3 top-3 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input
            type="text"
            value={payerSearch}
            onChange={(e) => setPayerSearch(e.target.value)}
            placeholder={t.rcmSearchPayers || 'Search payers by name, payer ID, or type...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${
              theme === 'dark'
                ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400'
                : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
            } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
          />
        </div>
      </div>

      {/* Inline Insurance Payer Form - Between Search and List */}
      {showInsurancePayerForm && (
        <div className={`mb-4 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewInsurancePayerForm
            theme={theme}
            api={api}
            editPayer={editingPayer}
            onClose={() => {
              setShowInsurancePayerForm(false);
              setEditingPayer(null);
            }}
            onSuccess={(savedPayer) => {
              setShowInsurancePayerForm(false);
              if (editingPayer) {
                // Update existing payer in list
                setInsurancePayers(insurancePayers.map(p => p.id === savedPayer.id ? savedPayer : p));
                addNotification('success', t.insurancePayerUpdated || 'Insurance payer updated successfully');
              } else {
                // Add new payer to list
                setInsurancePayers([...insurancePayers, savedPayer]);
                addNotification('success', t.insurancePayerAdded || 'Insurance payer added successfully');
              }
              setEditingPayer(null);
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {/* Insurance Payers Table */}
      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.payerName || 'Payer Name'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.payerId || 'Payer ID'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.type || 'Type'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.invContact || 'Contact'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmPriorAuth || 'Prior Auth'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {filteredInsurancePayers.length === 0 ? (
                <tr>
                  <td colSpan="6" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                    {payerSearch ? (t.rcmNoPayersFound || 'No insurance payers found matching your search') : (t.rcmNoPayersYet || 'No insurance payers yet')}
                  </td>
                </tr>
              ) : (
                filteredInsurancePayers.map((payer, idx) => (
                  <tr key={payer.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                    <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{payer.name}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{payer.payer_id}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{payer.payer_type || (t.notApplicable || 'N/A')}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{payer.phone || (t.notApplicable || 'N/A')}</td>
                    <td className="px-6 py-4">
                      <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                        payer.prior_authorization_required ? 'bg-blue-500/20 text-blue-400' : 'bg-gray-500/20 text-gray-400'
                      }`}>
                        {payer.prior_authorization_required ? (t.rcmRequired || 'Required') : (t.rcmNotRequired || 'Not Required')}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex gap-2">
                        <button
                          onClick={() => {
                            setEditingPayer(payer);
                            setShowInsurancePayerForm(true);
                          }}
                          className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                          title={t.edit || 'Edit'}
                        >
                          <Edit className={`w-4 h-4 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
                        </button>
                        <button
                          onClick={() => {
                            setConfirmModal({
                              isOpen: true,
                              title: (t.rcmDeletePayer || 'Delete Insurance Payer'),
                              message: (t.rcmDeletePayerConfirm || 'Are you sure you want to delete this insurance payer? This action cannot be undone.'),
                              type: 'danger',
                              onConfirm: async () => {
                                try {
                                  await api.deleteInsurancePayer(payer.id);
                                  setInsurancePayers(prev => prev.filter(p => p.id !== payer.id));
                                  await addNotification('success', (t.rcmPayerDeleted || 'Insurance payer deleted successfully'));
                                } catch (err) {
                                  console.error('Error deleting payer:', err);
                                  addNotification('error', (t.rcmDeletePayerFailed || 'Failed to delete insurance payer'));
                                }
                                setConfirmModal({ ...confirmModal, isOpen: false });
                              }
                            });
                          }}
                          className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                          title={t.delete || 'Delete'}
                        >
                          <Trash2 className="w-4 h-4 text-red-400" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  const renderPaymentPostings = () => (
    <div>
      {/* Upload EDI 835 Button */}
      <div className="mb-4 flex gap-2">
        <label className={`flex items-center gap-2 px-4 py-2 rounded-lg border-2 border-dashed cursor-pointer transition-colors ${
          theme === 'dark'
            ? 'border-emerald-500/50 hover:border-emerald-500 hover:bg-emerald-500/10'
            : 'border-emerald-500 hover:bg-emerald-50'
        }`}>
          <input
            type="file"
            accept=".txt,.edi,.835,.x12"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files[0];
              e.target.value = '';
              if (!file) return;
              const verdict = await checkUpload('edi835', file, uploadLang);
              if (verdict.error) { addNotification('alert', verdict.error); return; }

              try {
                addNotification('info', (t.rcmUploading835 || 'Uploading and processing EDI 835 file...'));
                const result = await api.upload835File(file);

                addNotification('success', result.message);
                fetchRCMData(); // Refresh data
              } catch (error) {
                console.error('Error uploading 835 file:', error);
                addNotification('error', error.message || (t.rcmUpload835Failed || 'Failed to upload 835 file'));
              }

              // Reset file input
              e.target.value = '';
            }}
          />
          <svg className="w-5 h-5 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
          </svg>
          <span className={`font-medium ${theme === 'dark' ? 'text-emerald-400' : 'text-emerald-600'}`}>
            {t.rcmUpload835 || 'Upload EDI 835 (ERA)'}
          </span>
        </label>

        <div className={`flex-1 relative`}>
          <Search className={`absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input
            type="text"
            value={paymentPostingSearch}
            onChange={(e) => setPaymentPostingSearch(e.target.value)}
            placeholder={t.rcmSearchPostings || 'Search payment postings by posting #, patient, claim, or payer...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${
              theme === 'dark'
                ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400'
                : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
            } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
          />
        </div>
      </div>
      <p className={`-mt-2 mb-4 text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{guidelineText('edi835', uploadLang)} — {noteFor('edi835', uploadLang)}</p>

      {/* Payment Postings Table */}
      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmPostingNumber || 'Posting #'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.patient || 'Patient'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmClaimNumber || 'Claim #'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmPayer || 'Payer'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmPaymentAmount || 'Payment Amount'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmPostingDate || 'Posting Date'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.status || 'Status'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {filteredPaymentPostings.length === 0 ? (
                <tr>
                  <td colSpan="8" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                    {paymentPostingSearch ? (t.rcmNoPostingsFound || 'No payment postings found matching your search') : (t.rcmNoPostingsYet || 'No payment postings yet')}
                  </td>
                </tr>
              ) : (
                filteredPaymentPostings.map((posting, idx) => (
                  <tr key={posting.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                    <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{posting.posting_number}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{posting.patient_name}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{posting.claim_number || (t.notApplicable || 'N/A')}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{posting.insurance_payer_name || (t.notApplicable || 'N/A')}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatCurrency(posting.payment_amount, currency)}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatDate(posting.posting_date)}</td>
                    <td className="px-6 py-4">
                      <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                        posting.status === 'posted' ? 'bg-green-500/20 text-green-400' :
                        posting.status === 'pending' ? 'bg-yellow-500/20 text-yellow-400' :
                        posting.status === 'reversed' ? 'bg-red-500/20 text-red-400' :
                        'bg-gray-500/20 text-gray-400'
                      }`}>
                        {enumLabel(posting.status)}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex gap-2">
                        <button
                          onClick={async () => {
                            try {
                              const result = await api.generate835File(posting.id);

                              if (result.downloadRequired || !result.clearinghouseEnabled) {
                                // Download the file
                                const blob = new Blob([result.ediContent], { type: 'text/plain' });
                                const url = window.URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = result.fileName;
                                document.body.appendChild(a);
                                a.click();
                                window.URL.revokeObjectURL(url);
                                document.body.removeChild(a);

                                addNotification('success', (t.rcmEdi835Downloaded || 'EDI 835 file downloaded successfully'));
                              } else {
                                addNotification('success', result.message);
                              }
                            } catch (error) {
                              console.error('Error generating EDI 835:', error);
                              addNotification('error', error.message || (t.rcmEdi835GenerateFailed || 'Failed to generate EDI 835 file'));
                            }
                          }}
                          className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                          title={t.rcmDownloadEdi835 || 'Download EDI 835'}
                        >
                          <svg className={`w-4 h-4 ${theme === 'dark' ? 'text-emerald-400' : 'text-emerald-600'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M9 19l3 3m0 0l3-3m-3 3V10" />
                          </svg>
                        </button>
                        <button
                          onClick={() => {
                            setConfirmModal({
                              isOpen: true,
                              title: (t.rcmDeletePosting || 'Delete Payment Posting'),
                              message: (t.rcmDeletePostingConfirm || 'Are you sure you want to delete this payment posting? This action cannot be undone.'),
                              type: 'danger',
                              onConfirm: async () => {
                                try {
                                  await api.deletePaymentPosting(posting.id);
                                  setPaymentPostings(prev => prev.filter(p => p.id !== posting.id));
                                  addNotification('success', (t.rcmPostingDeleted || 'Payment posting deleted successfully'));
                                } catch (err) {
                                  console.error('Error deleting posting:', err);
                                  addNotification('error', (t.rcmDeletePostingFailed || 'Failed to delete payment posting'));
                                }
                                setConfirmModal({ ...confirmModal, isOpen: false });
                              }
                            });
                          }}
                          className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                          title={t.delete || 'Delete'}
                        >
                          <Trash2 className="w-4 h-4 text-red-400" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  const renderDenials = () => (
    <div>
      {/* Search */}
      <div className="mb-4">
        <div className="relative">
          <Search className={`absolute left-3 top-3 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input
            type="text"
            value={denialSearch}
            onChange={(e) => setDenialSearch(e.target.value)}
            placeholder={t.rcmSearchDenials || 'Search denials by denial #, patient, claim, category, or status...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${
              theme === 'dark'
                ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400'
                : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
            } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
          />
        </div>
      </div>

      {/* Denials Table */}
      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmDenialNumber || 'Denial #'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.patient || 'Patient'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmClaimNumber || 'Claim #'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.invCategory || 'Category'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.amount || 'Amount'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.rcmAppealDeadline || 'Appeal Deadline'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.priority || 'Priority'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.status || 'Status'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {filteredDenials.length === 0 ? (
                <tr>
                  <td colSpan="9" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                    {denialSearch ? (t.rcmNoDenialsFound || 'No denials found matching your search') : (t.rcmNoDenialsYet || 'No denials yet')}
                  </td>
                </tr>
              ) : (
                filteredDenials.map((denial, idx) => (
                  <tr key={denial.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                    <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{denial.denial_number}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{denial.patient_name}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{denial.claim_number || (t.notApplicable || 'N/A')}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{CATEGORY_LABELS[denial.denial_category] || denial.denial_category}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatCurrency(denial.denial_amount, currency)}</td>
                    <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatDate(denial.appeal_deadline)}</td>
                    <td className="px-6 py-4">
                      <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                        denial.priority === 'urgent' ? 'bg-red-500/20 text-red-400' :
                        denial.priority === 'high' ? 'bg-orange-500/20 text-orange-400' :
                        denial.priority === 'medium' ? 'bg-yellow-500/20 text-yellow-400' :
                        'bg-gray-500/20 text-gray-400'
                      }`}>
                        {enumLabel(denial.priority)}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                        denial.status === 'open' ? 'bg-red-500/20 text-red-400' :
                        denial.status === 'under_review' ? 'bg-yellow-500/20 text-yellow-400' :
                        denial.status === 'appealing' ? 'bg-blue-500/20 text-blue-400' :
                        denial.status === 'resolved' ? 'bg-green-500/20 text-green-400' :
                        'bg-gray-500/20 text-gray-400'
                      }`}>
                        {enumLabel(denial.status)}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex gap-2">
                        <button
                          onClick={() => {
                            setConfirmModal({
                              isOpen: true,
                              title: (t.rcmDeleteDenial || 'Delete Denial'),
                              message: (t.rcmDeleteDenialConfirm || 'Are you sure you want to delete this denial? This action cannot be undone.'),
                              type: 'danger',
                              onConfirm: async () => {
                                try {
                                  await api.deleteDenial(denial.id);
                                  setDenials(prev => prev.filter(d => d.id !== denial.id));
                                  addNotification('success', (t.rcmDenialDeleted || 'Denial deleted successfully'));
                                } catch (err) {
                                  console.error('Error deleting denial:', err);
                                  addNotification('error', (t.rcmDeleteDenialFailed || 'Failed to delete denial'));
                                }
                                setConfirmModal({ ...confirmModal, isOpen: false });
                              }
                            });
                          }}
                          className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
                          title={t.delete || 'Delete'}
                        >
                          <Trash2 className="w-4 h-4 text-red-400" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  // Billing filter functions
  const filteredBillingQuotes = billingQuotes.filter(q => {
    if (!quoteSearch) return true;
    const s = quoteSearch.toLowerCase();
    return (
      q.quoteNumber?.toLowerCase().includes(s) ||
      q.patientName?.toLowerCase().includes(s) ||
      q.status?.toLowerCase().includes(s)
    );
  });

  const filteredBillingInvoices = billingInvoices.filter(i => {
    if (!invoiceSearch) return true;
    const s = invoiceSearch.toLowerCase();
    return (
      i.invoiceNumber?.toLowerCase().includes(s) ||
      i.patientName?.toLowerCase().includes(s) ||
      i.status?.toLowerCase().includes(s)
    );
  });

  const filteredBillingCoupons = billingCoupons.filter(c => {
    if (!couponSearch) return true;
    const s = couponSearch.toLowerCase();
    return (
      c.code?.toLowerCase().includes(s) ||
      c.name?.toLowerCase().includes(s) ||
      c.discountType?.toLowerCase().includes(s)
    );
  });

  const filteredBillingPayments = billingPayments.filter(p => {
    if (!billingPaymentSearch) return true;
    const s = billingPaymentSearch.toLowerCase();
    return (
      p.paymentNumber?.toLowerCase().includes(s) ||
      p.patientName?.toLowerCase().includes(s) ||
      p.invoiceNumber?.toLowerCase().includes(s) ||
      p.paymentMethod?.toLowerCase().includes(s) ||
      p.status?.toLowerCase().includes(s)
    );
  });

  // Filter tasks that are billing reminders
  const billingReminderTasks = (tasks || []).filter(task => {
    const title = (task.title || '').toLowerCase();
    if (!reminderSearch) return title.includes('payment reminder') || title.includes('invoice reminder') || title.includes('billing reminder');
    const s = reminderSearch.toLowerCase();
    return (title.includes('payment reminder') || title.includes('invoice reminder') || title.includes('billing reminder')) && (
      task.title?.toLowerCase().includes(s) ||
      task.status?.toLowerCase().includes(s) ||
      task.priority?.toLowerCase().includes(s)
    );
  });

  const statusBadge = (status) => {
    const colors = {
      draft: 'bg-gray-500/20 text-gray-400',
      sent: 'bg-blue-500/20 text-blue-400',
      accepted: 'bg-green-500/20 text-green-400',
      declined: 'bg-red-500/20 text-red-400',
      expired: 'bg-orange-500/20 text-orange-400',
      converted: 'bg-purple-500/20 text-purple-400',
      paid: 'bg-green-500/20 text-green-400',
      partially_paid: 'bg-yellow-500/20 text-yellow-400',
      overdue: 'bg-red-500/20 text-red-400',
      cancelled: 'bg-gray-500/20 text-gray-400',
      refunded: 'bg-orange-500/20 text-orange-400',
      completed: 'bg-green-500/20 text-green-400',
      pending: 'bg-yellow-500/20 text-yellow-400',
      failed: 'bg-red-500/20 text-red-400',
    };
    return colors[status] || 'bg-gray-500/20 text-gray-400';
  };

  const renderBillingQuotes = () => (
    <div>
      <div className="mb-4">
        <div className="relative">
          <Search className={`absolute left-3 top-3 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input type="text" value={quoteSearch} onChange={(e) => setQuoteSearch(e.target.value)}
            placeholder={t.searchQuotes || 'Search quotes by number, patient, or status...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'} focus:ring-2 focus:ring-blue-500 focus:border-transparent`} />
        </div>
      </div>

      {showQuoteForm && (
        <div className={`mb-4 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewQuoteForm theme={theme} api={api} patients={patients} editingQuote={editingQuote}
            onClose={() => { setShowQuoteForm(false); setEditingQuote(null); }}
            onSuccess={(quote) => {
              setShowQuoteForm(false);
              if (editingQuote) {
                setBillingQuotes(billingQuotes.map(q => q.id === quote.id ? quote : q));
                addNotification('success', (t.quoteUpdated || 'Quote updated successfully'));
              } else {
                setBillingQuotes([quote, ...billingQuotes]);
                addNotification('success', (t.quoteCreated || 'Quote created successfully'));
              }
              setEditingQuote(null);
            }}
            addNotification={addNotification} t={t} />
        </div>
      )}

      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.quoteNumber || 'Quote #'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.patient || 'Patient'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.total || 'Total'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.issueDate || 'Issue Date'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.expiry || 'Expiry'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.status || 'Status'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {filteredBillingQuotes.length === 0 ? (
                <tr><td colSpan="7" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>{quoteSearch ? (t.noQuotesFound || 'No quotes found matching your search') : (t.noQuotesYet || 'No quotes yet')}</td></tr>
              ) : filteredBillingQuotes.map((quote, idx) => (
                <tr key={quote.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                  <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{quote.quoteNumber}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{quote.patientName || (t.notApplicable || 'N/A')}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatCurrency(quote.totalAmount, currency)}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatDate(quote.issueDate)}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatDate(quote.expiryDate)}</td>
                  <td className="px-6 py-4"><span className={`px-3 py-1 rounded-full text-xs font-medium ${statusBadge(quote.status)}`}>{enumLabel(quote.status)}</span></td>
                  <td className="px-6 py-4">
                    <div className="flex gap-2">
                      <button onClick={() => { setEditingQuote(quote); setShowQuoteForm(true); }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.edit || 'Edit'}>
                        <Edit className={`w-4 h-4 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
                      </button>
                      {(quote.status === 'accepted' || quote.status === 'sent') && (
                        <button onClick={async () => {
                          try {
                            const invoice = await api.convertQuoteToInvoice(quote.id);
                            setBillingInvoices([invoice, ...billingInvoices]);
                            setBillingQuotes(billingQuotes.map(q => q.id === quote.id ? { ...q, status: 'converted' } : q));
                            addNotification('success', (t.quoteConvertedSuccessfully || 'Quote converted to invoice successfully'));
                          } catch (err) { addNotification('error', (t.failedToConvertQuote || 'Failed to convert quote')); }
                        }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.convertToInvoice || 'Convert to Invoice'}>
                          <ArrowRightLeft className={`w-4 h-4 ${theme === 'dark' ? 'text-purple-400' : 'text-purple-600'}`} />
                        </button>
                      )}
                      <button onClick={() => {
                        setConfirmModal({ isOpen: true, title: (t.deleteQuote || 'Delete Quote'), message: (t.confirmDeleteQuote || 'Are you sure you want to delete this quote?'), type: 'danger',
                          onConfirm: async () => {
                            try { await api.deleteBillingQuote(quote.id); setBillingQuotes(prev => prev.filter(q => q.id !== quote.id)); addNotification('success', (t.quoteDeleted || 'Quote deleted')); } catch (err) { addNotification('error', (t.failedToDeleteQuote || 'Failed to delete quote')); }
                            setConfirmModal({ ...confirmModal, isOpen: false });
                          }
                        });
                      }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.delete || 'Delete'}>
                        <Trash2 className="w-4 h-4 text-red-400" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  const renderBillingInvoices = () => (
    <div>
      <div className="mb-4">
        <div className="relative">
          <Search className={`absolute left-3 top-3 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input type="text" value={invoiceSearch} onChange={(e) => setInvoiceSearch(e.target.value)}
            placeholder={t.searchInvoices || 'Search invoices by number, patient, or status...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'} focus:ring-2 focus:ring-blue-500 focus:border-transparent`} />
        </div>
      </div>

      {showInvoiceForm && (
        <div className={`mb-4 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewInvoiceForm theme={theme} api={api} patients={patients} editingInvoice={editingInvoice}
            onClose={() => { setShowInvoiceForm(false); setEditingInvoice(null); }}
            onSuccess={(invoice) => {
              setShowInvoiceForm(false);
              if (editingInvoice) {
                setBillingInvoices(billingInvoices.map(i => i.id === invoice.id ? invoice : i));
                addNotification('success', (t.invoiceUpdated || 'Invoice updated successfully'));
              } else {
                setBillingInvoices([invoice, ...billingInvoices]);
                addNotification('success', (t.invoiceCreated || 'Invoice created successfully'));
              }
              setEditingInvoice(null);
            }}
            addNotification={addNotification} t={t} />
        </div>
      )}

      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.invoiceNumber || 'Invoice #'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.patient || 'Patient'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.total || 'Total'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.paid || 'Paid'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.balance || 'Balance'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.dueDate || 'Due Date'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.status || 'Status'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {filteredBillingInvoices.length === 0 ? (
                <tr><td colSpan="8" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>{invoiceSearch ? (t.noInvoicesFound || 'No invoices found matching your search') : (t.noInvoicesYet || 'No invoices yet')}</td></tr>
              ) : filteredBillingInvoices.map((invoice, idx) => (
                <tr key={invoice.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                  <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{invoice.invoiceNumber}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{invoice.patientName || (t.notApplicable || 'N/A')}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatCurrency(invoice.totalAmount, currency)}</td>
                  <td className={`px-6 py-4 text-green-400`}>{formatCurrency(invoice.amountPaid, currency)}</td>
                  <td className={`px-6 py-4 ${parseFloat(invoice.balanceDue) > 0 ? 'text-red-400' : 'text-green-400'}`}>{formatCurrency(invoice.balanceDue, currency)}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatDate(invoice.dueDate)}</td>
                  <td className="px-6 py-4"><span className={`px-3 py-1 rounded-full text-xs font-medium ${statusBadge(invoice.status)}`}>{enumLabel(invoice.status)}</span></td>
                  <td className="px-6 py-4">
                    <div className="flex gap-2">
                      {parseFloat(invoice.balanceDue) > 0 && !['draft', 'paid', 'cancelled', 'void'].includes(invoice.status) ? (
                        <button onClick={async () => {
                          try {
                            const { url } = await api.createInvoicePayLink(invoice.id);
                            let copied = false;
                            try { await navigator.clipboard.writeText(url); copied = true; } catch { /* clipboard blocked */ }
                            if (!copied) window.prompt((t.rcmPayLinkPrompt || 'Card payment link — copy it and send it to the patient:'), url);
                            addNotification('success', copied ? (t.rcmPayLinkCopied || 'Card payment link copied — send it to the patient. It works for 23 hours.') : (t.rcmPayLinkCreated || 'Card payment link created.'));
                          } catch (err) { addNotification('alert', err.message); }
                        }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.rcmPayLinkTitle || 'Pay link (card)'} data-testid="invoice-pay-link">
                          <Link2 className={`w-4 h-4 ${theme === 'dark' ? 'text-blue-400' : 'text-blue-600'}`} />
                        </button>
                      ) : null}
                      <button onClick={() => { setEditingInvoice(invoice); setShowInvoiceForm(true); }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.edit || 'Edit'}>
                        <Edit className={`w-4 h-4 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
                      </button>
                      <button onClick={() => {
                        setConfirmModal({ isOpen: true, title: (t.deleteInvoice || 'Delete Invoice'), message: (t.confirmDeleteInvoice || 'Are you sure you want to delete this invoice?'), type: 'danger',
                          onConfirm: async () => {
                            try { await api.deleteBillingInvoice(invoice.id); setBillingInvoices(prev => prev.filter(i => i.id !== invoice.id)); addNotification('success', (t.invoiceDeleted || 'Invoice deleted')); } catch (err) { addNotification('error', (t.failedToDeleteInvoice || 'Failed to delete invoice')); }
                            setConfirmModal({ ...confirmModal, isOpen: false });
                          }
                        });
                      }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.delete || 'Delete'}>
                        <Trash2 className="w-4 h-4 text-red-400" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  const renderBillingCoupons = () => (
    <div>
      <div className="mb-4">
        <div className="relative">
          <Search className={`absolute left-3 top-3 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input type="text" value={couponSearch} onChange={(e) => setCouponSearch(e.target.value)}
            placeholder={t.searchCoupons || 'Search coupons by code, name, or type...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'} focus:ring-2 focus:ring-blue-500 focus:border-transparent`} />
        </div>
      </div>

      {showCouponForm && (
        <div className={`mb-4 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewCouponForm theme={theme} api={api} editingCoupon={editingCoupon}
            onClose={() => { setShowCouponForm(false); setEditingCoupon(null); }}
            onSuccess={(coupon) => {
              setShowCouponForm(false);
              if (editingCoupon) {
                setBillingCoupons(billingCoupons.map(c => c.id === coupon.id ? coupon : c));
                addNotification('success', (t.couponUpdatedSuccessfully || 'Coupon updated successfully'));
              } else {
                setBillingCoupons([coupon, ...billingCoupons]);
                addNotification('success', (t.couponCreatedSuccessfully || 'Coupon created successfully'));
              }
              setEditingCoupon(null);
            }}
            addNotification={addNotification} t={t} />
        </div>
      )}

      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.code || 'Code'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.name || 'Name'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.discount || 'Discount'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.usage || 'Usage'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.validPeriod || 'Valid Period'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.status || 'Status'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {filteredBillingCoupons.length === 0 ? (
                <tr><td colSpan="7" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>{couponSearch ? (t.noCouponsFound || 'No coupons found matching your search') : (t.noCouponsYet || 'No coupons yet')}</td></tr>
              ) : filteredBillingCoupons.map((coupon, idx) => (
                <tr key={coupon.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                  <td className={`px-6 py-4 font-medium font-mono ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{coupon.code}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{coupon.name}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    {coupon.discountType === 'percentage' ? `${coupon.discountValue}%` : formatCurrency(coupon.discountValue, currency)}
                  </td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    {coupon.usedCount || 0}{coupon.usageLimit ? ` / ${coupon.usageLimit}` : (t.rcmUnlimited || ' / unlimited')}
                  </td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    {coupon.startDate ? formatDate(coupon.startDate) : (t.any || 'Any')} - {coupon.endDate ? formatDate(coupon.endDate) : (t.noEnd || 'No end')}
                  </td>
                  <td className="px-6 py-4">
                    <span className={`px-3 py-1 rounded-full text-xs font-medium ${coupon.isActive ? 'bg-green-500/20 text-green-400' : 'bg-gray-500/20 text-gray-400'}`}>
                      {coupon.isActive ? (t.active || 'Active') : (t.inactive || 'Inactive')}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex gap-2">
                      <button onClick={() => { setEditingCoupon(coupon); setShowCouponForm(true); }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.edit || 'Edit'}>
                        <Edit className={`w-4 h-4 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
                      </button>
                      <button onClick={() => {
                        setConfirmModal({ isOpen: true, title: (t.deleteCoupon || 'Delete Coupon'), message: (t.confirmDeleteCoupon || 'Are you sure you want to delete this coupon?'), type: 'danger',
                          onConfirm: async () => {
                            try { await api.deleteBillingCoupon(coupon.id); setBillingCoupons(prev => prev.filter(c => c.id !== coupon.id)); addNotification('success', (t.couponDeleted || 'Coupon deleted')); } catch (err) { addNotification('error', (t.failedToDeleteCoupon || 'Failed to delete coupon')); }
                            setConfirmModal({ ...confirmModal, isOpen: false });
                          }
                        });
                      }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.delete || 'Delete'}>
                        <Trash2 className="w-4 h-4 text-red-400" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  const renderBillingPaymentsTab = () => (
    <div>
      <div className="mb-4">
        <div className="relative">
          <Search className={`absolute left-3 top-3 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input type="text" value={billingPaymentSearch} onChange={(e) => setBillingPaymentSearch(e.target.value)}
            placeholder={t.searchBillingPayments || 'Search payments by number, patient, invoice, or method...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'} focus:ring-2 focus:ring-blue-500 focus:border-transparent`} />
        </div>
      </div>

      {showBillingPaymentForm && (
        <div className={`mb-4 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewBillingPaymentForm theme={theme} api={api} patients={patients} editingPayment={editingBillingPayment}
            onClose={() => { setShowBillingPaymentForm(false); setEditingBillingPayment(null); }}
            onSuccess={(payment) => {
              setShowBillingPaymentForm(false);
              if (editingBillingPayment) {
                setBillingPayments(billingPayments.map(p => p.id === payment.id ? payment : p));
                addNotification('success', (t.paymentUpdated || 'Payment updated successfully'));
              } else {
                setBillingPayments([payment, ...billingPayments]);
                addNotification('success', (t.paymentRecordedSuccessfully || 'Payment recorded successfully'));
              }
              setEditingBillingPayment(null);
              fetchRCMData();
            }}
            addNotification={addNotification} t={t} />
        </div>
      )}

      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.paymentNumber || 'Payment #'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.patient || 'Patient'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.invoice || 'Invoice'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.amount || 'Amount'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.method || 'Method'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.date || 'Date'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.status || 'Status'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {filteredBillingPayments.length === 0 ? (
                <tr><td colSpan="8" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>{billingPaymentSearch ? (t.noPaymentsFound || 'No payments found matching your search') : (t.noBillingPaymentsYet || 'No billing payments yet')}</td></tr>
              ) : filteredBillingPayments.map((payment, idx) => (
                <tr key={payment.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                  <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{payment.paymentNumber}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{payment.patientName || (t.notApplicable || 'N/A')}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{payment.invoiceNumber || (t.notApplicable || 'N/A')}</td>
                  <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{formatCurrency(payment.amount, currency)}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{payment.paymentMethod?.replace('_', ' ') || (t.notApplicable || 'N/A')}</td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatDate(payment.paymentDate)}</td>
                  <td className="px-6 py-4"><span className={`px-3 py-1 rounded-full text-xs font-medium ${statusBadge(payment.status)}`}>{enumLabel(payment.status)}</span></td>
                  <td className="px-6 py-4">
                    <div className="flex gap-2">
                      <button onClick={() => { setEditingBillingPayment(payment); setShowBillingPaymentForm(true); }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.edit || 'Edit'}>
                        <Edit className={`w-4 h-4 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
                      </button>
                      <button onClick={() => {
                        setConfirmModal({ isOpen: true, title: (t.deletePayment || 'Delete Payment'), message: (t.rcmDeleteBillingPaymentConfirm || 'Are you sure you want to delete this billing payment?'), type: 'danger',
                          onConfirm: async () => {
                            try { await api.deleteBillingPayment(payment.id); setBillingPayments(prev => prev.filter(p => p.id !== payment.id)); addNotification('success', (t.rcmBillingPaymentDeleted || 'Payment deleted')); } catch (err) { addNotification('error', (t.failedToDeletePayment || 'Failed to delete payment')); }
                            setConfirmModal({ ...confirmModal, isOpen: false });
                          }
                        });
                      }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.delete || 'Delete'}>
                        <Trash2 className="w-4 h-4 text-red-400" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  const renderBillingReminders = () => (
    <div>
      <div className="mb-4">
        <div className="relative">
          <Search className={`absolute left-3 top-3 w-4 h-4 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
          <input type="text" value={reminderSearch} onChange={(e) => setReminderSearch(e.target.value)}
            placeholder={t.searchReminders || 'Search reminders by title, status, or priority...'}
            className={`w-full pl-10 pr-4 py-2 rounded-lg border ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white placeholder-gray-400' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'} focus:ring-2 focus:ring-blue-500 focus:border-transparent`} />
        </div>
      </div>

      <div className={`mb-4 p-4 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-blue-50 border-blue-200'}`}>
        <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-blue-700'}`}>
          {t.paymentReminderInfo || 'Payment reminder tasks are automatically created when you check "Create Payment Reminder" on the Invoice form. You can also create them manually from the Tasks module.'}
        </p>
      </div>

      <div className={`bg-gradient-to-br rounded-xl border overflow-hidden ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className={`border-b ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
              <tr>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.title || 'Title'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.priority || 'Priority'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.dueDate || 'Due Date'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.status || 'Status'}</th>
                <th className={`px-6 py-4 text-left text-sm font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{t.actions || 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {billingReminderTasks.length === 0 ? (
                <tr><td colSpan="5" className={`px-6 py-8 text-center ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>{reminderSearch ? (t.noRemindersFound || 'No reminders found matching your search') : (t.noBillingRemindersYet || 'No billing reminder tasks yet')}</td></tr>
              ) : billingReminderTasks.map((task, idx) => (
                <tr key={task.id} className={`border-b transition-colors ${theme === 'dark' ? 'border-slate-700/50 hover:bg-slate-800/30' : 'border-gray-300/50 hover:bg-gray-200/30'} ${idx % 2 === 0 ? (theme === 'dark' ? 'bg-slate-800/10' : 'bg-gray-100/10') : ''}`}>
                  <td className={`px-6 py-4 font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{task.title}</td>
                  <td className="px-6 py-4">
                    <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                      task.priority === 'High' ? 'bg-red-500/20 text-red-400' :
                      task.priority === 'Medium' ? 'bg-yellow-500/20 text-yellow-400' :
                      'bg-gray-500/20 text-gray-400'
                    }`}>{enumLabel(task.priority)}</span>
                  </td>
                  <td className={`px-6 py-4 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{formatDate(task.dueDate)}</td>
                  <td className="px-6 py-4">
                    <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                      task.status === 'Completed' ? 'bg-green-500/20 text-green-400' :
                      task.status === 'In Progress' ? 'bg-blue-500/20 text-blue-400' :
                      'bg-yellow-500/20 text-yellow-400'
                    }`}>{enumLabel(task.status)}</span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex gap-2">
                      {task.status !== 'Completed' && (
                        <button onClick={async () => {
                          try {
                            const updated = await api.updateTask(task.id, { ...task, status: 'Completed' });
                            if (setTasks) setTasks(prev => prev.map(tk => tk.id === task.id ? updated : tk));
                            addNotification('success', (t.reminderCompleted || 'Reminder marked as completed'));
                          } catch (err) { addNotification('error', (t.failedToUpdateReminder || 'Failed to update reminder')); }
                        }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.markComplete || 'Mark Complete'}>
                          <svg className="w-4 h-4 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                        </button>
                      )}
                      <button onClick={() => {
                        setConfirmModal({ isOpen: true, title: (t.deleteReminder || 'Delete Reminder'), message: (t.confirmDeleteReminder || 'Are you sure you want to delete this reminder task?'), type: 'danger',
                          onConfirm: async () => {
                            try { await api.deleteTask(task.id); if (setTasks) setTasks(prev => prev.filter(tk => tk.id !== task.id)); addNotification('success', (t.reminderDeleted || 'Reminder deleted')); } catch (err) { addNotification('error', (t.failedToDeleteReminder || 'Failed to delete reminder')); }
                            setConfirmModal({ ...confirmModal, isOpen: false });
                          }
                        });
                      }} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`} title={t.delete || 'Delete'}>
                        <Trash2 className="w-4 h-4 text-red-400" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  const renderBilling = () => (
    <div>
      {/* Billing Sub-Tabs */}
      <div className={`flex gap-1 mb-4 p-1 rounded-lg ${theme === 'dark' ? 'bg-slate-800/50' : 'bg-gray-100'}`}>
        {[
          { id: 'quotes', label: t.quotes || 'Quotes', icon: FileText, count: billingQuotes.length },
          { id: 'invoices', label: t.invoices || 'Invoices', icon: Receipt, count: billingInvoices.length },
          { id: 'coupons', label: t.coupons || 'Coupons', icon: Tag, count: billingCoupons.length },
          { id: 'billing-payments', label: t.payments || 'Payments', icon: CreditCard, count: billingPayments.length },
          { id: 'reminders', label: t.reminders || 'Reminders', icon: Bell, count: billingReminderTasks.length },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button key={tab.id} onClick={() => setBillingSubTab(tab.id)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                billingSubTab === tab.id
                  ? `${theme === 'dark' ? 'bg-blue-600 text-white' : 'bg-blue-600 text-white'}`
                  : `${theme === 'dark' ? 'text-slate-400 hover:text-white hover:bg-slate-700' : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200'}`
              }`}>
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
              <span className={`ml-1 px-1.5 py-0.5 rounded-full text-xs ${
                billingSubTab === tab.id
                  ? 'bg-white/20 text-white'
                  : `${theme === 'dark' ? 'bg-slate-700 text-slate-300' : 'bg-gray-200 text-gray-700'}`
              }`}>{tab.count}</span>
            </button>
          );
        })}
      </div>

      {/* Billing Add Button */}
      <div className="flex justify-end mb-4">
        {billingSubTab === 'quotes' && (
          <button onClick={() => { setEditingQuote(null); setShowQuoteForm(!showQuoteForm); }}
            className="flex items-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg transition-colors">
            <Plus className="w-4 h-4" /> {t.newQuote || 'New Quote'}
          </button>
        )}
        {billingSubTab === 'invoices' && (
          <button onClick={() => { setEditingInvoice(null); setShowInvoiceForm(!showInvoiceForm); }}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-500 hover:bg-indigo-600 text-white rounded-lg transition-colors">
            <Receipt className="w-4 h-4" /> {t.newInvoice || 'New Invoice'}
          </button>
        )}
        {billingSubTab === 'coupons' && (
          <button onClick={() => { setEditingCoupon(null); setShowCouponForm(!showCouponForm); }}
            className="flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition-colors">
            <Tag className="w-4 h-4" /> {t.rcmNewCoupon || 'New Coupon'}
          </button>
        )}
        {billingSubTab === 'billing-payments' && (
          <button onClick={() => { setEditingBillingPayment(null); setShowBillingPaymentForm(!showBillingPaymentForm); }}
            className="flex items-center gap-2 px-4 py-2 bg-green-500 hover:bg-green-600 text-white rounded-lg transition-colors">
            <CreditCard className="w-4 h-4" /> {t.rcmRecordPayment || 'Record Payment'}
          </button>
        )}
      </div>

      {/* Billing Sub-Tab Content */}
      {billingSubTab === 'quotes' && renderBillingQuotes()}
      {billingSubTab === 'invoices' && renderBillingInvoices()}
      {billingSubTab === 'coupons' && renderBillingCoupons()}
      {billingSubTab === 'billing-payments' && renderBillingPaymentsTab()}
      {billingSubTab === 'reminders' && renderBillingReminders()}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header */}

      {/* Tabs — hidden when the app shell's secondary pane already lists them */}
      {!tabsInShell && (
      <div className={`flex gap-2 border-b ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
        {[
          { id: 'claims', label: t.claims || 'Claims', icon: DollarSign, count: claims.length },
          { id: 'preapprovals', label: t.preAuthorizations || 'Pre-Authorizations', icon: FileCheck, count: preapprovals.length },
          { id: 'payments', label: t.payments || 'Payments', icon: CreditCard, count: payments.length },
          { id: 'payment-postings', label: t.paymentPostings || 'Payment Postings', icon: TrendingUp, count: paymentPostings.length },
          { id: 'denials', label: t.denials || 'Denials', icon: AlertCircle, count: denials.length },
          { id: 'payers', label: t.insurancePayers || 'Insurance Payers', icon: Shield, count: insurancePayers.length },
          { id: 'billing', label: t.billing || 'Billing', icon: Receipt, count: billingQuotes.length + billingInvoices.length }
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-3 font-medium transition-colors ${
                activeTab === tab.id
                  ? `border-b-2 ${theme === 'dark' ? 'border-blue-500 text-blue-500' : 'border-blue-600 text-blue-600'}`
                  : `${theme === 'dark' ? 'text-slate-400 hover:text-slate-300' : 'text-gray-600 hover:text-gray-900'}`
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
              {tab.count !== null && (
                <span className={`ml-1 px-2 py-0.5 rounded-full text-xs ${
                  activeTab === tab.id
                    ? `${theme === 'dark' ? 'bg-blue-500/20 text-blue-300' : 'bg-blue-100 text-blue-700'}`
                    : `${theme === 'dark' ? 'bg-slate-700 text-slate-300' : 'bg-gray-200 text-gray-700'}`
                }`}>
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
      )}

      {/* Add Button for Active Tab */}
      <div className="flex justify-end">
        {activeTab === 'claims' && (
          <button
            onClick={() => setShowClaimForm(!showClaimForm)}
            className={`flex items-center gap-2 px-4 py-2 bg-yellow-500 hover:bg-yellow-600 text-white rounded-lg transition-colors`}
          >
            <Plus className="w-4 h-4" />
            {t.newClaim || 'New Claim'}
          </button>
        )}
        {activeTab === 'preapprovals' && (
          <button
            onClick={() => setShowPreapprovalForm(!showPreapprovalForm)}
            className={`flex items-center gap-2 px-4 py-2 bg-purple-500 hover:bg-purple-600 text-white rounded-lg transition-colors`}
          >
            <FileCheck className="w-4 h-4" />
            {t.rcmRequestPreauth || 'Request Pre-Authorization'}
          </button>
        )}
        {activeTab === 'payments' && (
          <button
            onClick={() => setShowPaymentForm(!showPaymentForm)}
            className={`flex items-center gap-2 px-4 py-2 bg-green-500 hover:bg-green-600 text-white rounded-lg transition-colors`}
          >
            <CreditCard className="w-4 h-4" />
            {t.rcmProcessPayment || 'Process Payment'}
          </button>
        )}
        {activeTab === 'payment-postings' && (
          <button
            onClick={() => setShowPaymentPostingForm(!showPaymentPostingForm)}
            className={`flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg transition-colors`}
          >
            <TrendingUp className="w-4 h-4" />
            {t.rcmPostPayment || 'Post Payment'}
          </button>
        )}
        {activeTab === 'denials' && (
          <button
            onClick={() => setShowDenialForm(!showDenialForm)}
            className={`flex items-center gap-2 px-4 py-2 bg-red-500 hover:bg-red-600 text-white rounded-lg transition-colors`}
          >
            <AlertCircle className="w-4 h-4" />
            {t.rcmRecordDenial || 'Record Denial'}
          </button>
        )}
        {activeTab === 'payers' && (
          <button
            onClick={() => {
              setEditingPayer(null);
              setShowInsurancePayerForm(!showInsurancePayerForm);
            }}
            className={`flex items-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg transition-colors`}
          >
            <Shield className="w-4 h-4" />
            {t.addInsurancePayer || 'Add Insurance Payer'}
          </button>
        )}
      </div>

      {/* Inline Forms - Between button and list */}
      {activeTab === 'claims' && viewingClaim && (
        <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <div className="flex justify-between items-center mb-6">
            <h3 className={`text-lg font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              Claim Details - {viewingClaim.claim_number}
            </h3>
            <button
              onClick={() => setViewingClaim(null)}
              className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-200'}`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.patient || 'Patient'}
              </label>
              <div className={`p-3 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50 text-slate-200' : 'bg-gray-100 text-gray-900'}`}>
                {patients.find(p => p.id === viewingClaim.patient_id) ?
                  `${patients.find(p => p.id === viewingClaim.patient_id).first_name} ${patients.find(p => p.id === viewingClaim.patient_id).last_name}` :
                  (t.unknownPatient || 'Unknown Patient')}
              </div>
            </div>
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.rcmPayer || 'Payer'}
              </label>
              <div className={`p-3 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50 text-slate-200' : 'bg-gray-100 text-gray-900'}`}>
                {viewingClaim.payer || (t.notApplicable || 'N/A')}
              </div>
            </div>
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.serviceDate || 'Service Date'}
              </label>
              <div className={`p-3 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50 text-slate-200' : 'bg-gray-100 text-gray-900'}`}>
                {formatDate(viewingClaim.service_date)}
              </div>
            </div>
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.amount || 'Amount'}
              </label>
              <div className={`p-3 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50 text-slate-200' : 'bg-gray-100 text-gray-900'}`}>
                {formatCurrency(viewingClaim.amount, currency)}
              </div>
            </div>
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.status || 'Status'}
              </label>
              <div className={`p-3 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50 text-slate-200' : 'bg-gray-100 text-gray-900'}`}>
                <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                  viewingClaim.status === 'Approved' ? 'bg-green-500/20 text-green-400' :
                  viewingClaim.status === 'Submitted' ? 'bg-blue-500/20 text-blue-400' :
                  'bg-yellow-500/20 text-yellow-400'
                }`}>
                  {enumLabel(viewingClaim.status)}
                </span>
              </div>
            </div>
            {viewingClaim.preapproval_id && (
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.rcmPreapproval || 'Pre-approval'}
                </label>
                <div className={`p-3 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50 text-slate-200' : 'bg-gray-100 text-gray-900'}`}>
                  {viewingClaim.preapproval_id}
                </div>
              </div>
            )}
            {viewingClaim.notes && (
              <div className="md:col-span-2">
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.notes || 'Notes'}
                </label>
                <div className={`p-3 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50 text-slate-200' : 'bg-gray-100 text-gray-900'}`}>
                  {viewingClaim.notes}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'claims' && showClaimForm && (
        <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewClaimForm
            theme={theme}
            api={api}
            patients={patients}
            claims={claims}
            editingClaim={editingClaim}
            onClose={() => {
              setShowClaimForm(false);
              setEditingClaim(null);
            }}
            onSuccess={(claim) => {
              setShowClaimForm(false);
              if (editingClaim) {
                // Update existing claim
                setClaims(claims.map(c => c.id === claim.id ? claim : c));
                addNotification('success', t.claimUpdatedSuccessfully || 'Claim updated successfully');
              } else {
                // Add new claim
                setClaims([...claims, claim]);
                addNotification('success', t.claimCreated || 'Claim Created');
              }
              setEditingClaim(null);
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {/* The pre-authorization form is rendered above, between the search and
          the list. A second copy here put two identical forms on the page at
          the same time whenever the request form was open. */}

      {activeTab === 'payments' && showPaymentForm && (
        <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewPaymentForm
            theme={theme}
            api={api}
            patients={patients}
            claims={claims}
            editingPayment={editingPayment}
            onClose={() => {
              setShowPaymentForm(false);
              setEditingPayment(null);
            }}
            onSuccess={(payment) => {
              setShowPaymentForm(false);
              if (editingPayment) {
                // Update existing payment
                setPayments(payments.map(p => p.id === payment.id ? payment : p));
                addNotification('success', (t.paymentUpdated || 'Payment updated successfully'));
              } else {
                // Add new payment
                setPayments([...payments, payment]);
                addNotification('success', t.paymentRecordedSuccessfully || 'Payment recorded successfully');
              }
              setEditingPayment(null);
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {activeTab === 'payment-postings' && showPaymentPostingForm && (
        <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewPaymentPostingForm
            theme={theme}
            api={api}
            patients={patients}
            claims={claims}
            insurancePayers={insurancePayers}
            onClose={() => setShowPaymentPostingForm(false)}
            onSuccess={(newPosting) => {
              setShowPaymentPostingForm(false);
              // Guarded: an undefined entry here reaches the table's filter and
              // takes the whole view down with it. fetchRCMData refreshes the
              // list regardless, so skipping the optimistic append is safe.
              if (newPosting) setPaymentPostings([...paymentPostings, newPosting]);
              fetchRCMData(); // Refresh data
              addNotification('success', t.rcmPostingCreated || 'Payment posting created successfully');
            }}
            addNotification={addNotification}
          />
        </div>
      )}

      {activeTab === 'denials' && showDenialForm && (
        <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewDenialForm
            theme={theme}
            api={api}
            patients={patients}
            claims={claims}
            insurancePayers={insurancePayers}
            onClose={() => setShowDenialForm(false)}
            onSuccess={(newDenial) => {
              setShowDenialForm(false);
              if (newDenial) setDenials([...denials, newDenial]);
              fetchRCMData(); // Refresh data
              addNotification('success', t.rcmDenialCreated || 'Denial created successfully');
            }}
            addNotification={addNotification}
          />
        </div>
      )}

      {activeTab === 'payers' && showInsurancePayerForm && (
        <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
          <NewInsurancePayerForm
            theme={theme}
            api={api}
            editPayer={editingPayer}
            onClose={() => {
              setShowInsurancePayerForm(false);
              setEditingPayer(null);
            }}
            onSuccess={(savedPayer) => {
              setShowInsurancePayerForm(false);
              if (editingPayer) {
                // Update existing payer in list
                setInsurancePayers(insurancePayers.map(p => p.id === savedPayer.id ? savedPayer : p));
                addNotification('success', t.insurancePayerUpdated || 'Insurance payer updated successfully');
              } else {
                // Add new payer to list
                setInsurancePayers([...insurancePayers, savedPayer]);
                addNotification('success', t.insurancePayerAdded || 'Insurance payer added successfully');
              }
              setEditingPayer(null);
            }}
            addNotification={addNotification}
            t={t}
          />
        </div>
      )}

      {/* Content Area - Based on Active Tab */}
      <div className="mt-6">
        {activeTab === 'claims' && renderClaims()}
        {activeTab === 'preapprovals' && renderPreapprovals()}
        {activeTab === 'payments' && renderPayments()}
        {activeTab === 'payment-postings' && renderPaymentPostings()}
        {activeTab === 'denials' && renderDenials()}
        {activeTab === 'payers' && renderInsurancePayers()}
        {activeTab === 'billing' && renderBilling()}
      </div>

      {/* Confirmation Modal */}
      <ConfirmationModal
        theme={theme}
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal({ ...confirmModal, isOpen: false })}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        message={confirmModal.message}
        type={confirmModal.type}
        confirmText={confirmModal.type === 'danger' ? (t.delete || 'Delete') : (t.confirm || 'Confirm')}
        cancelText={t.cancel || 'Cancel'}
      />

      {/* Claim check before submission */}
      <ClaimCheckDialog
        theme={theme}
        isOpen={!!claimCheck}
        loading={!!(claimCheck && claimCheck.loading)}
        scrub={claimCheck && claimCheck.scrub}
        title={`${t.rcmCheckClaim || 'Check claim'} ${(claimCheck && claimCheck.claim && claimCheck.claim.claim_number) || ''}`.trim()}
        confirmLabel={t.rcmSubmitToClearinghouse || 'Submit to clearinghouse'}
        blockOnErrors
        canOverride={canOverrideScrub}
        note={claimCheck && claimCheck.scrub && claimCheck.scrub.status === 'failed' && !canOverrideScrub
          ? (t.rcmFixErrorsNote || 'Fix the errors (Edit the claim), then submit again. An admin or billing manager can override if the payer has confirmed it will accept the claim.') : null}
        onClose={() => setClaimCheck(null)}
        onOverride={overrideAndSubmit}
        onConfirm={async () => { const c = claimCheck.claim; setClaimCheck(null); await submitNow(c); }}
      />
    </div>
  );
};

export default RCMView;
