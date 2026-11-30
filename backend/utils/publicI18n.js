// Language for server-rendered public pages (the practice profile at /p/<slug> and its
// "ask to join" pages).
//
// Choice, in order: ?lang=xx (a visitor clicked a footer link; remembered in a cookie),
// the aureoncare_lang cookie (also set by the app's own public pages), the browser's
// Accept-Language header, then English. Same five languages as the app.

const LANGS = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'ar', label: 'العربية', dir: 'rtl' },
];
const CODES = LANGS.map((l) => l.code);
const COOKIE = 'aureoncare_lang';

const STRINGS = {
  en: {
    homeAria: 'AureonCare — sign in, or your home page when signed in', language: 'Language',
    findPractice: 'Find a practice', logoAlt: '{name} logo', specialties: 'Specialties', about: 'About',
    contact: 'Contact', phone: 'Phone', email: 'Email', website: 'Website', locations: 'Locations',
    location: 'Location', providers: 'Providers', languages: 'Languages', bookWith: 'Book with {name}',
    photos: 'Photos',
    footer: 'This page is published by {name} on AureonCare. Providers are listed only with their consent.',
    joinLink: 'Work here? Ask to join this practice',
    notFoundTitle: 'Page not found', notFoundHeading: "This page isn't available",
    notFoundText: 'The practice profile you are looking for does not exist or is not public.',
    signInLink: 'Go to the AureonCare sign-in page',
    joinTitle: 'Ask to join', joinHeading: 'Ask to join {name}',
    joinIntro: "For people who work, or are starting to work, at this practice. We email you a link to confirm your address; the practice's administrators then decide. You get no access until they invite you.",
    firstName: 'First name', lastName: 'Last name', workEmail: 'Work email', yourRole: 'Your role',
    roleDoctor: 'Doctor', roleNurse: 'Nurse', roleStaff: 'Staff (front desk, admin team)',
    sendRequest: 'Send request', backToPractice: 'Back to the practice page',
    joinInvalid: 'Please give your first name, last name and a valid email address.',
    joinError: 'Something went wrong. Please try again later.',
    checkEmailTitle: 'Check your email',
    checkEmailText: 'If {email} can receive mail, we have sent it a link to confirm your request to join {name}. The link works for 24 hours.',
    checkEmailNote: 'The practice sees your request only after you confirm it.',
    linkExpiredTitle: 'Link expired', linkExpiredHeading: 'This link has expired or was already used', askAgain: 'Ask again',
    requestSentTitle: 'Request sent',
    requestSentText: "Thanks — {name}'s administrators will review your request. If they approve it, you will get an invitation by email.",
    verifyError: 'Something went wrong. Please try the link again later.',
    emailSubject: 'Confirm your request to join {name}', emailHeading: 'Confirm your request', emailHello: 'Hello {name},',
    emailBody: "Please confirm that you asked to join <strong>{name}</strong> on AureonCare. The practice's administrators will then review your request.",
    emailPractice: 'Practice', emailRole: 'Role requested', emailButton: 'Confirm my request',
    emailIgnore: 'If you did not ask for this, ignore this email — nothing happens without the confirmation.',
  },
  es: {
    homeAria: 'AureonCare: iniciar sesión o ir a su página de inicio si ya ha iniciado sesión', language: 'Idioma',
    findPractice: 'Buscar una consulta', logoAlt: 'Logotipo de {name}', specialties: 'Especialidades', about: 'Acerca de',
    contact: 'Contacto', phone: 'Teléfono', email: 'Correo electrónico', website: 'Sitio web', locations: 'Ubicaciones',
    location: 'Ubicación', providers: 'Profesionales sanitarios', languages: 'Idiomas', bookWith: 'Reservar con {name}',
    photos: 'Fotos',
    footer: '{name} publica esta página en AureonCare. Los profesionales aparecen solo con su consentimiento.',
    joinLink: '¿Trabaja aquí? Solicite unirse a esta consulta',
    notFoundTitle: 'Página no encontrada', notFoundHeading: 'Esta página no está disponible',
    notFoundText: 'El perfil de la consulta que busca no existe o no es público.',
    signInLink: 'Ir a la página de inicio de sesión de AureonCare',
    joinTitle: 'Solicitar unirse', joinHeading: 'Solicitar unirse a {name}',
    joinIntro: 'Para quienes trabajan, o van a empezar a trabajar, en esta consulta. Le enviaremos un enlace por correo para confirmar su dirección; después decidirán los administradores de la consulta. No tendrá acceso hasta que le inviten.',
    firstName: 'Nombre', lastName: 'Apellidos', workEmail: 'Correo electrónico del trabajo', yourRole: 'Su función',
    roleDoctor: 'Médico', roleNurse: 'Enfermería', roleStaff: 'Personal (recepción, equipo administrativo)',
    sendRequest: 'Enviar solicitud', backToPractice: 'Volver a la página de la consulta',
    joinInvalid: 'Indique su nombre, sus apellidos y una dirección de correo electrónico válida.',
    joinError: 'Se ha producido un error. Inténtelo de nuevo más tarde.',
    checkEmailTitle: 'Revise su correo',
    checkEmailText: 'Si {email} puede recibir correo, le hemos enviado un enlace para confirmar su solicitud para unirse a {name}. El enlace es válido durante 24 horas.',
    checkEmailNote: 'La consulta solo verá su solicitud cuando la haya confirmado.',
    linkExpiredTitle: 'Enlace caducado', linkExpiredHeading: 'Este enlace ha caducado o ya se ha utilizado', askAgain: 'Volver a solicitarlo',
    requestSentTitle: 'Solicitud enviada',
    requestSentText: 'Gracias. Los administradores de {name} revisarán su solicitud. Si la aprueban, recibirá una invitación por correo electrónico.',
    verifyError: 'Se ha producido un error. Vuelva a abrir el enlace más tarde.',
    emailSubject: 'Confirme su solicitud para unirse a {name}', emailHeading: 'Confirme su solicitud', emailHello: 'Hola, {name}:',
    emailBody: 'Confirme que ha solicitado unirse a <strong>{name}</strong> en AureonCare. A continuación, los administradores de la consulta revisarán su solicitud.',
    emailPractice: 'Consulta', emailRole: 'Función solicitada', emailButton: 'Confirmar mi solicitud',
    emailIgnore: 'Si no ha hecho esta solicitud, ignore este correo: no ocurrirá nada sin su confirmación.',
  },
  fr: {
    homeAria: 'AureonCare — se connecter, ou accéder à votre page d’accueil si vous êtes connecté', language: 'Langue',
    findPractice: 'Trouver un cabinet', logoAlt: 'Logo de {name}', specialties: 'Spécialités', about: 'À propos',
    contact: 'Contact', phone: 'Téléphone', email: 'E-mail', website: 'Site web', locations: 'Adresses',
    location: 'Adresse', providers: 'Praticiens', languages: 'Langues', bookWith: 'Prendre rendez-vous avec {name}',
    photos: 'Photos',
    footer: 'Cette page est publiée par {name} sur AureonCare. Les praticiens n’y figurent qu’avec leur accord.',
    joinLink: 'Vous travaillez ici ? Demandez à rejoindre ce cabinet',
    notFoundTitle: 'Page introuvable', notFoundHeading: 'Cette page n’est pas disponible',
    notFoundText: 'Le profil de cabinet que vous recherchez n’existe pas ou n’est pas public.',
    signInLink: 'Aller à la page de connexion AureonCare',
    joinTitle: 'Demander à rejoindre', joinHeading: 'Demander à rejoindre {name}',
    joinIntro: 'Pour les personnes qui travaillent, ou vont commencer à travailler, dans ce cabinet. Nous vous envoyons un lien par e-mail pour confirmer votre adresse ; les administrateurs du cabinet décident ensuite. Vous n’avez aucun accès tant qu’ils ne vous ont pas invité.',
    firstName: 'Prénom', lastName: 'Nom', workEmail: 'E-mail professionnel', yourRole: 'Votre fonction',
    roleDoctor: 'Médecin', roleNurse: 'Infirmier/infirmière', roleStaff: 'Personnel (accueil, équipe administrative)',
    sendRequest: 'Envoyer la demande', backToPractice: 'Retour à la page du cabinet',
    joinInvalid: 'Veuillez indiquer votre prénom, votre nom et une adresse e-mail valide.',
    joinError: 'Une erreur s’est produite. Veuillez réessayer plus tard.',
    checkEmailTitle: 'Consultez vos e-mails',
    checkEmailText: 'Si {email} peut recevoir des e-mails, nous y avons envoyé un lien pour confirmer votre demande pour rejoindre {name}. Le lien est valable 24 heures.',
    checkEmailNote: 'Le cabinet ne voit votre demande qu’une fois que vous l’avez confirmée.',
    linkExpiredTitle: 'Lien expiré', linkExpiredHeading: 'Ce lien a expiré ou a déjà été utilisé', askAgain: 'Refaire la demande',
    requestSentTitle: 'Demande envoyée',
    requestSentText: 'Merci — les administrateurs de {name} vont examiner votre demande. S’ils l’acceptent, vous recevrez une invitation par e-mail.',
    verifyError: 'Une erreur s’est produite. Veuillez rouvrir le lien plus tard.',
    emailSubject: 'Confirmez votre demande pour rejoindre {name}', emailHeading: 'Confirmez votre demande', emailHello: 'Bonjour {name},',
    emailBody: 'Veuillez confirmer que vous avez demandé à rejoindre <strong>{name}</strong> sur AureonCare. Les administrateurs du cabinet examineront ensuite votre demande.',
    emailPractice: 'Cabinet', emailRole: 'Fonction demandée', emailButton: 'Confirmer ma demande',
    emailIgnore: 'Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail : rien ne se passe sans confirmation.',
  },
  de: {
    homeAria: 'AureonCare – anmelden bzw. zur Startseite, wenn Sie angemeldet sind', language: 'Sprache',
    findPractice: 'Praxis finden', logoAlt: 'Logo von {name}', specialties: 'Fachgebiete', about: 'Über uns',
    contact: 'Kontakt', phone: 'Telefon', email: 'E-Mail', website: 'Website', locations: 'Standorte',
    location: 'Standort', providers: 'Behandler', languages: 'Sprachen', bookWith: 'Termin bei {name} buchen',
    photos: 'Fotos',
    footer: 'Diese Seite wird von {name} auf AureonCare veröffentlicht. Behandler werden nur mit ihrer Zustimmung aufgeführt.',
    joinLink: 'Sie arbeiten hier? Beitritt zu dieser Praxis anfragen',
    notFoundTitle: 'Seite nicht gefunden', notFoundHeading: 'Diese Seite ist nicht verfügbar',
    notFoundText: 'Das gesuchte Praxisprofil existiert nicht oder ist nicht öffentlich.',
    signInLink: 'Zur Anmeldeseite von AureonCare',
    joinTitle: 'Beitritt anfragen', joinHeading: 'Beitritt zu {name} anfragen',
    joinIntro: 'Für Personen, die in dieser Praxis arbeiten oder bald anfangen. Wir senden Ihnen einen Link zur Bestätigung Ihrer E-Mail-Adresse; danach entscheiden die Administratoren der Praxis. Sie erhalten erst Zugang, wenn Sie eingeladen werden.',
    firstName: 'Vorname', lastName: 'Nachname', workEmail: 'Geschäftliche E-Mail', yourRole: 'Ihre Funktion',
    roleDoctor: 'Arzt/Ärztin', roleNurse: 'Pflegekraft', roleStaff: 'Mitarbeitende (Empfang, Verwaltung)',
    sendRequest: 'Anfrage senden', backToPractice: 'Zurück zur Praxisseite',
    joinInvalid: 'Bitte geben Sie Vorname, Nachname und eine gültige E-Mail-Adresse an.',
    joinError: 'Etwas ist schiefgelaufen. Bitte versuchen Sie es später erneut.',
    checkEmailTitle: 'Prüfen Sie Ihre E-Mails',
    checkEmailText: 'Falls {email} E-Mails empfangen kann, haben wir einen Link zur Bestätigung Ihrer Beitrittsanfrage für {name} gesendet. Der Link ist 24 Stunden gültig.',
    checkEmailNote: 'Die Praxis sieht Ihre Anfrage erst, nachdem Sie sie bestätigt haben.',
    linkExpiredTitle: 'Link abgelaufen', linkExpiredHeading: 'Dieser Link ist abgelaufen oder wurde bereits verwendet', askAgain: 'Erneut anfragen',
    requestSentTitle: 'Anfrage gesendet',
    requestSentText: 'Vielen Dank – die Administratoren von {name} prüfen Ihre Anfrage. Wenn sie zustimmen, erhalten Sie eine Einladung per E-Mail.',
    verifyError: 'Etwas ist schiefgelaufen. Bitte öffnen Sie den Link später erneut.',
    emailSubject: 'Bestätigen Sie Ihre Beitrittsanfrage für {name}', emailHeading: 'Anfrage bestätigen', emailHello: 'Hallo {name},',
    emailBody: 'bitte bestätigen Sie, dass Sie den Beitritt zu <strong>{name}</strong> auf AureonCare angefragt haben. Anschließend prüfen die Administratoren der Praxis Ihre Anfrage.',
    emailPractice: 'Praxis', emailRole: 'Angefragte Funktion', emailButton: 'Anfrage bestätigen',
    emailIgnore: 'Falls Sie diese Anfrage nicht gestellt haben, ignorieren Sie diese E-Mail – ohne Bestätigung passiert nichts.',
  },
  ar: {
    homeAria: 'AureonCare — تسجيل الدخول، أو صفحتك الرئيسية إذا كنت مسجّل الدخول', language: 'اللغة',
    findPractice: 'ابحث عن عيادة', logoAlt: 'شعار {name}', specialties: 'التخصصات', about: 'نبذة',
    contact: 'التواصل', phone: 'الهاتف', email: 'البريد الإلكتروني', website: 'الموقع الإلكتروني', locations: 'المواقع',
    location: 'الموقع', providers: 'مقدمو الرعاية', languages: 'اللغات', bookWith: 'احجز مع {name}',
    photos: 'الصور',
    footer: 'تنشر {name} هذه الصفحة على AureonCare. لا يُدرج مقدمو الرعاية إلا بموافقتهم.',
    joinLink: 'هل تعمل هنا؟ اطلب الانضمام إلى هذه العيادة',
    notFoundTitle: 'الصفحة غير موجودة', notFoundHeading: 'هذه الصفحة غير متاحة',
    notFoundText: 'ملف العيادة الذي تبحث عنه غير موجود أو غير عام.',
    signInLink: 'الانتقال إلى صفحة تسجيل الدخول في AureonCare',
    joinTitle: 'طلب الانضمام', joinHeading: 'طلب الانضمام إلى {name}',
    joinIntro: 'لمن يعمل في هذه العيادة أو سيبدأ العمل فيها. نرسل إليك رابطًا بالبريد الإلكتروني لتأكيد عنوانك، ثم يقرر مسؤولو العيادة. لن تحصل على أي صلاحية حتى يدعوك المسؤولون.',
    firstName: 'الاسم الأول', lastName: 'اسم العائلة', workEmail: 'البريد الإلكتروني للعمل', yourRole: 'دورك',
    roleDoctor: 'طبيب', roleNurse: 'ممرض/ممرضة', roleStaff: 'موظف (الاستقبال، الفريق الإداري)',
    sendRequest: 'إرسال الطلب', backToPractice: 'العودة إلى صفحة العيادة',
    joinInvalid: 'يرجى إدخال الاسم الأول واسم العائلة وعنوان بريد إلكتروني صالح.',
    joinError: 'حدث خطأ ما. يرجى المحاولة لاحقًا.',
    checkEmailTitle: 'تحقق من بريدك الإلكتروني',
    checkEmailText: 'إذا كان بإمكان {email} استقبال الرسائل، فقد أرسلنا إليه رابطًا لتأكيد طلب انضمامك إلى {name}. الرابط صالح لمدة 24 ساعة.',
    checkEmailNote: 'لن ترى العيادة طلبك إلا بعد أن تؤكده.',
    linkExpiredTitle: 'انتهت صلاحية الرابط', linkExpiredHeading: 'انتهت صلاحية هذا الرابط أو تم استخدامه من قبل', askAgain: 'اطلب مرة أخرى',
    requestSentTitle: 'تم إرسال الطلب',
    requestSentText: 'شكرًا لك — سيراجع مسؤولو {name} طلبك. إذا وافقوا عليه، ستصلك دعوة عبر البريد الإلكتروني.',
    verifyError: 'حدث خطأ ما. يرجى فتح الرابط مرة أخرى لاحقًا.',
    emailSubject: 'أكّد طلب انضمامك إلى {name}', emailHeading: 'أكّد طلبك', emailHello: 'مرحبًا {name}،',
    emailBody: 'يرجى تأكيد أنك طلبت الانضمام إلى <strong>{name}</strong> على AureonCare. سيراجع مسؤولو العيادة طلبك بعد ذلك.',
    emailPractice: 'العيادة', emailRole: 'الدور المطلوب', emailButton: 'تأكيد طلبي',
    emailIgnore: 'إذا لم تطلب ذلك، فتجاهل هذه الرسالة — لن يحدث شيء دون تأكيدك.',
  },
};

