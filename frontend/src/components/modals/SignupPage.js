import React, { useState, useEffect } from 'react';
import { zoneForCountry } from '../../utils/timezones';
import { ArrowLeft, Check, Loader2, Tag, CreditCard, AlertCircle, Mail, Sparkles, ShieldCheck } from 'lucide-react';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';

const useT = () => getTranslations(useOptionalApp()?.language || 'en');

// Prices in the plan's own currency (the platform catalogue decides it).
const money = (amount, currency) => {
  if (amount == null) return '—';
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: String(currency || 'eur').toUpperCase(), maximumFractionDigits: Number(amount) % 1 ? 2 : 0 }).format(Number(amount)); }
  catch { return `${amount} ${String(currency || '').toUpperCase()}`; }
};

/**
 * Self-serve signup: pick a plan, enter details, then either
 *   - start a FREE TRIAL with no card: we email a confirmation link and the workspace (with
 *     sample data, unless declined) is created when it is clicked; or
 *   - pay on Stripe's hosted Checkout (plans the platform has linked to a Stripe price).
 * Card details are never entered here. Nothing is provisioned before the email is confirmed
 * or Stripe's webhook confirms payment.
 */
const SignupPage = ({ theme = 'light', onBack, onSignIn }) => {
  const t = useT();
  const BILLING_LABELS = { monthly: t.monthly || 'monthly', yearly: t.signupYearly || 'yearly' };
  const dark = theme === 'dark';
  const [plans, setPlans] = useState([]);
  const [planId, setPlanId] = useState(null);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  // Set when the email's domain is verified by an existing practice: the sign-up is refused
  // and the person is pointed at that practice instead ({ domain, practiceName, canRequestJoin }).
  const [domainTaken, setDomainTaken] = useState(null);

  const [form, setForm] = useState({
    practiceName: '', firstName: '', lastName: '', email: '',
    password: '', confirmPassword: '', country: '', promoCode: '',
  });
  // US practices (HIPAA covered entities) accept the Business Associate Agreement as they sign up.
  const [baa, setBaa] = useState({ entityAddress: '', signerTitle: '', part2Program: false, confirm: false });
  const isUS = /^us$/i.test(form.country.trim());
  const baaBody = () => (isUS ? {
    baa_version: '1.0', entity_name: form.practiceName.trim(), entity_address: baa.entityAddress.trim(),
    signer_name: `${form.firstName} ${form.lastName}`.trim(), signer_title: baa.signerTitle.trim(),
    notice_email: form.email.trim(), part2_program: baa.part2Program, confirm: baa.confirm,
  } : undefined);
  const [promo, setPromo] = useState(null);
  const [promoError, setPromoError] = useState('');
  const [checkingPromo, setCheckingPromo] = useState(false);
  const [withSamples, setWithSamples] = useState(true);
  const [trialSent, setTrialSent] = useState(null); // { email, trialDays }

  const api = require('../../api/apiService').default;

  // Plans come in the clinic's currency when the platform offers it: the country typed below,
  // else the browser's region (e.g. es-ES → ES). Changing the country reloads them, keeping the
  // same plan tier selected.
  const browserCountry = (() => {
    try { return (new Intl.Locale(navigator.language || '').maximize().region || '').toUpperCase(); } catch { return ''; }
  })();
  const planCountry = /^[A-Za-z]{2}$/.test(form.country) ? form.country.toUpperCase() : browserCountry;
  useEffect(() => {
    let alive = true;
    setLoadingPlans(true);
    api.signupPlans(planCountry)
      .then((p) => {
        if (!alive) return;
        setPlans(p);
        setPlanId((prev) => {
          const prevTier = (plans.find((x) => x.id === prev) || {}).tier;
          const same = prevTier && p.find((x) => x.tier === prevTier);
          // Otherwise start on the first plan with a free trial — the no-card path.
          const first = same || p.find((x) => x.can_trial) || p[0];
          return first ? first.id : null;
        });
      })
      .catch(() => { if (alive) setError(t.signupLoadPlansFailed || 'Could not load plans. Please try again shortly.'); })
      .finally(() => { if (alive) setLoadingPlans(false); });
    return () => { alive = false; };
  }, [planCountry]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const applyPromo = async () => {
    setPromoError(''); setPromo(null);
    if (!form.promoCode.trim()) return;
    setCheckingPromo(true);
    try {
      setPromo(await api.checkPromoCode(form.promoCode.trim()));
    } catch (e) {
      setPromoError(e.message || t.signupPromoInvalid || 'That code is not valid.');
    } finally {
      setCheckingPromo(false);
    }
  };

  const showDomainTaken = (err) => {
    const d = err.details || {};
    setDomainTaken({ domain: d.domain, practiceName: d.practiceName, canRequestJoin: Boolean(d.canRequestJoin) });
    // An alert the person cannot miss, as well as the banner above the form.
    try { window.alert(err.message); } catch { /* no window.alert (tests) */ }
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { /* jsdom */ }
  };

  const submit = async (e, how) => {
    e.preventDefault();
    setError('');
    setDomainTaken(null);
    if (form.password !== form.confirmPassword) return setError(t.signupPasswordsMismatch || 'Passwords do not match.');
    // Mirrors the server-side policy so the customer is told before a round trip; the
    // server enforces it regardless.
    if (form.password.length < 12) return setError(t.signupPasswordTooShort || 'Password must be at least 12 characters.');
    if (isUS) {
      if (!form.firstName.trim() || !form.lastName.trim()) return setError('Enter your first and last name: you sign the Business Associate Agreement.');
      if (!baa.entityAddress.trim() || !baa.signerTitle.trim()) return setError('Enter the practice address and your title for the Business Associate Agreement.');
      if (!baa.confirm) return setError('Accept the Business Associate Agreement to sign up a US practice.');
    }
    const chosen = plans.find((p) => p.id === planId);
    const mode = how || (chosen && (chosen.can_trial || chosen.can_list) ? 'trial' : 'pay');

    setSubmitting(true);
    if (mode === 'trial') {
      try {
        const out = await api.startTrial({
          practiceName: form.practiceName, email: form.email, password: form.password,
          firstName: form.firstName, lastName: form.lastName, planId,
          country: form.country || undefined, timezone: zoneForCountry(form.country, Intl.DateTimeFormat().resolvedOptions().timeZone),
          sampleData: withSamples,
          baa: baaBody(),
        });
        setTrialSent({ email: form.email, trialDays: out.trialDays, listing: out.listing });
      } catch (err) {
        if (err.code === 'domain_verified_elsewhere') showDomainTaken(err);
        setError(err.message || t.signupTrialFailed || 'Could not start the trial. Please try again.');
      } finally { setSubmitting(false); }
      return;
    }
    try {
      const { checkoutUrl } = await api.startSignup({
        practiceName: form.practiceName,
        email: form.email,
        password: form.password,
        firstName: form.firstName,
        lastName: form.lastName,
        planId,
        country: form.country || undefined,
        timezone: zoneForCountry(form.country, Intl.DateTimeFormat().resolvedOptions().timeZone),
        promoCode: promo ? promo.code : undefined,
        baa: baaBody(),
      });
      // Leaves our origin entirely — card entry happens on Stripe.
      window.location.assign(checkoutUrl);
    } catch (err) {
      if (err.code === 'domain_verified_elsewhere') showDomainTaken(err);
      setError(err.message || t.signupFailed || 'Signup failed. Please try again.');
      setSubmitting(false);
    }
  };

  const bg = dark ? 'bg-gray-900' : 'bg-gray-50';
  const card = dark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200';
  const text = dark ? 'text-gray-100' : 'text-gray-900';
  const muted = dark ? 'text-gray-400' : 'text-gray-500';
  const input = `w-full px-3 py-2 rounded-lg border ${dark ? 'bg-gray-900 border-gray-600 text-gray-100' : 'bg-white border-gray-300 text-gray-900'} focus:outline-none focus:ring-2 focus:ring-blue-500`;

  const selected = plans.find((p) => p.id === planId);

  const [sentLinkPre, sentLinkPost] = (t.signupSentLink || 'We sent a link to {email}.').split('{email}');

  if (trialSent) {
    return (
      <div className={`min-h-screen ${bg} py-10 px-4`}>
        <div className={`max-w-md mx-auto p-6 rounded-xl border ${card}`} role="status">
          <Mail className="text-blue-600" size={28} />
          <h1 className={`text-2xl font-semibold mt-3 ${text}`}>{t.signupCheckEmail || 'Check your email'}</h1>
          <p className={`mt-2 ${muted}`}>{sentLinkPre}<strong className={text}>{trialSent.email}</strong>{sentLinkPost} {trialSent.listing
            ? (t.signupClickListing || 'Click it and your free listing is ready in seconds — your public page and online booking requests, free for as long as you like.')
            : (t.signupClickWorkspace || 'Click it and your workspace is ready in seconds — {days} days free, no card needed.').replace('{days}', trialSent.trialDays)}</p>
          <p className={`mt-3 text-sm ${muted}`}>{t.signupLinkNote || 'The link works once, for 24 hours. Nothing there? Check spam, or go back and try again.'}</p>
          {onSignIn && <button type="button" onClick={onSignIn} className="mt-5 text-blue-600 hover:underline text-sm">{t.signupGoToSignIn || 'Go to sign in'}</button>}
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen ${bg} py-10 px-4`}>
      <div className="max-w-4xl mx-auto">
        {onBack && (
          <button onClick={onBack} className={`flex items-center gap-2 mb-6 ${muted} hover:underline`}>
            <ArrowLeft size={16} /> {t.back || 'Back'}
          </button>
        )}

        <h1 className={`text-3xl font-semibold ${text}`}>{t.signupTitle || 'Start your practice on AureonCare'}</h1>
        <p className={`mt-2 ${muted}`}>
          {t.signupSubtitle || 'Your own isolated workspace. Start with a free trial — no card needed — or subscribe straight away.'}
        </p>

        {error && (
          <div role="alert" className="mt-6 flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-red-800">
            <AlertCircle size={18} className="mt-0.5 shrink-0" />
            <div>
              <span>{error}</span>
              {domainTaken && domainTaken.canRequestJoin && (
                <div className="mt-2">
                  <a href={`/join?email=${encodeURIComponent(form.email)}`} className="font-medium underline">
                    {t.signupAskToJoin || 'Ask to join'}{domainTaken.practiceName ? ` ${domainTaken.practiceName}` : ''}
                  </a>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-6 mt-8">
          {/* Plans */}
          <section>
            <h2 className={`font-medium mb-3 ${text}`}>{t.signupChoosePlan || 'Choose a plan'}</h2>
            {loadingPlans ? (
              <div className={`flex items-center gap-2 ${muted}`}><Loader2 className="animate-spin" size={16} /> {t.signupLoadingPlans || 'Loading plans…'}</div>
            ) : plans.length === 0 ? (
              <p className={muted}>{t.signupNoPlans || 'No plans are available for self-serve signup right now.'}</p>
            ) : plans.map((p) => (
              <button
                type="button"
                key={p.id}
                onClick={() => setPlanId(p.id)}
                className={`w-full text-left mb-3 p-4 rounded-xl border-2 transition ${
                  planId === p.id ? 'border-blue-500 ring-2 ring-blue-200' : `${card}`
                }`}
              >
                <div className="flex justify-between items-start">
                  <div>
                    <div className={`font-semibold ${text}`}>{p.display_name || p.name}</div>
                    {p.description && <div className={`text-sm mt-1 ${muted}`}>{p.description}</div>}
                  </div>
                  <div className={`text-right ${text}`}>
                    <div className="text-xl font-semibold">{money(p.price, p.currency)}</div>
                    <div className={`text-xs ${muted}`}>{BILLING_LABELS[p.billing_cycle || 'monthly'] || p.billing_cycle}</div>
                  </div>
                </div>
                {p.included_providers != null && (
                  <div className={`mt-2 text-xs ${muted}`}>
                    {(p.included_providers === 1 ? (t.signupProviderOne || '{n} provider included') : (t.signupProviderOther || '{n} providers included')).replace('{n}', p.included_providers)}{p.extra_provider_price > 0 ? ` ${(t.signupExtraEach || '(+{price} each)').replace('{price}', money(p.extra_provider_price, p.currency))}` : ''}
                    {' · '}{(p.included_locations === 1 ? (t.signupLocationOne || '{n} location') : (t.signupLocationOther || '{n} locations')).replace('{n}', p.included_locations)}{p.extra_location_price > 0 ? ` ${(t.signupExtraEach || '(+{price} each)').replace('{price}', money(p.extra_location_price, p.currency))}` : ''}
                    {' · '}{t.signupUnlimitedStaff || 'unlimited staff'}
                  </div>
                )}
                {p.can_list && (
                  <div className="mt-2 text-xs text-green-600 font-medium">{t.signupFreeListingBadge || 'Free for as long as you like · public page and booking requests'}</div>
                )}
                {p.trial_days > 0 && p.can_trial && (
                  <div className="mt-2 text-xs text-green-600 font-medium">{(t.signupTrialBadge || '{days}-day free trial · no card needed').replace('{days}', p.trial_days)}</div>
                )}
                {planId === p.id && <div className="mt-2 flex items-center gap-1 text-blue-600 text-sm"><Check size={14} /> {t.signupSelected || 'Selected'}</div>}
              </button>
            ))}
          </section>

          {/* Details */}
          <section>
            <h2 className={`font-medium mb-3 ${text}`}>{t.signupYourDetails || 'Your details'}</h2>
            <form onSubmit={(e) => submit(e)} className={`p-5 rounded-xl border ${card} space-y-3`}>
              <input className={input} placeholder={t.signupPracticeName || 'Practice name'} required
                     value={form.practiceName} onChange={set('practiceName')} />
              <div className="grid grid-cols-2 gap-3">
                <input className={input} placeholder={t.signupFirstName || 'First name'} value={form.firstName} onChange={set('firstName')} />
                <input className={input} placeholder={t.signupLastName || 'Last name'} value={form.lastName} onChange={set('lastName')} />
              </div>
              <input className={input} type="email" placeholder={t.signupWorkEmail || 'Work email'} required autoComplete="username"
                     value={form.email} onChange={set('email')} />
              <input className={input} type="password" placeholder={t.signupPasswordPlaceholder || 'Password (12+ characters)'} required
                     autoComplete="new-password" value={form.password} onChange={set('password')} />
              <input className={input} type="password" placeholder={t.signupConfirmPassword || 'Confirm password'} required
                     autoComplete="new-password" value={form.confirmPassword} onChange={set('confirmPassword')} />
              <input className={input} maxLength={2} placeholder={t.signupCountryCode || 'Country code (e.g. US)'}
                     value={form.country} onChange={set('country')} />

              {isUS ? (
                <div className={`rounded-lg border ${card} p-3 space-y-2`}>
                  <div className={`text-sm font-semibold ${text}`}>Business Associate Agreement (HIPAA)</div>
                  <p className={`text-xs ${muted}`}>
                    As a US practice you are a HIPAA covered entity and AureonCare is your business associate. Read the{' '}
                    <a href="/baa.html" target="_blank" rel="noopener noreferrer" className="underline">Business Associate Agreement</a>{' '}
                    and sign it for <strong>{form.practiceName.trim() || 'your practice'}</strong> as {`${form.firstName} ${form.lastName}`.trim() || 'the person signing up'}.
                  </p>
                  <input className={input} placeholder="Practice legal address (street, city, state, ZIP)" required
                         value={baa.entityAddress} onChange={(e) => setBaa({ ...baa, entityAddress: e.target.value })} />
                  <input className={input} placeholder="Your title (e.g. Practice owner, Medical director)" required
                         value={baa.signerTitle} onChange={(e) => setBaa({ ...baa, signerTitle: e.target.value })} />
                  <label className={`flex items-start gap-2 text-xs ${muted}`}>
                    <input type="checkbox" className="mt-0.5" checked={baa.part2Program} onChange={(e) => setBaa({ ...baa, part2Program: e.target.checked })} />
                    <span>We are a 42 CFR Part 2 program (substance use disorder treatment): section 6 applies.</span>
                  </label>
                  <label className={`flex items-start gap-2 text-sm ${text}`}>
                    <input type="checkbox" className="mt-1" checked={baa.confirm} onChange={(e) => setBaa({ ...baa, confirm: e.target.checked })} />
                    <span>I accept the Business Associate Agreement (version 1.0) for the practice and am authorised to sign it.</span>
                  </label>
                </div>
              ) : null}

              <div className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${card} ${text}`} role="note" data-testid="signup-mfa-notice">
                <ShieldCheck size={18} className="mt-0.5 shrink-0 text-cyan-600" aria-hidden="true" />
                <span>
                  <strong>Two-factor authentication is required.</strong> The first time you and each colleague sign in,
                  you&apos;ll set up an authenticator app on your phone (Google or Microsoft Authenticator, 1Password, Authy
                  or similar) and save a set of recovery codes. After that, signing in asks for your password and a
                  6-digit code. This protects your patients&apos; records and cannot be switched off.
                </span>
              </div>

              {selected && selected.can_trial && !selected.can_list ? (
                <label className={`flex items-start gap-2 text-sm ${muted}`}>
                  <input type="checkbox" className="mt-1" checked={withSamples} onChange={(e) => setWithSamples(e.target.checked)} />
                  <span>{t.signupSampleData || 'Add sample patients, appointments, services and stock so I can explore. You can remove them any time.'}</span>
                </label>
              ) : null}

              {selected && selected.can_checkout ? (<>
              <div className="flex gap-2">
                <input className={input} placeholder={t.signupCouponPlaceholder || 'Coupon code (optional)'}
                       value={form.promoCode} onChange={set('promoCode')} />
                <button type="button" onClick={applyPromo} disabled={checkingPromo}
                        className={`px-3 rounded-lg border ${card} ${text} shrink-0`}>
                  {checkingPromo ? <Loader2 className="animate-spin" size={16} /> : (t.signupApply || 'Apply')}
                </button>
              </div>
              {promo && (
                <div className="flex items-center gap-2 text-sm text-green-700">
                  <Tag size={14} />
                  {(promo.durationInMonths
                    ? (t.signupPromoAppliedMonths || '{off} for {months} months applied.')
                    : promo.duration === 'forever'
                      ? (t.signupPromoAppliedForever || '{off}, forever applied.')
                      : (t.signupPromoApplied || '{off} applied.'))
                    .replace('{off}', promo.percentOff
                      ? (t.signupPercentOff || '{value}% off').replace('{value}', promo.percentOff)
                      : (t.signupAmountOff || '{value} off').replace('{value}', money(promo.amountOff, selected && selected.currency)))
                    .replace('{months}', promo.durationInMonths)}
                </div>
              )}
              {promoError && <div className="text-sm text-red-600">{promoError}</div>}
              </>) : null}

              {selected && selected.can_list ? (
                <button type="submit" disabled={submitting || !planId || loadingPlans}
                        className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 text-white font-medium disabled:opacity-60">
                  {submitting ? <Loader2 className="animate-spin" size={16} /> : <Sparkles size={16} />}
                  {submitting ? (t.signupCreating || 'Creating…') : (t.signupCreateListing || 'Create my free listing')}
                </button>
              ) : null}
              {selected && selected.can_trial ? (
                <button type="submit" disabled={submitting || !planId || loadingPlans}
                        className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 text-white font-medium disabled:opacity-60">
                  {submitting ? <Loader2 className="animate-spin" size={16} /> : <Sparkles size={16} />}
                  {submitting ? (t.signupStarting || 'Starting…') : (t.signupStartTrial || 'Start {days}-day free trial — no card').replace('{days}', selected.trial_days)}
                </button>
              ) : null}
              {selected && selected.can_checkout ? (
                <button type={selected.can_trial ? 'button' : 'submit'} onClick={selected.can_trial ? (e) => submit(e, 'pay') : undefined}
                        disabled={submitting || !planId || loadingPlans}
                        className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-lg font-medium disabled:opacity-60 ${selected.can_trial ? `border ${card} ${text}` : 'bg-blue-600 text-white'}`}>
                  {submitting && !selected.can_trial ? <Loader2 className="animate-spin" size={16} /> : <CreditCard size={16} />}
                  {(selected.billing_cycle === 'yearly' ? (t.signupSubscribeYear || 'Subscribe now — {price} / year') : (t.signupSubscribeMonth || 'Subscribe now — {price} / month')).replace('{price}', money(selected.price, selected.currency))}
                </button>
              ) : null}
              <p className={`text-xs text-center ${muted}`}>
                {selected && selected.can_list ? (t.signupNoteListing || 'No card, no end date. Start a free trial of a paid plan from inside the app whenever you like.')
                  : selected && selected.can_checkout ? (t.signupNoteStripe || 'Payment is handled by Stripe. Your card details never reach our servers.') : (t.signupNoteTrial || 'No card needed for the trial. Choose a plan inside the app when you are ready.')}
              </p>
              {onSignIn && (
                <p className={`text-sm text-center ${muted}`}>
                  {t.signupHaveAccount || 'Already have an account?'}{' '}
                  <button type="button" onClick={onSignIn} className="text-blue-600 hover:underline">{t.directorySignIn || 'Sign in'}</button>
                </p>
              )}
            </form>
          </section>
        </div>
      </div>
    </div>
  );
};

export default SignupPage;
