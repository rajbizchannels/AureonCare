import React, { useState, useEffect, useCallback } from 'react';
import { showToast } from '../utils/toast';
import api from '../api/apiService';
import { useAudit } from '../hooks/useAudit';
import AIIntegrationsSection from '../components/integrations/AIIntegrationsSection';
import VendorConnectionPanel from '../components/integrations/VendorConnectionPanel';
import { VENDOR_GROUPS } from '../constants/adminConstants';

/**
 * Settings › System › Integrations: vendor connections and AI. Telehealth is on Telehealth Setup
 * and Stripe at the platform level (SEC-38).
 *
 * Vendors are grouped (constants/adminConstants VENDOR_GROUPS) so each group is one panel with a
 * vendor dropdown, not a card per vendor: the clearinghouse (Optum / Availity / SSI Group, one in
 * use at a time) and lab & e-prescribing (Surescripts / Labcorp).
 */
const IntegrationsView = ({ theme, t, user }) => {
  const isAdmin = user?.role === 'admin';
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const { logViewAccess } = useAudit();

  useEffect(() => {
    logViewAccess('IntegrationsView', { module: 'Admin' });
  }, [logViewAccess]);

  const fetchIntegrations = useCallback(async () => {
    try {
      const vendorSettings = await api.getVendorIntegrationSettings().catch(() => []);
      setRows(Array.isArray(vendorSettings) ? vendorSettings : []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchIntegrations(); }, [fetchIntegrations]);

  const heading = (
    <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
      {t?.apiAndIntegrations || 'API & Integrations'}
    </h2>
  );
  if (loading || error) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-3">{heading}</div>
        <div className={`text-center py-8 ${error ? (theme === 'dark' ? 'text-red-400' : 'text-red-600') : (theme === 'dark' ? 'text-slate-400' : 'text-gray-600')}`}>
          {error ? `Error loading integrations: ${error}` : 'Loading integrations...'}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className={`bg-gradient-to-br rounded-xl p-4 sm:p-6 border ${theme === 'dark' ? 'from-slate-800/50 to-slate-900/50 border-slate-700/50' : 'from-gray-100/50 to-gray-200/50 border-gray-300/50'}`}>
        <h3 className={`text-lg font-semibold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          {t?.vendorIntegrations || 'Vendor Integrations'}
        </h3>
        {!isAdmin && (
          <p className={`text-sm mb-3 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
            Only an admin can change these connections.
          </p>
        )}
        <div className="space-y-4">
          {Object.entries(VENDOR_GROUPS).map(([key, group]) => (
            <VendorConnectionPanel key={key} groupKey={key} group={group} rows={rows} theme={theme}
              onChanged={fetchIntegrations} notify={(type, msg) => showToast(type, msg)} />
          ))}
        </div>
      </div>

      {/* AI: bring-your-own-key providers, feature switches with cost guidance, review queue */}
      <AIIntegrationsSection theme={theme} t={t} isAdmin={isAdmin} />
    </div>
  );
};

export default IntegrationsView;