const normalize = (v) => {
  const code = String(v || '').trim().toLowerCase().split(/[-_]/)[0];
  return CODES.includes(code) ? code : null;
};

const cookieValue = (header, name) => {
  for (const part of String(header || '').split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      try { return decodeURIComponent(rest.join('=')); } catch { return null; }
    }
  }
  return null;
};

// "fr-CH, fr;q=0.9, en;q=0.8, *;q=0.5" -> first supported by quality.
const fromAcceptLanguage = (header) => String(header || '')
  .split(',')
  .map((part, i) => {
    const [tag, ...params] = part.trim().split(';');
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    return { code: normalize(tag), q: q ? Number(q.slice(2)) || 0 : 1, i };
  })
  .filter((x) => x.code && x.q > 0)
  .sort((a, b) => b.q - a.q || a.i - b.i)[0]?.code || null;

/** The language for this request; remembers an explicit ?lang= choice in a cookie. */
function pickLanguage(req, res) {
  const fromQuery = normalize(req.query && req.query.lang);
  if (fromQuery) {
    if (res && !res.headersSent) {
      res.append('Set-Cookie', `${COOKIE}=${fromQuery}; Path=/; Max-Age=31536000; SameSite=Lax${req.secure ? '; Secure' : ''}`);
    }
    return fromQuery;
  }
  return normalize(cookieValue(req.headers && req.headers.cookie, COOKIE))
    || fromAcceptLanguage(req.headers && req.headers['accept-language']) || 'en';
}

/** Strings for a language, with {placeholders} filled: tr('bookWith', { name }) */
const translator = (lang) => (key, vars = {}) => {
  const s = (STRINGS[lang] && STRINGS[lang][key]) || STRINGS.en[key] || key;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
};

const dirFor = (lang) => (LANGS.find((l) => l.code === lang)?.dir === 'rtl' ? 'rtl' : 'ltr');

module.exports = { LANGS, STRINGS, pickLanguage, translator, dirFor, normalize, fromAcceptLanguage, cookieValue };
