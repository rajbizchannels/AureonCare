import React, { useState, useEffect } from 'react';
import { CreditCard, X, Save, Info } from 'lucide-react';
import ChargeCardPanel from '../billing/ChargeCardPanel';
import ConfirmationModal from '../modals/ConfirmationModal';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from './ThemedSelect';

const NewPaymentForm = ({ theme, api, patients, claims, onClose, onSuccess, addNotification, editingPayment }) => {
  const { logFormView, logCreate, logUpdate, logError, startAction } = useAudit();
  const [formData, setFormData] = useState({
    patientId: editingPayment?.patient_id?.toString() || '',
    claimId: editingPayment?.claim_id?.toString() || '',
    amount: editingPayment?.amount?.toString() || '',
    paymentMethod: editingPayment?.payment_method || 'cash',
    reference: editingPayment?.transaction_id || '',
    cardLastFour: editingPayment?.card_last_four || '',
    confirmedTaken: false,
    description: editingPayment?.description || '',
    notes: editingPayment?.notes || ''
  });

  const [processing, setProcessing] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [claimPaymentPostings, setClaimPaymentPostings] = useState([]);
  const [remainderAmount, setRemainderAmount] = useState(0);

  // This form RECORDS money already received. It never charges a card: card charges go through
  // Stripe in the "Charge a card" section (ChargeCardPanel), which records the payment itself.
  const RECORD_METHODS = [
    { id: 'cash', name: 'Cash', icon: '💵' },
    { id: 'check', name: 'Cheque', icon: '🧾' },
    { id: 'bank_transfer', name: 'Bank transfer', icon: '🏦' },
    { id: 'credit_card', name: 'Card, on another terminal', icon: '💳' },
    { id: 'other', name: 'Other', icon: '➕' },
  ];
  const paymentMethods = editingPayment && !RECORD_METHODS.some((m) => m.id === editingPayment.payment_method)
    ? [...RECORD_METHODS, { id: editingPayment.payment_method, name: String(editingPayment.payment_method || '').replace(/_/g, ' '), icon: '•' }]
    : RECORD_METHODS;
  const [mode, setMode] = useState(editingPayment ? 'record' : 'charge'); // 'charge' | 'record'
  const isCardRecord = ['credit_card', 'debit_card'].includes(formData.paymentMethod);

  // Log form view on mount
  useEffect(() => {
    startAction();
    logFormView('NewPaymentForm', {
      module: 'RCM',
      patient_id: editingPayment?.patient_id,
      metadata: {
        mode: editingPayment ? 'edit' : 'create',
        payment_id: editingPayment?.id,
      },
    });
  }, [editingPayment, logFormView, startAction]);

  // ESC key handler
  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key === 'Escape' && !processing) {
        e.stopImmediatePropagation();
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [onClose, processing]);

  // Auto-populate amount from selected claim and fetch payment postings
  useEffect(() => {
    const fetchPaymentPostingsForClaim = async () => {
      if (formData.claimId) {
        const selectedClaim = claims.find(c => c.id.toString() === formData.claimId);

        try {
          // Fetch payment postings for this claim
          const postings = await api.getPaymentPostingsByClaim(formData.claimId).catch(() => []);
          setClaimPaymentPostings(postings || []);

          // Calculate total posted payments
          const totalPosted = (postings || []).reduce((sum, posting) => {
            return sum + parseFloat(posting.payment_amount || 0);
          }, 0);

          // Calculate remainder
          const claimAmount = parseFloat(selectedClaim?.amount || 0);
          const remainder = claimAmount - totalPosted;
          setRemainderAmount(remainder);

          // Auto-populate amount with remainder (patient responsibility)
          if (remainder > 0) {
            setFormData(prev => ({ ...prev, amount: remainder.toFixed(2) }));
          } else if (selectedClaim && selectedClaim.amount) {
            setFormData(prev => ({ ...prev, amount: selectedClaim.amount.toString() }));
          }
        } catch (error) {
          console.error('Error fetching payment postings:', error);
          // Fallback to claim amount if payment postings fetch fails
          if (selectedClaim && selectedClaim.amount) {
            setFormData(prev => ({ ...prev, amount: selectedClaim.amount.toString() }));
            setRemainderAmount(parseFloat(selectedClaim.amount));
          }
        }
      } else {
        setClaimPaymentPostings([]);
        setRemainderAmount(0);
      }
    };

    fetchPaymentPostingsForClaim();
  }, [formData.claimId, claims, api]);



  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canRecord) return;
    // Show confirmation before submitting
    setShowConfirmation(true);
  };

  const handleActualSubmit = async () => {
    setProcessing(true);

    const patient = patients.find(p => p.id.toString() === formData.patientId);
    const claim = claims.find(c => c.id.toString() === formData.claimId);

    try {
      if (editingPayment) {
        // Update existing payment
        const paymentData = {
          patient_id: formData.patientId,
          claim_id: formData.claimId || null,
          amount: parseFloat(formData.amount),
          payment_method: formData.paymentMethod,
          transaction_id: formData.reference.trim() || null,
          description: formData.description || `Payment for ${claim?.claim_number || 'medical services'}`,
          notes: formData.notes
        };

        const updatedPayment = await api.updatePayment(editingPayment.id, paymentData);

        // Log update
        logUpdate('NewPaymentForm', editingPayment, paymentData, {
          module: 'RCM',
          resource_id: editingPayment.id,
          patient_id: formData.patientId,
          metadata: {
            amount: paymentData.amount,
            payment_method: paymentData.payment_method,
            claim_id: formData.claimId,
          },
        });

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : 'patient';
        await addNotification('success', `Payment updated successfully for ${patientName}`);
        onSuccess(updatedPayment);
        onClose();
      } else {
        // Record a payment received outside AureonCare. Nothing is charged here.
        const paymentNo = `PAY-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
        const methodName = (paymentMethods.find((m) => m.id === formData.paymentMethod) || {}).name || formData.paymentMethod;
        const paymentData = {
          payment_number: paymentNo,
          patient_id: formData.patientId,
          claim_id: formData.claimId || null,
          amount: parseFloat(formData.amount),
          payment_method: formData.paymentMethod,
          payment_status: 'completed',
          transaction_id: formData.reference.trim() || null,
          card_last_four: isCardRecord ? (formData.cardLastFour.replace(/\D/g, '').slice(-4) || null) : null,
          payment_date: new Date().toISOString(),
          description: formData.description || `Payment for ${claim?.claim_number || 'medical services'}`,
          notes: [formData.notes, `Recorded by staff (${methodName}); not charged through AureonCare.`].filter(Boolean).join('\n'),
        };

        const newPayment = await api.createPayment(paymentData);

        // Log creation
        logCreate('NewPaymentForm', paymentData, {
          module: 'RCM',
          resource_id: newPayment.id,
          patient_id: formData.patientId,
          metadata: {
            payment_number: paymentNo,
            amount: paymentData.amount,
            payment_method: paymentData.payment_method,
            claim_id: formData.claimId,
          },
        });

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : 'patient';
        await addNotification('success', `Payment ${paymentNo} recorded for ${patientName}. No card was charged.`);

        onSuccess(newPayment);
        onClose();
      }
    } catch (err) {
      console.error('Error processing payment:', err);
      await addNotification('alert', err.message && !/^Failed to/.test(err.message) ? err.message : (editingPayment ? 'Payment update failed. Please try again.' : 'The payment could not be recorded. Please try again.'));

      // Log error
      logError('NewPaymentForm', 'form', err.message || `Failed to ${editingPayment ? 'update' : 'process'} payment`, {
        module: 'RCM',
        patient_id: formData.patientId,
        metadata: {
          mode: editingPayment ? 'edit' : 'create',
          amount: formData.amount,
          payment_method: formData.paymentMethod,
        },
      });
    } finally {
      setProcessing(false);
    }
  };

  const canRecord = !isCardRecord || editingPayment || (formData.reference.trim().length >= 4 && formData.confirmedTaken);

  return (
    <>
      <ConfirmationModal
        theme={theme}
        isOpen={showConfirmation}
        onClose={() => setShowConfirmation(false)}
        onConfirm={handleActualSubmit}
        title={editingPayment ? "Update Payment" : "Record Payment"}
        message={editingPayment ? "Are you sure you want to update this payment?" : "Record this payment as received? Nothing will be charged."}
        type="confirm"
        confirmText={editingPayment ? "Update Payment" : "Record Payment"}
        cancelText="Cancel"
      />
      <div className={`h-full flex flex-col ${theme === 'dark' ? 'bg-slate-900' : 'bg-gray-50'}`}>
        <div className={`p-6 border-b flex items-center justify-between bg-gradient-to-r from-green-500/10 to-emerald-500/10 ${theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-gradient-to-br from-green-500 to-emerald-500 rounded-lg flex items-center justify-center">
              <CreditCard className={`w-5 h-5 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`} />
            </div>
            <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              {editingPayment ? 'Edit Payment' : 'Take or Record a Payment'}
            </h2>
          </div>
          {!processing && (
            <button onClick={onClose} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-800' : 'hover:bg-gray-100'}`}>
              <X className={`w-5 h-5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6">
          <div className="space-y-4">
            {/* Patient and Claim Selection */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  Patient <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <ThemedSelect
                  theme={theme}
                  focusClass="focus:border-green-500"
                  required
                  disabled={processing}
                  value={formData.patientId}
                  onChange={(e) => setFormData({...formData, patientId: e.target.value})}
                >
                  <option value="">Select Patient</option>
                  {patients.map(p => (
                    <option key={p.id} value={p.id}>{p.first_name} {p.last_name} - {p.mrn}</option>
                  ))}
                </ThemedSelect>
              </div>

              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  Related Claim (Optional)
                </label>
                <ThemedSelect
                  theme={theme}
                  focusClass="focus:border-green-500"
                  disabled={processing}
                  value={formData.claimId}
                  onChange={(e) => setFormData({...formData, claimId: e.target.value})}
                >
                  <option value="">No claim</option>
                  {claims.filter(c => c.patient_id?.toString() === formData.patientId).map(c => (
                    <option key={c.id} value={c.id}>{c.claim_number} - ${c.amount}</option>
                  ))}
                </ThemedSelect>
              </div>
            </div>

            {!editingPayment && (
              <div role="tablist" aria-label="Payment type" className={`grid grid-cols-2 gap-2 p-1 rounded-lg ${theme === 'dark' ? 'bg-slate-800' : 'bg-gray-200'}`}>
                {[['charge', 'Charge a card'], ['record', 'Record a payment received']].map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)}
                    className={`px-3 py-2 rounded-md text-sm font-medium ${mode === k ? (theme === 'dark' ? 'bg-slate-600 text-white' : 'bg-white text-gray-900 shadow') : (theme === 'dark' ? 'text-slate-300' : 'text-gray-600')}`}>
                    {label}
                  </button>
                ))}
              </div>
            )}

            {mode === 'charge' && !editingPayment && (
              <ChargeCardPanel api={api} theme={theme} patientId={formData.patientId} addNotification={addNotification}
                onPaid={(r) => { onSuccess?.(r); }} />
            )}

            {(mode === 'record' || editingPayment) && (
              <>
            {/* Payment Postings Summary */}
            {formData.claimId && claimPaymentPostings.length > 0 && (
              <div className={`p-4 rounded-lg border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-blue-50 border-blue-200'}`}>
                <h4 className={`text-sm font-semibold mb-2 ${theme === 'dark' ? 'text-slate-200' : 'text-gray-900'}`}>
                  Insurance Payment Postings
                </h4>
                <div className="space-y-2">
                  {claimPaymentPostings.map((posting, idx) => (
                    <div key={idx} className={`flex justify-between text-sm ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      <span>{posting.insurance_payer_name || 'Insurance'} - {new Date(posting.posting_date).toLocaleDateString()}</span>
                      <span className="font-medium">${parseFloat(posting.payment_amount).toFixed(2)}</span>
                    </div>
                  ))}
                  <div className={`pt-2 mt-2 border-t flex justify-between font-semibold ${theme === 'dark' ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-900'}`}>
                    <span>Remaining Balance (Patient Responsibility):</span>
                    <span className={remainderAmount > 0 ? 'text-green-500' : 'text-gray-400'}>
                      ${remainderAmount.toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Amount */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                Payment Amount ($) <span className="text-red-600 dark:text-red-400">*</span>
              </label>
              <input
                type="number"
                required
                disabled={processing}
                min="0.01"
                step="0.01"
                value={formData.amount}
                onChange={(e) => setFormData({...formData, amount: e.target.value})}
                placeholder="0.00"
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
              />
            </div>

            {/* Payment Method */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                Payment Method <span className="text-red-600 dark:text-red-400">*</span>
              </label>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {paymentMethods.map(method => (
                  <button
                    key={method.id}
                    type="button"
                    disabled={processing}
                    onClick={() => setFormData({...formData, paymentMethod: method.id})}
                    className={`p-3 rounded-lg border-2 transition-all flex items-center gap-2 ${
                      formData.paymentMethod === method.id
                        ? 'border-green-500 bg-green-500/10'
                        : theme === 'dark'
                        ? 'border-slate-700 hover:border-slate-600'
                        : 'border-gray-300 hover:border-gray-400'
                    }`}
                  >
                    <span className="text-xl">{method.icon}</span>
                    <span className={`text-sm font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{method.name}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Reference for a payment taken elsewhere */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {isCardRecord ? <>Terminal or receipt reference <span className="text-red-600 dark:text-red-400">*</span></> : 'Reference (optional)'}
              </label>
              <input
                type="text"
                disabled={processing}
                maxLength={100}
                value={formData.reference}
                onChange={(e) => setFormData({...formData, reference: e.target.value})}
                placeholder={isCardRecord ? 'e.g. authorisation code or receipt number from the terminal' : formData.paymentMethod === 'check' ? 'Cheque number' : 'e.g. bank reference'}
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
              />
            </div>
            {isCardRecord && (
              <>
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    Last 4 digits of the card (optional)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    disabled={processing}
                    maxLength={4}
                    value={formData.cardLastFour}
                    onChange={(e) => setFormData({...formData, cardLastFour: e.target.value.replace(/\D/g, '').slice(0, 4)})}
                    placeholder="1234"
                    className={`w-32 px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
                  />
                </div>
                {!editingPayment && (
                  <label className={`flex items-start gap-2 text-sm ${theme === 'dark' ? 'text-slate-200' : 'text-gray-800'}`}>
                    <input type="checkbox" className="mt-1" checked={formData.confirmedTaken} onChange={(e) => setFormData({...formData, confirmedTaken: e.target.checked})} />
                    <span>The card was charged on another terminal and the payment was approved.</span>
                  </label>
                )}
              </>
            )}

            {/* Description */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                Payment Description
              </label>
              <input
                type="text"
                disabled={processing}
                value={formData.description}
                onChange={(e) => setFormData({...formData, description: e.target.value})}
                placeholder="e.g., Consultation fee, Co-payment"
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
              />
            </div>

            {/* Notes */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                Additional Notes
              </label>
              <textarea
                disabled={processing}
                value={formData.notes}
                onChange={(e) => setFormData({...formData, notes: e.target.value})}
                rows="3"
                placeholder="Add any additional notes..."
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 resize-none ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
              />
            </div>

              </>
            )}

            {/* What this form does */}
            <div className="p-4 bg-blue-500/10 border border-blue-500/30 rounded-lg">
              <div className="flex items-start gap-3">
                <Info className="w-5 h-5 text-blue-400 flex-shrink-0 mt-0.5" />
                <p className={`text-xs ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {mode === 'charge' && !editingPayment
                    ? 'Cards are charged by Stripe on your practice\'s account. AureonCare never sees or stores card numbers. The payment is recorded on the invoice as soon as Stripe confirms it.'
                    : 'Recording a payment does not charge anything. Use it for money you have already received. To take a card payment, use "Charge a card".'}
                </p>
              </div>
            </div>
          </div>

          <div className={`flex gap-3 mt-6 pt-6 border-t ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
            <button
              type="button"
              onClick={onClose}
              disabled={processing}
              className={`flex-1 px-6 py-3 rounded-lg font-medium transition-colors ${
                processing
                  ? 'opacity-50 cursor-not-allowed'
                  : ''
              } ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-white' : 'bg-gray-200 hover:bg-gray-300 text-gray-900'}`}
            >
              {mode === 'charge' && !editingPayment ? 'Close' : 'Cancel'}
            </button>
            {(mode === 'record' || editingPayment) && <button
              type="submit"
              disabled={processing || !canRecord}
              className={`flex-1 px-6 py-3 bg-gradient-to-r from-green-500 to-emerald-500 hover:from-green-600 hover:to-emerald-600 rounded-lg font-medium transition-colors flex items-center justify-center gap-2 ${
                processing ? 'opacity-75 cursor-wait' : ''
              } ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}
            >
              {processing ? (
                <>
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-5 h-5" />
                  {editingPayment ? 'Update Payment' : 'Record Payment'}
                </>
              )}
            </button>}
          </div>
        </form>
      </div>
    </>
  );
};

export default NewPaymentForm;
