import React, { useState, useEffect, useCallback, useRef } from 'react';
import { X, Search, AlertCircle, Pill, Building2, Send, Printer, Plus, Trash2, ToggleLeft, ToggleRight, Mail } from 'lucide-react';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from '../../components/forms/ThemedSelect';
import { apiFetch } from '../../api/apiService';
import useEuErx from '../../hooks/useEuErx';
import { cj } from '../clinical/clinicalApi';

const EPrescribeModal = ({
  theme,
  patient,
  provider,
  api,
  prescription,
  initialMedication, // Optional: Pre-select a medication when opening the form
  onClose,
  onSuccess,
  addNotification,
  inline = false
}) => {
  const { logModalOpen, logModalClose, logError, startAction } = useAudit();
  // European e-prescribing (E-Rezept, ordonnance numérique, …): EU/EEA/CH practices that switched it on.
  const euErx = useEuErx(provider ? `erx:${provider.id || provider.user_id}` : 'erx');
  const [sendEuErx, setSendEuErx] = useState(true);

  /**
   * Send prescriptions to the national service. The patient's national number and the prescriber's
   * registration number are asked for once (the server keeps them); a wrong format is asked again.
   */
  const sendToEuService = async (ids) => {
    const sent = []; const failed = [];
    const extra = {};
    for (const id of ids) {
      let done = false;
      for (let attempt = 0; attempt < 4 && !done; attempt += 1) {
        try {
          const r = await cj(`/eu-erx/prescriptions/${id}/send`, { method: 'POST', body: extra });
          sent.push(r); done = true; delete extra.productCode;
        } catch (e) {
          const d = e.data || {};
          if (e.status === 422 && /^((patient|prescriber)_id|product_code)_(missing|invalid)$/.test(d.code || '')) {
            const v = window.prompt(`${d.error}${d.example ? `\nExample: ${d.example}` : ''}`, '');
            if (!v) { failed.push(d.error); done = true; break; }
            if (d.code.startsWith('patient')) extra.patientNationalId = v;
            else if (d.code.startsWith('prescriber')) extra.prescriberId = v;
            else extra.productCode = v;
          } else { failed.push(e.message); done = true; }
        }
      }
    }
    if (sent.length) {
      const codes = sent.map((r) => r.reference + (r.accessCode && r.country === 'DE' ? '' : r.accessCode ? ` (access code ${r.accessCode})` : '')).join(', ');
      addNotification('success', `${sent.length} sent to ${sent[0].network}${sent[0].simulated ? ' (sandbox, simulated)' : ''}: ${codes}. Print the prescription to give the patient their code.`);
    }
    if (failed.length) addNotification('alert', `Not sent to ${euErx.network}: ${[...new Set(failed)].join(' ')}`);
  };

  // Normalize provider ID early - accept both 'id' and 'user_id'
  const normalizedProvider = React.useMemo(() => {
    if (!provider) return null;
    return {
      ...provider,
      id: provider.id || provider.user_id
    };
  }, [provider]);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [addedMedications, setAddedMedications] = useState([]); // Array of medications with their details
  const [currentMedication, setCurrentMedication] = useState(null); // Currently selected medication to add
  // Typed in by hand (not from the drug list): any medicine, a herbal formula, a compounded item.
  const [manualMode, setManualMode] = useState(false);
  const [manualMed, setManualMed] = useState({ name: '', composition: '' });
  // Email the printed prescription (PDF) to the pharmacy or the patient.
  const [emailForm, setEmailForm] = useState(null); // { recipient, to, note }
  const [pharmacies, setPharmacies] = useState([]);
  const [selectedPharmacy, setSelectedPharmacy] = useState(null);
  const [loading, setLoading] = useState(false);
  const [pharmaciesLoading, setPharmaciesLoading] = useState(false);
  const [safetyCheckLoading, setSafetyCheckLoading] = useState(false);
  const [safetyWarnings, setSafetyWarnings] = useState([]);
  const [generalInstructions] = useState('');

  // Current medication details (for adding new medication to list)
  const [currentDetails, setCurrentDetails] = useState({
    dosage: '',
    frequency: '',
    duration: '',
    quantity: '',
    refills: 0,
    instructions: '',
    substitutionAllowed: true
  });

  // Track if we've successfully validated - prevents closing modal on re-renders
  const isValidatedRef = useRef(false);
  // Track if we've shown error notification to prevent spam
  const hasShownErrorRef = useRef(false);

  // Validate required props - only close modal on first validation failure
  useEffect(() => {
    console.log('[ePrescribe] Validating modal props:', {
      hasPatient: !!patient,
      patientId: patient?.id,
      hasProvider: !!normalizedProvider,
      providerId: normalizedProvider?.id,
      providerOriginalId: provider?.id,
      providerUserId: provider?.user_id,
      isValidated: isValidatedRef.current
    });

    // Skip validation if already validated successfully
    if (isValidatedRef.current) {
      console.log('[ePrescribe] Already validated, skipping validation');
      return;
    }

    if (!patient || !patient.id) {
      console.error('[ePrescribe] Patient data is missing or invalid'); // SEC-14: never log the record
      if (!hasShownErrorRef.current) {
        hasShownErrorRef.current = true;
        addNotification('alert', 'Cannot open ePrescribe: Patient data is missing');
        if (onClose) onClose(); // Can't use handleClose here as it's not defined yet
      }
      return;
    }
    if (!normalizedProvider || !normalizedProvider.id) {
      console.error('[ePrescribe] Provider data is missing or invalid:', {
        hasId: !!provider?.id,
        hasUserId: !!provider?.user_id
      });
      if (!hasShownErrorRef.current) {
        hasShownErrorRef.current = true;
        addNotification('alert', 'Cannot open ePrescribe: Provider data is missing');
        if (onClose) onClose(); // Can't use handleClose here as it's not defined yet
      }
      return;
    }

    // Mark as successfully validated
    isValidatedRef.current = true;
    console.log('[ePrescribe] Modal opened successfully with valid data');
  }, [patient, normalizedProvider, provider, addNotification, onClose]);

  // Log modal open on mount
  useEffect(() => {
    if (patient && normalizedProvider) {
      startAction();
      logModalOpen('ePrescribeModal', {
        module: 'EHR',
        patient_id: patient?.id,
        provider_id: normalizedProvider?.id,
        metadata: {
          mode: prescription ? 'edit' : 'create',
          inline: inline,
        },
      });
    }
  }, [patient, normalizedProvider, prescription, inline, logModalOpen, startAction]); // Run once on mount

  // Handle close with audit logging
  const handleClose = useCallback(() => {
    logModalClose('ePrescribeModal', {
      module: 'EHR',
      patient_id: patient?.id,
      provider_id: normalizedProvider?.id,
      metadata: {
        inline: inline,
      },
    });
    onClose();
  }, [logModalClose, patient, normalizedProvider, inline, onClose]);

  // ESC key handler (only in modal mode)
  useEffect(() => {
    if (inline) return; // Skip ESC handler in inline mode

    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [handleClose, inline]);

  // Debug: Log render state
  useEffect(() => {
    // SEC-14: removed render-state logging of medication details/counts.
  }, [currentMedication, addedMedications]);

  // Search medications - wrapped in useCallback to prevent unnecessary re-renders
  const handleSearchMedications = useCallback(async () => {
    if (!searchQuery) {
      console.log('[ePrescribe] Search query is empty, skipping search');
      return;
    }

    if (searchQuery.length < 2) {
      console.log('[ePrescribe] Search query too short (min 2 chars):', searchQuery);
      return;
    }

    console.log('[ePrescribe] ========================================');
    console.log('[ePrescribe] Starting medication search');
    console.log('[ePrescribe] Search query:', searchQuery);
    console.log('[ePrescribe] API object:', api ? 'Available' : 'MISSING');

    setLoading(true);
    setSearchResults([]); // Clear previous results

    try {
      console.log('[ePrescribe] Calling api.searchMedications...');
      const startTime = Date.now();

      // Use the api service instead of direct fetch
      const data = await api.searchMedications(searchQuery, null, null, 50);

      const elapsed = Date.now() - startTime;
      console.log('[ePrescribe] API response received in', elapsed, 'ms');
      console.log('[ePrescribe] Response type:', typeof data);
      console.log('[ePrescribe] Response is array:', Array.isArray(data));
      console.log('[ePrescribe] Number of medications found:', data?.length || 0);

      if (data && Array.isArray(data)) {
        setSearchResults(data);

        if (data.length > 0) {
          console.log('[ePrescribe] First medication:', data[0]);
          console.log('[ePrescribe] Sample medication structure:', {
            id: data[0].id,
            drugName: data[0].drugName,
            genericName: data[0].genericName,
            ndcCode: data[0].ndcCode,
            strength: data[0].strength
          });
        } else {
          console.log('[ePrescribe] No medications found matching:', searchQuery);
        }
      } else {
        console.error('[ePrescribe] Unexpected response format:', data);
        setSearchResults([]);
        addNotification('alert', 'Received invalid data format from server');
      }

      console.log('[ePrescribe] Search completed successfully');
      console.log('[ePrescribe] ========================================');
    } catch (error) {
      console.error('[ePrescribe] ========================================');
      console.error('[ePrescribe] ERROR in medication search');
      console.error('[ePrescribe] Error type:', error.constructor.name);
      console.error('[ePrescribe] Error message:', error.message);
      console.error('[ePrescribe] Error stack:', error.stack);
      console.error('[ePrescribe] ========================================');

      // Check for specific error types
      if (error.message && error.message.includes('501')) {
        // A migration number is an internal detail; to a prescriber it is noise that
        // makes the product look half-built. Say what they can do about it instead.
        addNotification('alert', 'Medication search is not available yet. Please contact your administrator.');
      } else if (error.message && error.message.includes('Failed to fetch')) {
        addNotification('alert', 'Cannot connect to server. Please check if the backend is running.');
      } else if (error.message && error.message.includes('404')) {
        addNotification('alert', 'Medication search endpoint not found. Migration 015 may not be installed.');
      } else if (error.message && error.message.includes('500')) {
        addNotification('alert', 'Server error while searching medications. Check console for details.');
      } else {
        addNotification('alert', `Failed to search medications: ${error.message}`);
      }

      setSearchResults([]);
    } finally {
      setLoading(false);
    }
  }, [searchQuery, api, addNotification]);

  // Auto-search as user types (debounced)
  useEffect(() => {
    if (!searchQuery || searchQuery.length < 2) {
      setSearchResults([]);
      return;
    }

    const timeoutId = setTimeout(() => {
      handleSearchMedications();
    }, 300); // 300ms debounce

    return () => clearTimeout(timeoutId);
  }, [searchQuery, handleSearchMedications]);

  // Auto-calculate quantity based on frequency and duration for current medication
  useEffect(() => {
    const { frequency, duration, quantity } = currentDetails;

    if (!frequency || !duration) return;

    // Parse frequency to get times per day
    let timesPerDay = 1;
    const frequencyLower = frequency.toLowerCase();
    if (frequencyLower.includes('once')) timesPerDay = 1;
    else if (frequencyLower.includes('twice') || frequencyLower.includes('bid')) timesPerDay = 2;
    else if (frequencyLower.includes('three') || frequencyLower.includes('tid')) timesPerDay = 3;
    else if (frequencyLower.includes('four') || frequencyLower.includes('qid')) timesPerDay = 4;
    else if (frequencyLower.includes('every 4 hours') || frequencyLower.includes('q4h')) timesPerDay = 6;
    else if (frequencyLower.includes('every 6 hours') || frequencyLower.includes('q6h')) timesPerDay = 4;
    else if (frequencyLower.includes('every 8 hours') || frequencyLower.includes('q8h')) timesPerDay = 3;
    else if (frequencyLower.includes('every 12 hours') || frequencyLower.includes('q12h')) timesPerDay = 2;

    // Parse duration to get number of days
    const durationMatch = duration.match(/(\d+)/);
    if (!durationMatch) return;

    const days = parseInt(durationMatch[1]);
    if (isNaN(days)) return;

    // Calculate quantity
    const calculatedQuantity = timesPerDay * days;

    // Update quantity only if it's different from calculated value
    if (quantity !== calculatedQuantity.toString()) {
      setCurrentDetails(prev => ({
        ...prev,
        quantity: calculatedQuantity.toString()
      }));
    }
  }, [currentDetails]);

  // Select medication and check safety
  const handleSelectMedication = useCallback((medication) => {
    console.log('[ePrescribe] ========================================');
    console.log('[ePrescribe] handleSelectMedication called');
    // SEC-14: removed logging of the medication object.

    // Validate medication object
    if (!medication) {
      console.error('[ePrescribe] ERROR: Medication is null or undefined');
      addNotification('alert', 'Invalid medication selected. Please try again.');
      return;
    }

    if (!medication.id && !medication.ndcCode && !medication.ndc_code) {
      console.error('[ePrescribe] ERROR: Medication missing required identifiers:', medication);
      addNotification('alert', 'Invalid medication data. Please try a different search.');
      return;
    }

    console.log('[ePrescribe] Medication validation passed');

    // Hide the dropdown after selection
    setSearchResults([]);
    setSearchQuery('');

    try {
      // Pre-fill dosage from medication
      const dosage = medication.commonDosages && medication.commonDosages.length > 0
        ? (medication.strength || medication.commonDosages[0])
        : (medication.strength || '');

      console.log('[ePrescribe] Calculated dosage:', dosage);

      // Update current details with dosage
      console.log('[ePrescribe] Updating current details...');
      setCurrentDetails(prev => ({
        ...prev,
        dosage: dosage
      }));

      // Set current medication
      console.log('[ePrescribe] Setting current medication...');
      setCurrentMedication(medication);

      // Run safety check in background (async, non-blocking)
      // This runs AFTER step advancement, so it won't block the UI
      console.log('[ePrescribe] Starting background safety check...');
      (async () => {
        setSafetyCheckLoading(true);
        try {
          const ndcCode = medication.ndcCode || medication.ndc_code;
          // SEC-14: removed logging of NDC + patient ID.

          // Use api service for safety check
          const safetyData = await api.checkPrescriptionSafety(patient.id, ndcCode);
          // SEC-14: removed logging of safety-check result data.
          setSafetyWarnings(safetyData.warnings || []);
        } catch (error) {
          console.error('[ePrescribe] Error in safety check:', error);

          // Check if it's a "not available" error
          if (error.message && error.message.includes('501')) {
            console.log('[ePrescribe] Safety check not available - ePrescribing schema not installed');
          }

          // Don't show error notification for safety check failures - just log and continue
          setSafetyWarnings([]);
        } finally {
          setSafetyCheckLoading(false);
          console.log('[ePrescribe] Safety check completed');
        }
      })(); // End of async IIFE

      console.log('[ePrescribe] handleSelectMedication function completed successfully');
      console.log('[ePrescribe] ========================================');
    } catch (error) {
      console.error('[ePrescribe] CRITICAL ERROR in handleSelectMedication:', error);
      console.error('[ePrescribe] Error stack:', error.stack);

      // Even if there's an error, still set the current medication
      console.log('[ePrescribe] Setting medication despite error...');
      setCurrentMedication(medication);

      addNotification('alert', `Error processing medication: ${error.message}. Please check the details.`);
    }
  }, [patient, api, addNotification]);

  // Add medication to the list
  const handleAddMedication = useCallback(() => {
    const typed = manualMode
      ? (manualMed.name.trim() ? { manual: true, drugName: manualMed.name.trim(), composition: manualMed.composition.trim() } : null)
      : null;
    const chosen = manualMode ? typed : currentMedication;
    if (!chosen) {
      addNotification('alert', manualMode ? 'Type the medicine or formula name first' : 'Please select a medication first');
      return;
    }

    if (!currentDetails.dosage || !currentDetails.frequency || !currentDetails.duration) {
      addNotification('alert', 'Please fill in dosage, frequency, and duration');
      return;
    }

    // Add to medications list
    const newMedication = {
      id: Date.now(), // Temporary ID for the list
      medication: chosen,
      details: { ...currentDetails }
    };
    if (manualMode) setManualMed({ name: '', composition: '' });

    setAddedMedications(prev => [...prev, newMedication]);

    // Reset current medication and details
    setCurrentMedication(null);
    setCurrentDetails({
      dosage: '',
      frequency: '',
      duration: '',
      quantity: '',
      refills: 0,
      instructions: '',
      substitutionAllowed: true
    });
    setSearchQuery('');
    setSearchResults([]);

    addNotification('success', 'Medication added to prescription');
  }, [currentMedication, currentDetails, addNotification, manualMode, manualMed]);

  // Remove medication from the list
  const handleRemoveMedication = useCallback((id) => {
    setAddedMedications(prev => prev.filter(med => med.id !== id));
    addNotification('success', 'Medication removed');
  }, [addNotification]);

  // Load patient's preferred pharmacies
  const loadPharmacies = useCallback(async () => {
    // Guard clause: skip if no patient
    if (!patient || !patient.id) {
      console.log('[ePrescribe] No patient available, skipping pharmacy load');
      setPharmaciesLoading(false);
      return;
    }

    // SEC-14: removed logging of patient ID.
    setPharmaciesLoading(true);
    try {
      // Load ALL pharmacies from the pharmacy table
      const allPharmacies = await api.getPharmacies();
      console.log('[ePrescribe] All pharmacies loaded:', allPharmacies?.length || 0, 'pharmacies');

      // Get patient's preferred pharmacies to mark them
      let preferredPharmacies = [];
      try {
        preferredPharmacies = await api.getPatientPreferredPharmacies(patient.id);
        console.log('[ePrescribe] Preferred pharmacies:', preferredPharmacies?.length || 0);
      } catch (error) {
        console.log('[ePrescribe] Could not load preferred pharmacies:', error.message);
      }

      // Create a Set of preferred pharmacy IDs for quick lookup
      const preferredIds = new Set(preferredPharmacies?.map(p => p.id) || []);

      // Mark preferred pharmacies in the all pharmacies list
      let pharmaciesWithPreferredFlag = (allPharmacies || []).map(pharmacy => ({
        ...pharmacy,
        isPreferred: preferredIds.has(pharmacy.id),
        is_preferred: preferredIds.has(pharmacy.id)
      }));

      // Sort pharmacies: preferred first, then alphabetically by name
      pharmaciesWithPreferredFlag.sort((a, b) => {
        // Preferred pharmacies come first
        if (a.isPreferred && !b.isPreferred) return -1;
        if (!a.isPreferred && b.isPreferred) return 1;
        // Then sort alphabetically by name
        const nameA = (a.pharmacyName || '').toLowerCase();
        const nameB = (b.pharmacyName || '').toLowerCase();
        return nameA.localeCompare(nameB);
      });

      setPharmacies(pharmaciesWithPreferredFlag);

      // Auto-select preferred pharmacy if exists
      const preferred = pharmaciesWithPreferredFlag.find(p => p.isPreferred || p.is_preferred);
      if (preferred) {
        console.log('[ePrescribe] Auto-selecting preferred pharmacy:', preferred.pharmacyName);
        setSelectedPharmacy(preferred);
      }
    } catch (error) {
      console.error('[ePrescribe] Error loading pharmacies:', error);

      // Check if it's a "not available" error
      // Matched on the status alone. The second arm sniffed for the words
      // "migration 015" in the server's message — a string match on prose, which breaks
      // the moment that wording changes, as it just has.
      if (error.message && error.message.includes('501')) {
        addNotification('alert', 'The pharmacy network is not available yet. Please contact your administrator.');
      } else {
        addNotification('alert', `Failed to load pharmacies: ${error.message}`);
      }

      setPharmacies([]);
    } finally {
      setPharmaciesLoading(false);
    }
  }, [patient, api, addNotification]);

  // Load pharmacies on mount
  useEffect(() => {
    loadPharmacies();
  }, [loadPharmacies]);

  // Load prescription data when editing
  useEffect(() => {
    if (!prescription) return;

    // SEC-14: ids only — the prescription object is PHI.
    console.log('[ePrescribe] Loading prescription for editing:', prescription.id);

    // Create a medication object from prescription data
    const medicationFromPrescription = {
      id: prescription.id,
      drugName: prescription.medicationName || prescription.medication_name,
      drug_name: prescription.medicationName || prescription.medication_name,
      ndcCode: prescription.ndcCode || prescription.ndc_code,
      ndc_code: prescription.ndcCode || prescription.ndc_code,
      genericName: prescription.medicationName || prescription.medication_name,
      strength: prescription.dosage,
      dosageForm: 'Tablet' // Default, as this info might not be in prescription
    };

    // Set as current medication
    setCurrentMedication(medicationFromPrescription);

    // Load prescription details
    setCurrentDetails({
      dosage: prescription.dosage || '',
      frequency: prescription.frequency || '',
      duration: prescription.duration || '',
      quantity: prescription.quantity?.toString() || '',
      refills: prescription.refills || 0,
      instructions: prescription.instructions || '',
      substitutionAllowed: prescription.substitutionAllowed !== undefined ? prescription.substitutionAllowed : true
    });

    // Load pharmacy if specified
    if (prescription.pharmacyId || prescription.pharmacy_id) {
      const pharmacyId = prescription.pharmacyId || prescription.pharmacy_id;
      // Try to find pharmacy in loaded pharmacies
      const pharmacy = pharmacies.find(p => p.id === pharmacyId);
      if (pharmacy) {
        setSelectedPharmacy(pharmacy);
      }
    }

    console.log('[ePrescribe] Prescription loaded for editing');
  }, [prescription, pharmacies]);

  // Load initial medication if provided (for pre-selecting from DiagnosisForm)
  useEffect(() => {
    if (!initialMedication) return;
    if (prescription) return; // Don't override if editing prescription

    console.log('[ePrescribe] Loading initial medication');

    // Pre-select the medication
    handleSelectMedication(initialMedication);
  }, [initialMedication, prescription, handleSelectMedication]);

  // Submit all prescriptions
  // Directions as saved: a typed item's composition is kept with them (printed as written).
  const directionsFor = (med) => [med.details.instructions || generalInstructions, med.medication.composition ? `Composition:\n${med.medication.composition}` : ''].filter(Boolean).join('\n');

  const handleSubmitPrescriptions = async ({ printAfter = false, emailAfter = null } = {}) => {
    console.log('[ePrescribe] Submitting prescriptions...');
    console.log('[ePrescribe] Using provider:', normalizedProvider?.id); // SEC-14: not the DEA/NPI record
    console.log('[ePrescribe] Is editing:', !!prescription);
    console.log('[ePrescribe] Number of medications:', addedMedications.length);

    // If editing an existing prescription, update it
    if (prescription) {
      if (!currentMedication) {
        addNotification('alert', 'Please select a medication');
        return;
      }

      if (!currentDetails.dosage || !currentDetails.frequency || !currentDetails.duration) {
        addNotification('alert', 'Please fill in dosage, frequency, and duration');
        return;
      }

      setLoading(true);
      try {
        const prescriptionPayload = {
          patientId: patient.id,
          providerId: normalizedProvider.id,
          medicationName: currentMedication.drugName || currentMedication.drug_name,
          ndcCode: currentMedication.ndcCode || currentMedication.ndc_code,
          dosage: currentDetails.dosage,
          frequency: currentDetails.frequency,
          duration: currentDetails.duration,
          quantity: parseInt(currentDetails.quantity) || 0,
          refills: parseInt(currentDetails.refills) || 0,
          instructions: currentDetails.instructions || generalInstructions,
          substitutionAllowed: currentDetails.substitutionAllowed,
          status: 'Active',
          prescribedDate: prescription.prescribedDate || prescription.prescribed_date || new Date().toISOString().split('T')[0]
        };

        // Add pharmacy info if selected
        if (selectedPharmacy) {
          prescriptionPayload.pharmacyId = selectedPharmacy.id;
          prescriptionPayload.prescriberDeaNumber = normalizedProvider?.deaNumber || normalizedProvider?.dea_number || '';
        }

        console.log('[ePrescribe] Updating prescription:', prescription.id);
        const resultPrescription = await api.updatePrescription(prescription.id, prescriptionPayload);

        // Send electronically to pharmacy if selected
        if (selectedPharmacy) {
          try {
            await api.sendErx(resultPrescription.id);
            console.log('[ePrescribe] Successfully sent to pharmacy');
          } catch (erxError) {
            console.error('[ePrescribe] Failed to send eRx:', erxError);
          }
        }

        if (euErx.enabled && sendEuErx && !resultPrescription.erx_reference) await sendToEuService([resultPrescription.id]);
        addNotification('success', 'Prescription updated successfully');
        if (onSuccess) onSuccess(resultPrescription);
        handleClose();
      } catch (error) {
        console.error('[ePrescribe] Error updating prescription:', error);
        addNotification('alert', `Failed to update prescription: ${error.message}`);
      } finally {
        setLoading(false);
      }
      return;
    }

    // Creating new prescriptions
    if (addedMedications.length === 0) {
      addNotification('alert', 'Please add at least one medication to the prescription');
      return;
    }

    setLoading(true);
    try {
      const createdPrescriptions = [];

      // Create a prescription for each medication
      for (const med of addedMedications) {
        const prescriptionPayload = {
          patientId: patient.id,
          providerId: normalizedProvider.id,
          medicationName: med.medication.drugName || med.medication.drug_name,
          ndcCode: med.medication.manual ? undefined : (med.medication.ndcCode || med.medication.ndc_code),
          dosage: med.details.dosage,
          frequency: med.details.frequency,
          duration: med.details.duration,
          quantity: parseInt(med.details.quantity) || 0,
          refills: parseInt(med.details.refills) || 0,
          instructions: directionsFor(med),
          substitutionAllowed: med.details.substitutionAllowed,
          status: 'Active',
          prescribedDate: new Date().toISOString().split('T')[0]
        };

        // Add pharmacy info if selected
        if (selectedPharmacy) {
          prescriptionPayload.pharmacyId = selectedPharmacy.id;
          prescriptionPayload.prescriberDeaNumber = normalizedProvider?.deaNumber || normalizedProvider?.dea_number || '';
        }

        console.log('[ePrescribe] Creating prescription for:', med.medication.drugName);
        const resultPrescription = await api.createPrescription(prescriptionPayload);
        createdPrescriptions.push(resultPrescription);

        // Send electronically to pharmacy if selected — never a typed item (no drug-list code), and not when printing.
        if (selectedPharmacy && !printAfter && !emailAfter && !med.medication.manual) {
          try {
            await api.sendErx(resultPrescription.id);
            console.log('[ePrescribe] Successfully sent to pharmacy');
          } catch (erxError) {
            console.error('[ePrescribe] Failed to send eRx:', erxError);
          }
        }
      }

      if (euErx.enabled && sendEuErx && !printAfter && !emailAfter) await sendToEuService(createdPrescriptions.map((x) => x.id));
      const typedCount = addedMedications.filter((m) => m.medication.manual).length;
      // Psychiatry: medicines that need blood tests start a monitoring plan on the server.
      const monitoring = [...new Set(createdPrescriptions.flatMap((x) => (x && x.monitoringStarted) || []).map((m) => m.label))];
      if (monitoring.length) addNotification('info', `Monitoring started: ${monitoring.join(', ')}. See the patient's Monitoring tab for the checks due.`);
      if (emailAfter) {
        await sendEmail(createdPrescriptions.map((x) => x.id), emailAfter);
        addNotification('success', `${createdPrescriptions.length} prescription(s) created and emailed to ${emailAfter.to}`);
      } else if (printAfter) {
        await openPrintout(createdPrescriptions.map((x) => x.id));
        addNotification('success', `${createdPrescriptions.length} prescription(s) created and ready to print`);
      } else if (selectedPharmacy) {
        addNotification('success', `${createdPrescriptions.length - typedCount} prescription(s) sent to pharmacy${typedCount ? `; ${typedCount} typed prescription(s) saved to print` : ''}`);
      } else {
        addNotification('success', `${createdPrescriptions.length} prescription(s) created successfully`);
      }

      if (onSuccess) onSuccess(createdPrescriptions);
      handleClose();
    } catch (error) {
      console.error('[ePrescribe] Error submitting prescriptions:', error);
      logError('ePrescribeModal', 'modal', error.message, {
        module: 'EHR',
        patient_id: patient?.id,
        provider_id: normalizedProvider?.id,
      });
      addNotification('alert', `Failed to submit prescriptions: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // The printout: one locked PDF of the prescriptions (GET /api/prescriptions/print).
  const printWindowRef = useRef(null);
  const openPrintout = async (ids) => {
    const r = await apiFetch(`/prescriptions/print?ids=${ids.map(encodeURIComponent).join(',')}`);
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || 'Could not prepare the printout'); }
    const url = URL.createObjectURL(await r.blob());
    const w = printWindowRef.current;
    if (w && !w.closed) w.location.href = url; else window.open(url, '_blank', 'noopener');
  };

  const sendEmail = async (ids, { to, recipient, note }) => {
    const r = await apiFetch('/prescriptions/email', { method: 'POST', body: JSON.stringify({ ids, to, recipient, note }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'The prescription could not be emailed');
    return d;
  };
  const openEmail = () => {
    const pharmacyEmail = selectedPharmacy && (selectedPharmacy.email || '');
    setEmailForm({ recipient: pharmacyEmail ? 'pharmacy' : 'patient', to: pharmacyEmail || patient?.email || '', note: '' });
  };
  const handleEmailPrescriptions = async () => {
    const f = emailForm;
    if (!f || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.to || '')) { addNotification('alert', 'Enter a valid email address'); return; }
    try {
      if (prescription && prescription.id) {
        setLoading(true);
        await sendEmail([prescription.id], f);
        addNotification('success', `Prescription emailed to ${f.to}`);
        setEmailForm(null);
        return;
      }
      if (addedMedications.length === 0) { addNotification('alert', 'Please add at least one medication to email'); return; }
      await handleSubmitPrescriptions({ emailAfter: f });
    } catch (e) {
      addNotification('alert', e.message);
    } finally { setLoading(false); }
  };

  // Print prescriptions: save them (without sending) and open the printout.
  const handlePrintPrescriptions = async () => {
    // Opened now, while the click still counts as the user's, so the browser does not block it.
    try { printWindowRef.current = window.open('', '_blank'); } catch (_) { printWindowRef.current = null; }
    try {
      if (prescription && prescription.id) { await openPrintout([prescription.id]); return; }
      if (addedMedications.length === 0) {
        if (printWindowRef.current) printWindowRef.current.close();
        addNotification('alert', 'Please add at least one medication to print');
        return;
      }
      await handleSubmitPrescriptions({ printAfter: true });
    } catch (e) {
      if (printWindowRef.current) printWindowRef.current.close();
      addNotification('alert', e.message);
    }
  };


  // Content component (shared between modal and inline modes)
  const content = (
    <div className={`${inline ? 'w-full' : 'rounded-xl border max-w-5xl w-full max-h-[90vh]'} overflow-hidden ${inline ? '' : theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`} onClick={e => inline ? null : e.stopPropagation()}>
      {!inline && (
        <div className={`p-6 border-b flex items-center justify-between bg-gradient-to-r from-blue-500/10 to-purple-500/10 ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <div>
            <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              {prescription ? 'Edit Prescription' : 'New ePrescription'}
              {patient && ` for ${patient.firstName || patient.first_name || 'Patient'} ${patient.lastName || patient.last_name || ''}`}
            </h2>
            <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
              {prescription ? 'Update prescription details below' : (addedMedications.length > 0 ? `${addedMedications.length} medication(s) added` : 'Search and add medications below')}
            </p>
          </div>
          <button onClick={handleClose} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-800' : 'hover:bg-gray-100'}`}>
            <X className={`w-5 h-5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
          </button>
        </div>
      )}

      <div className={`${inline ? '' : 'p-6'} overflow-y-auto ${inline ? 'max-h-[800px]' : 'max-h-[calc(90vh-180px)]'}`}>
          {/* Added Medications List */}
          {addedMedications.length > 0 && (
            <div className="mb-6">
              <h3 className={`text-lg font-semibold mb-4 pb-2 border-b ${theme === 'dark' ? 'text-white border-slate-700' : 'text-gray-900 border-gray-300'}`}>
                Medications in Prescription
              </h3>
              <div className="space-y-3">
                {addedMedications.map((med) => (
                  <div key={med.id} className={`p-4 rounded-lg border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-50 border-gray-300'}`}>
                    <div className="flex justify-between items-start">
                      <div className="flex-1">
                        <h4 className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                          {med.medication.genericName || med.medication.brandName || med.medication.drugName}
                          {med.medication.manual && <span className="ml-2 text-xs font-normal px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-500">typed · print only</span>}
                        </h4>
                        {med.medication.composition && <pre className={`text-xs mt-1 whitespace-pre-wrap font-sans ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{med.medication.composition}</pre>}
                        <div className={`text-sm mt-2 space-y-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                          <p><strong>Dosage:</strong> {med.details.dosage}</p>
                          <p><strong>Frequency:</strong> {med.details.frequency}</p>
                          <p><strong>Duration:</strong> {med.details.duration}</p>
                          <p><strong>Quantity:</strong> {med.details.quantity}</p>
                          {med.details.instructions && <p><strong>Instructions:</strong> {med.details.instructions}</p>}
                        </div>
                      </div>
                      <button
                        onClick={() => handleRemoveMedication(med.id)}
                        className={`p-2 rounded-lg hover:bg-red-100 transition-colors ${theme === 'dark' ? 'hover:bg-red-900/20' : ''}`}
                        title="Remove medication"
                      >
                        <X className="w-4 h-4 text-red-500" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Search and Add Medication */}
          <div className="mb-8">
            <h3 className={`text-lg font-semibold mb-4 pb-2 border-b ${theme === 'dark' ? 'text-white border-slate-700' : 'text-gray-900 border-gray-300'}`}>
              {addedMedications.length > 0 ? 'Add Another Medication' : 'Medication'}
            </h3>
            <div className="space-y-4">
              {!prescription && (
                <div className="flex gap-2" role="group" aria-label="How to add the medicine">
                  <button type="button" onClick={() => setManualMode(false)} aria-pressed={!manualMode}
                    className={`px-3 py-1.5 rounded-lg text-sm ${!manualMode ? 'bg-blue-600 text-white' : theme === 'dark' ? 'bg-slate-800 text-slate-300' : 'bg-gray-100 text-gray-700'}`}>Search the drug list</button>
                  <button type="button" onClick={() => { setManualMode(true); setCurrentMedication(null); setSearchQuery(''); setSearchResults([]); }} aria-pressed={manualMode}
                    className={`px-3 py-1.5 rounded-lg text-sm ${manualMode ? 'bg-blue-600 text-white' : theme === 'dark' ? 'bg-slate-800 text-slate-300' : 'bg-gray-100 text-gray-700'}`}>Type it in</button>
                </div>
              )}
              {manualMode && (
                <div className="space-y-3" data-testid="erx-manual">
                  <div>
                    <label className={`block text-sm font-medium mb-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`} htmlFor="erx-manual-name">Medicine or formula *</label>
                    <input id="erx-manual-name" type="text" value={manualMed.name} onChange={(e) => setManualMed({ ...manualMed, name: e.target.value })}
                      placeholder="e.g. Gui Pi Tang granules, or a medicine not in the list"
                      className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-blue-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'}`} />
                  </div>
                  <div>
                    <label className={`block text-sm font-medium mb-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`} htmlFor="erx-manual-composition">Composition (optional — one ingredient per line)</label>
                    <textarea id="erx-manual-composition" rows={4} value={manualMed.composition} onChange={(e) => setManualMed({ ...manualMed, composition: e.target.value })}
                      placeholder={'Huang Qi 12 g\nDang Shen 9 g\nBai Zhu 9 g'}
                      className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-blue-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'}`} />
                  </div>
                  <p className={`text-xs ${theme === 'dark' ? 'text-amber-300' : 'text-amber-700'}`}>Typed prescriptions are not checked for interactions and are printed rather than sent electronically.</p>
                </div>
              )}
              <div className={manualMode ? 'hidden' : ''}>
                <div className="relative">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Start typing medication name or NDC code..."
                    className={`w-full px-4 py-3 pr-10 border rounded-lg focus:outline-none focus:border-blue-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'}`}
                    autoFocus={!manualMode}
                  />
                  {loading && (
                    <div className="absolute right-3 top-1/2 -translate-y-1/2">
                      <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-500"></div>
                    </div>
                  )}
                  {!loading && searchQuery && (
                    <Search className={`absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 ${theme === 'dark' ? 'text-slate-500' : 'text-gray-400'}`} />
                  )}
                </div>
                <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                  Results appear automatically as you type (minimum 2 characters)
                </p>
              </div>

              {!loading && searchQuery && searchQuery.length >= 2 && searchResults.length === 0 && (
                <div className={`text-center py-8 rounded-lg border-2 border-dashed ${theme === 'dark' ? 'border-slate-700 bg-slate-800/50' : 'border-gray-300 bg-gray-50'}`}>
                  <Pill className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
                  <p className={`font-semibold ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    No medications found matching "{searchQuery}"
                  </p>
                  <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    Try a different search term or NDC code
                  </p>
                  {/* A "Troubleshooting" panel used to sit here, telling whoever was
                      prescribing to open the browser console, check that migration 015 had
                      run, and confirm the backend was up on port 3001. That is a
                      developer's checklist on a clinician's screen: none of it is
                      something a prescriber can act on, and spelling out the internals
                      makes an empty search result read as a broken product rather than as
                      a drug that is not in the list. The line above is the part that was
                      actually advice. */}
                </div>
              )}

              {searchResults.length > 0 && (
                <div className="space-y-2">
                  <p className={`text-sm font-medium ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    Found {searchResults.length} medication{searchResults.length !== 1 ? 's' : ''} - Click to select:
                  </p>
                  {searchResults.map((med) => (
                    <div
                      key={med.id}
                      onClick={() => handleSelectMedication(med)}
                      className={`p-4 rounded-lg border-2 cursor-pointer transition-all ${
                        theme === 'dark'
                          ? 'border-slate-700 hover:border-blue-500 hover:bg-slate-800'
                          : 'border-gray-200 hover:border-blue-500 hover:bg-blue-50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <Pill className={`w-5 h-5 ${theme === 'dark' ? 'text-blue-400' : 'text-blue-600'}`} />
                          <div>
                            <h4 className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                              {med.genericName || med.brandName || med.drugName}
                            </h4>
                            <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                              {med.brandName && med.genericName && med.brandName !== med.genericName && `Brand: ${med.brandName} • `}
                              {med.strength} {med.dosageForm}
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          {med.isGeneric && (
                            <span className="px-2 py-1 bg-green-500/20 text-green-700 dark:text-green-400 rounded text-xs">
                              Generic
                            </span>
                          )}
                          {med.controlledSubstance && (
                            <span className="px-2 py-1 bg-red-500/20 text-red-700 dark:text-red-400 rounded text-xs ml-2">
                              C-{med.deaSchedule}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Medication Details Form */}
          <div className="mb-8">
            <h3 className={`text-lg font-semibold mb-4 pb-2 border-b ${theme === 'dark' ? 'text-white border-slate-700' : 'text-gray-900 border-gray-300'}`}>
              Medication Details
            </h3>
            <div className="space-y-6">
              {/* Loading indicator for safety check */}
              {safetyCheckLoading && safetyWarnings.length === 0 && (
                <div className={`p-3 rounded-lg border ${theme === 'dark' ? 'border-blue-700 bg-blue-500/10' : 'border-blue-300 bg-blue-50'}`}>
                  <div className="flex items-center gap-3">
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-500"></div>
                    <p className={`text-sm ${theme === 'dark' ? 'text-blue-400' : 'text-blue-700'}`}>
                      Checking for drug interactions and allergies...
                    </p>
                  </div>
                </div>
              )}

              {/* Safety Warnings */}
              {safetyWarnings.length > 0 && (
                <div className={`p-4 rounded-lg border-2 ${safetyWarnings.some(w => w.severity === 'severe') ? 'border-red-500 bg-red-500/10' : 'border-yellow-500 bg-yellow-500/10'}`}>
                  <div className="flex items-start gap-3">
                    <AlertCircle className={`w-5 h-5 flex-shrink-0 mt-0.5 ${safetyWarnings.some(w => w.severity === 'severe') ? 'text-red-500' : 'text-yellow-500'}`} />
                    <div>
                      <h4 className={`font-semibold ${safetyWarnings.some(w => w.severity === 'severe') ? 'text-red-400' : 'text-yellow-400'}`}>
                        Safety Warnings
                      </h4>
                      <ul className="mt-2 space-y-1">
                        {safetyWarnings.map((warning, idx) => (
                          <li key={idx} className={`text-sm ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                            • {warning.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {currentMedication && (
                <div>
                  <h3 className={`text-lg font-semibold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {currentMedication.genericName || currentMedication.brandName || currentMedication.drugName} - {currentMedication.strength}
                  </h3>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    Dosage *
                  </label>
                  <input
                    type="text"
                    value={currentDetails.dosage}
                    onChange={(e) => setCurrentDetails({ ...currentDetails, dosage: e.target.value })}
                    placeholder="e.g., 500mg"
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-blue-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'}`}
                  />
                </div>

                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    Frequency *
                  </label>
                  <ThemedSelect
                    theme={theme}
                    value={currentDetails.frequency}
                    onChange={(e) => setCurrentDetails({ ...currentDetails, frequency: e.target.value })}
                  >
                    <option value="">Select frequency</option>
                    <option value="Once daily">Once daily</option>
                    <option value="Twice daily">Twice daily (BID)</option>
                    <option value="Three times daily">Three times daily (TID)</option>
                    <option value="Four times daily">Four times daily (QID)</option>
                    <option value="Every 4 hours">Every 4 hours</option>
                    <option value="Every 6 hours">Every 6 hours</option>
                    <option value="Every 8 hours">Every 8 hours</option>
                    <option value="Every 12 hours">Every 12 hours</option>
                    <option value="As needed">As needed (PRN)</option>
                  </ThemedSelect>
                </div>

                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    Duration *
                  </label>
                  <input
                    type="text"
                    value={currentDetails.duration}
                    onChange={(e) => setCurrentDetails({ ...currentDetails, duration: e.target.value })}
                    placeholder="e.g., 30 days"
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-blue-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'}`}
                  />
                </div>

                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    Quantity *
                  </label>
                  <input
                    type="number"
                    value={currentDetails.quantity}
                    onChange={(e) => setCurrentDetails({ ...currentDetails, quantity: e.target.value })}
                    placeholder="30"
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-blue-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'}`}
                  />
                </div>

                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    Refills
                  </label>
                  <ThemedSelect
                    theme={theme}
                    value={currentDetails.refills}
                    onChange={(e) => setCurrentDetails({ ...currentDetails, refills: e.target.value })}
                  >
                    {[0, 1, 2, 3, 4, 5, 6, 11].map(n => (
                      <option key={n} value={n}>{n} {n === 11 ? '(1 year)' : ''}</option>
                    ))}
                  </ThemedSelect>
                </div>

                <div className="col-span-2">
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    Instructions for Patient
                  </label>
                  <textarea
                    value={currentDetails.instructions}
                    onChange={(e) => setCurrentDetails({ ...currentDetails, instructions: e.target.value })}
                    placeholder="Take with food. Avoid alcohol."
                    rows="3"
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-blue-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-50 border-gray-300 text-gray-900'}`}
                  />
                </div>

                <div className="col-span-2">
                  <div className="flex items-center justify-between">
                    <span className={`text-sm font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      Allow generic substitution
                    </span>
                    <button
                      role="switch" aria-checked={!!(currentDetails.substitutionAllowed)}
                      onClick={() => setCurrentDetails({ ...currentDetails, substitutionAllowed: !currentDetails.substitutionAllowed })}
                      className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
                    >
                      {(currentDetails.substitutionAllowed) ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Add to Prescription Button */}
              {!prescription && (
                <div className="flex justify-end mt-6">
                  <button
                    onClick={handleAddMedication}
                    disabled={!currentDetails.dosage || !currentDetails.frequency || !currentDetails.duration}
                    className="px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    Add to Prescription
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Pharmacy Selection */}
          <div className="mb-8">
            <h3 className={`text-lg font-semibold mb-4 pb-2 border-b ${theme === 'dark' ? 'text-white border-slate-700' : 'text-gray-900 border-gray-300'}`}>
              Pharmacy
            </h3>
            <div className="space-y-4">
              {pharmaciesLoading ? (
                <div className="text-center py-8">
                  <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mx-auto"></div>
                  <p className={`mt-4 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Loading pharmacies...</p>
                </div>
              ) : pharmacies.length === 0 ? (
                <div className={`p-8 text-center rounded-lg border-2 border-dashed ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
                  <Building2 className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
                  <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    No pharmacies found. You can still print the prescription.
                  </p>
                </div>
              ) : (
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    Select Pharmacy (Optional)
                  </label>
                  <ThemedSelect
                    theme={theme}
                    value={selectedPharmacy?.id || ''}
                    onChange={(e) => {
                      const pharmacy = pharmacies.find(p => p.id === parseInt(e.target.value));
                      setSelectedPharmacy(pharmacy || null);
                    }}
                  >
                    <option value="">No pharmacy selected (Print only)</option>
                    {pharmacies.map((pharmacy) => (
                      <option key={pharmacy.id} value={pharmacy.id}>
                        {pharmacy.pharmacyName}
                        {(pharmacy.isPreferred || pharmacy.is_preferred) ? ' ⭐ Preferred' : ''}
                        {' - '}
                        {pharmacy.city}, {pharmacy.state}
                        {pharmacy.acceptsErx ? ' (eRx)' : ''}
                      </option>
                    ))}
                  </ThemedSelect>

                  {/* Show selected pharmacy details */}
                  {selectedPharmacy && (
                    <div className={`mt-3 p-4 rounded-lg border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-blue-50 border-blue-200'}`}>
                      <div className="flex items-start gap-3">
                        <Building2 className={`w-5 h-5 mt-0.5 ${theme === 'dark' ? 'text-blue-400' : 'text-blue-600'}`} />
                        <div className="flex-1">
                          <h4 className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                            {selectedPharmacy.pharmacyName}
                            {(selectedPharmacy.isPreferred || selectedPharmacy.is_preferred) && (
                              <span className="ml-2 px-2 py-0.5 bg-green-500/20 text-green-700 dark:text-green-400 rounded text-xs">
                                Preferred
                              </span>
                            )}
                            {selectedPharmacy.acceptsErx && (
                              <span className="ml-2 px-2 py-0.5 bg-blue-500/20 text-blue-700 dark:text-blue-400 rounded text-xs">
                                eRx Enabled
                              </span>
                            )}
                          </h4>
                          <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                            {selectedPharmacy.addressLine1}
                          </p>
                          <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                            {selectedPharmacy.city}, {selectedPharmacy.state} {selectedPharmacy.zipCode}
                          </p>
                          {selectedPharmacy.phone && (
                            <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                              📞 {selectedPharmacy.phone}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Submit Actions */}
          {(addedMedications.length > 0 || prescription) && (
            <div className="mb-8">
              <h3 className={`text-lg font-semibold mb-4 pb-2 border-b ${theme === 'dark' ? 'text-white border-slate-700' : 'text-gray-900 border-gray-300'}`}>
                {prescription ? 'Update Prescription' : 'Submit Prescription'}
              </h3>
              <div className={`p-4 rounded-lg mb-4 ${theme === 'dark' ? 'bg-slate-800' : 'bg-gray-50'}`}>
                <h4 className={`font-semibold mb-3 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  Prescription Summary
                </h4>
                <div className="space-y-2 text-sm">
                  {prescription ? (
                    <>
                      <div className="flex justify-between">
                        <span className={theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}>Medication:</span>
                        <span className={theme === 'dark' ? 'text-white' : 'text-gray-900'}>
                          {currentMedication?.drugName || currentMedication?.drug_name || currentMedication?.genericName || 'N/A'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className={theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}>Dosage:</span>
                        <span className={theme === 'dark' ? 'text-white' : 'text-gray-900'}>{currentDetails.dosage || 'N/A'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className={theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}>Frequency:</span>
                        <span className={theme === 'dark' ? 'text-white' : 'text-gray-900'}>{currentDetails.frequency || 'N/A'}</span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between">
                      <span className={theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}>Total Medications:</span>
                      <span className={theme === 'dark' ? 'text-white' : 'text-gray-900'}>{addedMedications.length}</span>
                    </div>
                  )}
                  {selectedPharmacy && (
                    <div className="flex justify-between pt-2 border-t border-slate-700">
                      <span className={theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}>Pharmacy:</span>
                      <span className={theme === 'dark' ? 'text-white' : 'text-gray-900'}>{selectedPharmacy.pharmacyName}</span>
                    </div>
                  )}
                  {!selectedPharmacy && (
                    <p className={`text-xs italic pt-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                      No pharmacy selected - prescriptions will be created but not sent electronically
                    </p>
                  )}
                </div>
              </div>

              {emailForm && (
                <div className={`mt-6 p-4 rounded-lg border ${theme === 'dark' ? 'border-slate-700 bg-slate-800/50' : 'border-gray-300 bg-gray-50'}`} data-testid="erx-email">
                  <p className={`text-sm font-medium mb-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>Email the prescription (PDF)</p>
                  <div className="flex flex-wrap gap-3 text-sm mb-2">
                    {[['pharmacy', 'Pharmacy', selectedPharmacy && selectedPharmacy.email], ['patient', 'Patient', patient && patient.email], ['other', 'Other address', '']].map(([v, l, addr]) => (
                      <label key={v} className={`flex items-center gap-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                        <input type="radio" name="erx-email-to" checked={emailForm.recipient === v} onChange={() => setEmailForm({ ...emailForm, recipient: v, to: addr || (v === 'other' ? '' : emailForm.to) })} /> {l}
                      </label>
                    ))}
                  </div>
                  <input type="email" aria-label="Email address" value={emailForm.to} onChange={(e) => setEmailForm({ ...emailForm, to: e.target.value })} placeholder="name@example.com"
                    className={`w-full px-3 py-2 border rounded-lg text-sm ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`} />
                  <input type="text" aria-label="Note" value={emailForm.note} onChange={(e) => setEmailForm({ ...emailForm, note: e.target.value })} placeholder="Note (optional) — no clinical details in the email body"
                    className={`w-full mt-2 px-3 py-2 border rounded-lg text-sm ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`} />
                  <div className="flex gap-2 mt-3">
                    <button type="button" onClick={handleEmailPrescriptions} disabled={loading} className="px-4 py-2 rounded-lg text-sm bg-blue-600 text-white disabled:opacity-50 inline-flex items-center gap-1"><Send className="w-4 h-4" /> Send email</button>
                    <button type="button" onClick={() => setEmailForm(null)} className={`px-4 py-2 rounded-lg text-sm ${theme === 'dark' ? 'bg-slate-700 text-white' : 'bg-gray-200 text-gray-900'}`}>Cancel</button>
                  </div>
                </div>
              )}

              {euErx.enabled && (
                <label className={`mt-4 flex items-center gap-2 text-sm ${theme === 'dark' ? 'text-slate-200' : 'text-gray-800'}`} data-testid="eu-erx-toggle">
                  <input type="checkbox" checked={sendEuErx} onChange={(e) => setSendEuErx(e.target.checked)} />
                  Send to {euErx.network}{euErx.simulated ? ' (sandbox: simulated)' : euErx.environment === 'sandbox' ? ' (sandbox)' : ''}
                </label>
              )}
              <div className="flex gap-3 mt-6">
                <button
                  onClick={openEmail}
                  disabled={loading}
                  className={`px-6 py-2 rounded-lg flex items-center gap-2 disabled:opacity-50 ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-white' : 'bg-gray-200 hover:bg-gray-300 text-gray-900'}`}
                  title="Email the prescription as a PDF"
                >
                  <Mail className="w-5 h-5" />
                  Email
                </button>
                <button
                  onClick={handlePrintPrescriptions}
                  disabled={loading}
                  className={`px-6 py-2 rounded-lg flex items-center gap-2 disabled:opacity-50 ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-white' : 'bg-gray-200 hover:bg-gray-300 text-gray-900'}`}
                  title="Print Prescriptions"
                >
                  <Printer className="w-5 h-5" />
                  Print All
                </button>
                <button
                  onClick={handleSubmitPrescriptions}
                  disabled={loading}
                  className="flex-1 px-6 py-2 bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white rounded-lg flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Send className="w-5 h-5" />
                  {prescription ? (
                    selectedPharmacy ? 'Update & Send to Pharmacy' : 'Update Prescription'
                  ) : (
                    selectedPharmacy ? `Send ${addedMedications.length} Prescription(s) to Pharmacy` : `Create ${addedMedications.length} Prescription(s)`
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Remove Prescription Button - Only shown in inline mode */}
          {inline && (
            <button
              type="button"
              onClick={handleClose}
              className={`mt-3 flex items-center gap-2 text-xs font-medium transition-colors ${
                theme === 'dark'
                  ? 'text-red-400 hover:text-red-300'
                  : 'text-red-600 hover:text-red-700'
              }`}
            >
              <Trash2 className="w-3 h-3" />
              Remove Prescription
            </button>
          )}
        </div>
      </div>
    );

  // Return inline or modal version based on prop
  if (inline) {
    return content;
  }

  return (
    <div className={`fixed inset-0 backdrop-blur-sm z-50 flex items-center justify-center p-4 ${theme === 'dark' ? 'bg-black/50' : 'bg-black/30'}`} onClick={handleClose}>
      {content}
    </div>
  );
};

export default EPrescribeModal;
