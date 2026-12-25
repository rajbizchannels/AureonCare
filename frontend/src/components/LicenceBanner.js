import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import useSelfHosted from '../hooks/useSelfHosted';

// On an installed server: a strip across the top when the licence is ending, has ended or is
// missing. Hidden in the cloud. Administrators can dismiss "ending soon" for the session.
const LicenceBanner = ({ api, user, onOpenLicence }) => {
  const sh = useSelfHosted();
  const [info, setInfo] = useState(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!sh || !sh.selfHosted || !user) return;
    api.getLicence().then(setInfo).catch(() => {});
  }, [sh, user, api]);
  if (!info || hidden || ['valid'].includes(info.state)) return null;
  const severe = ['expired', 'missing', 'invalid'].includes(info.state);
  const isAdmin = user && ['admin', 'super_admin'].includes(user.role);
  return (
    <div role="status" className={`w-full px-4 py-2 text-sm flex items-center gap-3 ${severe ? 'bg-red-600 text-white' : 'bg-amber-100 text-amber-900'}`}>
      <AlertTriangle className="w-4 h-4 flex-shrink-0" />
      <span className="flex-1">{info.message}</span>
      {isAdmin && onOpenLicence && (
        <button type="button" onClick={onOpenLicence} className="underline font-medium">Open Licence</button>
      )}
      {!severe && (
        <button type="button" onClick={() => setHidden(true)} aria-label="Dismiss"><X className="w-4 h-4" /></button>
      )}
    </div>
  );
};

export default LicenceBanner;
