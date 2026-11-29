import React, { useState, useEffect } from 'react';
import { CreditCard, X, Save, Lock } from 'lucide-react';
import ConfirmationModal from '../modals/ConfirmationModal';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from './ThemedSelect';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';

const useT = () => getTranslations(useOptionalApp()?.language || 'en');

const NewPaymentForm = ({ theme, api, patients, claims, onClose, onSuccess, addNotification, editingPayment }) => {
  const t = useT();
  const { logFormView, logCreate, logUpdate, logError, startAction } = useAudit();
  const [formData, setFormData] = useState({
    patientId: editingPayment?.patient_id?.toString() || '',
    claimId: editingPayment?.claim_id?.toString() || '',
    amount: editingPayment?.amount?.toString() || '',
    paymentMethod: editingPayment?.payment_method || 'credit_card',
    cardNumber: '',
    cardholderName: '',
    expiryDate: '',
    cvv: '',
    description: editingPayment?.description || '',
    notes: editingPayment?.notes || ''
  });

  const [processing, setProcessing] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [claimPaymentPostings, setClaimPaymentPostings] = useState([]);
  const [remainderAmount, setRemainderAmount] = useState(0);

  const paymentMethods = [
    { id: 'credit_card', name: t.creditCard || 'Credit Card', icon: '💳' },
    { id: 'debit_card', name: t.debitCard || 'Debit Card', icon: '💳' },
    { id: 'paypal', name: 'PayPal', icon: '🅿️' },
    { id: 'apple_pay', name: 'Apple Pay', icon: '🍎' },
    { id: 'google_pay', name: 'Google Pay', icon: '🔵' },
    { id: 'bank_transfer', name: t.paymentFormBankTransfer || 'Bank Transfer', icon: '🏦' }
  ];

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

  const formatCardNumber = (value) => {
    // Remove non-digits
    const cleaned = value.replace(/\D/g, '');
    // Add space every 4 digits
    const formatted = cleaned.match(/.{1,4}/g)?.join(' ') || cleaned;
    return formatted.substring(0, 19); // Max 16 digits + 3 spaces
  };

  const formatExpiryDate = (value) => {
    // Remove non-digits
    const cleaned = value.replace(/\D/g, '');
    // Add slash after 2 digits
    if (cleaned.length >= 2) {
      return cleaned.substring(0, 2) + '/' + cleaned.substring(2, 4);
    }
    return cleaned;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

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

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : (t.paymentFormPatientFallback || 'patient');
        await addNotification('success', (t.paymentFormUpdatedFor || 'Payment updated successfully for {name}').replace('{name}', patientName));
        onSuccess(updatedPayment);
        onClose();
      } else {
        // Create new payment
        // Generate payment number
        const paymentNo = `PAY-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;

        // Simulate payment processing
        await new Promise(resolve => setTimeout(resolve, 2000));

        // Get card brand from card number (simple detection)
        let cardBrand = 'Unknown';
        const firstDigit = formData.cardNumber.charAt(0);
        if (firstDigit === '4') cardBrand = 'Visa';
        else if (firstDigit === '5') cardBrand = 'Mastercard';
        else if (firstDigit === '3') cardBrand = 'Amex';
        else if (firstDigit === '6') cardBrand = 'Discover';

        const paymentData = {
          payment_number: paymentNo,
          patient_id: formData.patientId,
          claim_id: formData.claimId || null,
          amount: parseFloat(formData.amount),
          payment_method: formData.paymentMethod,
          payment_status: 'completed',
          transaction_id: `TXN-${Date.now()}`,
          card_last_four: formData.cardNumber.replace(/\D/g, '').slice(-4),
          card_brand: cardBrand,
          payment_date: new Date().toISOString(),
          description: formData.description || `Payment for ${claim?.claim_number || 'medical services'}`,
          notes: formData.notes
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

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : (t.paymentFormPatientFallback || 'patient');
        await addNotification('success', (t.paymentFormProcessedFor || 'Payment {number} processed successfully for {name}').replace('{number}', paymentNo).replace('{name}', patientName));

        onSuccess(newPayment);
        onClose();
      }
    } catch (err) {
      console.error('Error processing payment:', err);
      await addNotification('alert', editingPayment ? (t.paymentFormUpdateFailed || 'Payment update failed. Please try again.') : (t.paymentFormProcessFailed || 'Payment processing failed. Please try again.'));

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

  const requiresCardDetails = !editingPayment && ['credit_card', 'debit_card'].includes(formData.paymentMethod);

  return (
    <>
      <ConfirmationModal
        theme={theme}
        isOpen={showConfirmation}
        onClose={() => setShowConfirmation(false)}
        onConfirm={handleActualSubmit}
        title={editingPayment ? (t.updatePayment || 'Update Payment') : (t.paymentFormProcess || 'Process Payment')}
        message={editingPayment ? (t.paymentFormUpdateConfirm || 'Are you sure you want to update this payment?') : (t.paymentFormProcessConfirm || 'Are you sure you want to process this payment?')}
        type="confirm"
        confirmText={editingPayment ? (t.updatePayment || 'Update Payment') : (t.paymentFormProcess || 'Process Payment')}
        cancelText={t.cancel || 'Cancel'}
      />
      <div className={`h-full flex flex-col ${theme === 'dark' ? 'bg-slate-900' : 'bg-gray-50'}`}>
        <div className={`p-6 border-b flex items-center justify-between bg-gradient-to-r from-green-500/10 to-emerald-500/10 ${theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-gradient-to-br from-green-500 to-emerald-500 rounded-lg flex items-center justify-center">
              <CreditCard className={`w-5 h-5 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`} />
            </div>
            <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              {editingPayment ? (t.paymentFormEdit || 'Edit Payment') : (t.paymentFormProcess || 'Process Payment')}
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
                  {t.patient || 'Patient'} <span className="text-red-400">*</span>
                </label>
                <ThemedSelect
                  theme={theme}
                  focusClass="focus:border-green-500"
                  required
                  disabled={processing}
                  value={formData.patientId}
                  onChange={(e) => setFormData({...formData, patientId: e.target.value})}
                >
                  <option value="">{t.selectPatient || 'Select Patient'}</option>
                  {patients.map(p => (
                    <option key={p.id} value={p.id}>{p.first_name} {p.last_name} - {p.mrn}</option>
                  ))}
                </ThemedSelect>
              </div>

              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.paymentFormRelatedClaim || 'Related Claim (Optional)'}
                </label>
                <ThemedSelect
                  theme={theme}
                  focusClass="focus:border-green-500"
                  disabled={processing}
                  value={formData.claimId}
                  onChange={(e) => setFormData({...formData, claimId: e.target.value})}
                >
                  <option value="">{t.paymentFormNoClaim || 'No claim'}</option>
                  {claims.filter(c => c.patient_id?.toString() === formData.patientId).map(c => (
                    <option key={c.id} value={c.id}>{c.claim_number} - ${c.amount}</option>
                  ))}
                </ThemedSelect>
              </div>
            </div>

            {/* Payment Postings Summary */}
            {formData.claimId && claimPaymentPostings.length > 0 && (
              <div className={`p-4 rounded-lg border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-blue-50 border-blue-200'}`}>
                <h4 className={`text-sm font-semibold mb-2 ${theme === 'dark' ? 'text-slate-200' : 'text-gray-900'}`}>
                  {t.paymentFormInsurancePostings || 'Insurance Payment Postings'}
                </h4>
                <div className="space-y-2">
                  {claimPaymentPostings.map((posting, idx) => (
                    <div key={idx} className={`flex justify-between text-sm ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      <span>{posting.insurance_payer_name || (t.insurance || 'Insurance')} - {new Date(posting.posting_date).toLocaleDateString()}</span>
                      <span className="font-medium">${parseFloat(posting.payment_amount).toFixed(2)}</span>
                    </div>
                  ))}
                  <div className={`pt-2 mt-2 border-t flex justify-between font-semibold ${theme === 'dark' ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-900'}`}>
                    <span>{t.paymentFormRemainingBalance || 'Remaining Balance (Patient Responsibility):'}</span>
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
                {t.paymentFormAmountLabel || 'Payment Amount ($)'} <span className="text-red-400">*</span>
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
                {t.paymentMethod || 'Payment Method'} <span className="text-red-400">*</span>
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

            {/* Card Details (only for credit/debit card) */}
            {requiresCardDetails && (
              <>
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    {t.paymentFormCardNumber || 'Card Number'} <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    required={requiresCardDetails}
                    disabled={processing}
                    value={formData.cardNumber}
                    onChange={(e) => setFormData({...formData, cardNumber: formatCardNumber(e.target.value)})}
                    placeholder="1234 5678 9012 3456"
                    maxLength="19"
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
                  />
                </div>

                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    {t.paymentFormCardholderName || 'Cardholder Name'} <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    required={requiresCardDetails}
                    disabled={processing}
                    value={formData.cardholderName}
                    onChange={(e) => setFormData({...formData, cardholderName: e.target.value})}
                    placeholder={t.paymentFormCardholderPlaceholder || 'John Doe'}
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      {t.expiryDate || 'Expiry Date'} <span className="text-red-400">*</span>
                    </label>
                    <input
                      type="text"
                      required={requiresCardDetails}
                      disabled={processing}
                      value={formData.expiryDate}
                      onChange={(e) => setFormData({...formData, expiryDate: formatExpiryDate(e.target.value)})}
                      placeholder="MM/YY"
                      maxLength="5"
                      className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
                    />
                  </div>

                  <div>
                    <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      CVV <span className="text-red-400">*</span>
                    </label>
                    <input
                      type="text"
                      required={requiresCardDetails}
                      disabled={processing}
                      value={formData.cvv}
                      onChange={(e) => setFormData({...formData, cvv: e.target.value.replace(/\D/g, '').substring(0, 4)})}
                      placeholder="123"
                      maxLength="4"
                      className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
                    />
                  </div>
                </div>
              </>
            )}

            {/* Description */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.paymentFormDescription || 'Payment Description'}
              </label>
              <input
                type="text"
                disabled={processing}
                value={formData.description}
                onChange={(e) => setFormData({...formData, description: e.target.value})}
                placeholder={t.paymentFormDescriptionPlaceholder || 'e.g., Consultation fee, Co-payment'}
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
              />
            </div>

            {/* Notes */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.additionalNotes || 'Additional Notes'}
              </label>
              <textarea
                disabled={processing}
                value={formData.notes}
                onChange={(e) => setFormData({...formData, notes: e.target.value})}
                rows="3"
                placeholder={t.paymentFormNotesPlaceholder || 'Add any additional notes...'}
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 resize-none ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
              />
            </div>

            {/* Security Notice */}
            <div className="p-4 bg-blue-500/10 border border-blue-500/30 rounded-lg">
              <div className="flex items-start gap-3">
                <Lock className="w-5 h-5 text-blue-400 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-blue-400 text-sm font-medium mb-1">{t.paymentFormSecureTitle || 'Secure Payment'}</p>
                  <p className={`text-xs ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    {t.paymentFormSecureText || 'Your payment information is encrypted and secure. We comply with PCI DSS standards for payment processing.'}
                  </p>
                </div>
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
              {t.cancel || 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={processing}
              className={`flex-1 px-6 py-3 bg-gradient-to-r from-green-500 to-emerald-500 hover:from-green-600 hover:to-emerald-600 rounded-lg font-medium transition-colors flex items-center justify-center gap-2 ${
                processing ? 'opacity-75 cursor-wait' : ''
              } ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}
            >
              {processing ? (
                <>
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                  {t.paymentFormProcessing || 'Processing...'}
                </>
              ) : (
                <>
                  <Save className="w-5 h-5" />
                  {t.paymentFormProcess || 'Process Payment'}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </>
  );
};

export default NewPaymentForm;
