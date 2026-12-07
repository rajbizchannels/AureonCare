/*
 * Language for the static public pages (about.html, privacy.html, terms.html).
 *
 * Same rules as the app's own public pages (src/utils/language.js): ?lang=xx, then a
 * language the visitor picked before (saved in localStorage and the aureoncare_lang
 * cookie, shared with the app and the server-rendered practice profiles), then the
 * browser's languages, then English.
 *
 * Elements marked data-i18n="key" have their content replaced when a translation exists;
 * the English already in the page is kept for English and as the fallback.
 * #ac-lang-notice is shown (outside English) with the "English only" notice used on the
 * legal pages, and #ac-lang-switch gets the language picker.
 */
(function () {
  'use strict';

  var LANGS = [
    { code: 'en', label: 'English' },
    { code: 'es', label: 'Español' },
    { code: 'fr', label: 'Français' },
    { code: 'de', label: 'Deutsch' },
    { code: 'ar', label: 'العربية', dir: 'rtl' }
  ];
  var CODES = LANGS.map(function (l) { return l.code; });
  var STORAGE_KEY = 'aureoncare.language';
  var COOKIE = 'aureoncare_lang';

  var T = {
    es: {
      language: 'Idioma',
      legalNotice: 'Este documento solo está disponible en inglés. Estamos preparando una traducción.',
      footSignIn: 'Iniciar sesión',
      footAbout: 'Acerca de AureonCare',
      footPrivacyHipaa: 'Política de privacidad y aviso HIPAA',
      footPrivacy: 'Política de privacidad',
      footTerms: 'Términos del servicio',
      footDpa: 'Acuerdo de tratamiento de datos',
      footSubprocessors: 'Subencargados',
      footRights: '&copy; RAJ Technologies. AureonCare es un producto de RAJ Technologies. Todos los derechos reservados.',
      aboutTitle: 'AureonCare: software de gestión de consultas y telesalud para clínicas médicas',
      heroTitle: 'Software de gestión de consultas y telesalud para clínicas médicas',
      heroText: 'AureonCare es una plataforma web que los profesionales sanitarios y el personal de las clínicas usan para gestionar su consulta a diario: programar citas, mantener las historias clínicas, recetar electrónicamente, enviar reclamaciones a las aseguradoras y realizar videoconsultas de telesalud con los pacientes.',
      heroCta: 'Iniciar sesión en AureonCare',
      whatTitle: 'Qué hace AureonCare',
      f1Title: 'Programación de citas',
      f1Text: 'Los profesionales gestionan su disponibilidad, los pacientes reservan en línea y el personal gestiona las listas de espera y los recordatorios.',
      f2Title: 'Historias clínicas',
      f2Text: 'Notas clínicas, diagnósticos, documentos médicos e historial guardados en un sistema de registros alineado con HIPAA.',
      f3Title: 'Consultas de telesalud',
      f3Text: 'Los profesionales inician videoconsultas seguras con los pacientes directamente desde la cita.',
      f4Title: 'Receta electrónica',
      f4Text: 'Las recetas se crean y se envían a la farmacia preferida del paciente.',
      f5Title: 'Facturación y reclamaciones',
      f5Text: 'Facturas, reclamaciones a aseguradoras, registro de pagos y estados de cuenta de los pacientes.',
      f6Title: 'Portal del paciente',
      f6Text: 'Los pacientes ven sus próximas citas, recetas e historiales, y se unen a las sesiones de telesalud.',
      googleTitle: 'Cómo usa AureonCare las API de Google',
      googleText: 'Conectar una cuenta de Google a AureonCare es opcional. Un administrador de la clínica puede conectar una para que las citas de telesalud reservadas en AureonCare reciban automáticamente un enlace de videollamada de Google Meet. La conexión se realiza una sola vez, desde <strong>Administración&nbsp;&rarr;&nbsp;Integraciones&nbsp;&rarr;&nbsp;Google&nbsp;Meet</strong>, y se puede revocar en cualquier momento desde la misma pantalla.',
      scopeHeader: 'Permiso solicitado',
      whyHeader: 'Por qué lo necesita AureonCare',
      scopeCalendar: 'Para crear un evento de Google Calendar con un enlace de conferencia de Meet cuando un profesional programa una cita de telesalud. AureonCare solo crea y gestiona los eventos que ha generado; no lee, modifica ni elimina los eventos que el usuario ya tenía en su calendario.',
      scopeMeet: 'Para crear el espacio de Meet de una sesión de telesalud, obtener su enlace de acceso para que el profesional y el paciente entren en la consulta desde AureonCare, y cerrar el espacio cuando termina la sesión. El acceso se limita a los espacios de Meet creados por AureonCare.',
      googleData: 'AureonCare no graba las reuniones, no accede a su contenido ni a la lista de participantes, y no lee calendarios ni contactos ajenos a las citas que ha creado. Los datos de usuario de Google nunca se venden, no se comparten con terceros y no se usan para publicidad ni para entrenar modelos de IA. Los tokens de OAuth se guardan cifrados y se eliminan en cuanto el administrador desconecta la integración.',
      whoTitle: 'Quién usa AureonCare',
      who1: '<strong>Médicos y profesionales clínicos</strong>: atienden a los pacientes, documentan las consultas y recetan medicamentos',
      who2: '<strong>Administradores de la clínica</strong>: gestionan las cuentas del personal, las integraciones y la configuración de la consulta',
      who3: '<strong>Personal de recepción y facturación</strong>: reservan citas, verifican seguros y procesan pagos',
      who4: '<strong>Pacientes</strong>: reservan citas, consultan sus historiales y se unen a las sesiones de telesalud desde el portal del paciente',
      contactTitle: 'Contacto',
      contactText: 'Para preguntas sobre esta aplicación, el tratamiento de datos o la integración con Google, escriba a <a href="mailto:support@aureoncare.tech" style="color:#16a34a">support@aureoncare.tech</a>.'
    },
    fr: {
      language: 'Langue',
      legalNotice: 'Ce document est disponible en anglais uniquement. Une traduction est en préparation.',
      footSignIn: 'Se connecter',
      footAbout: 'À propos d’AureonCare',
      footPrivacyHipaa: 'Politique de confidentialité et avis HIPAA',
      footPrivacy: 'Politique de confidentialité',
      footTerms: 'Conditions d’utilisation',
      footDpa: 'Accord de traitement des données',
      footSubprocessors: 'Sous-traitants ultérieurs',
      footRights: '&copy; RAJ Technologies. AureonCare est un produit de RAJ Technologies. Tous droits réservés.',
      aboutTitle: 'AureonCare : logiciel de gestion de cabinet et de téléconsultation pour les cliniques médicales',
      heroTitle: 'Logiciel de gestion de cabinet et de téléconsultation pour les cliniques médicales',
      heroText: 'AureonCare est une plateforme web que les praticiens et le personnel des cliniques utilisent pour gérer leur cabinet au quotidien : prise de rendez-vous, tenue des dossiers patients, prescription électronique, envoi des demandes de remboursement aux assureurs et téléconsultations vidéo avec les patients.',
      heroCta: 'Se connecter à AureonCare',
      whatTitle: 'Ce que fait AureonCare',
      f1Title: 'Prise de rendez-vous',
      f1Text: 'Les praticiens gèrent leurs disponibilités, les patients réservent en ligne et le personnel gère les listes d’attente et les rappels.',
      f2Title: 'Dossiers patients',
      f2Text: 'Notes cliniques, diagnostics, documents médicaux et antécédents conservés dans un système de dossiers conforme aux exigences HIPAA.',
      f3Title: 'Téléconsultations',
      f3Text: 'Les praticiens lancent des consultations vidéo sécurisées avec les patients directement depuis le rendez-vous.',
      f4Title: 'Prescription électronique',
      f4Text: 'Les ordonnances sont créées et transmises à la pharmacie choisie par le patient.',
      f5Title: 'Facturation et remboursements',
      f5Text: 'Factures, demandes de remboursement, imputation des paiements et relevés des patients.',
      f6Title: 'Portail patient',
      f6Text: 'Les patients consultent leurs prochains rendez-vous, ordonnances et dossiers, et rejoignent les téléconsultations.',
      googleTitle: 'Comment AureonCare utilise les API Google',
      googleText: 'Associer un compte Google à AureonCare est facultatif. Un administrateur de la clinique peut en associer un pour que les téléconsultations réservées dans AureonCare reçoivent automatiquement un lien vidéo Google Meet. L’association se fait une seule fois, depuis <strong>Administration&nbsp;&rarr;&nbsp;Intégrations&nbsp;&rarr;&nbsp;Google&nbsp;Meet</strong>, et peut être révoquée à tout moment depuis le même écran.',
      scopeHeader: 'Autorisation demandée',
      whyHeader: 'Pourquoi AureonCare en a besoin',
      scopeCalendar: 'Pour créer un événement Google Agenda contenant un lien de visioconférence Meet lorsqu’un praticien planifie une téléconsultation. AureonCare ne crée et ne gère que les événements qu’il a lui-même générés ; il ne lit, ne modifie ni ne supprime les événements existants de l’utilisateur.',
      scopeMeet: 'Pour créer l’espace Meet d’une téléconsultation, récupérer son lien pour que le praticien et le patient rejoignent la consultation depuis AureonCare, et fermer l’espace à la fin de la séance. L’accès est limité aux espaces Meet créés par AureonCare.',
      googleData: 'AureonCare n’enregistre pas les réunions, n’accède ni à leur contenu ni à la liste des participants, et ne lit pas les agendas ou contacts sans rapport avec les rendez-vous qu’il a créés. Les données utilisateur Google ne sont jamais vendues, partagées avec des tiers, ni utilisées pour la publicité ou l’entraînement de modèles d’IA. Les jetons OAuth sont chiffrés et supprimés dès que l’administrateur déconnecte l’intégration.',
      whoTitle: 'Qui utilise AureonCare',
      who1: '<strong>Médecins et praticiens</strong> : reçoivent les patients, documentent les consultations, prescrivent des médicaments',
      who2: '<strong>Administrateurs de la clinique</strong> : gèrent les comptes du personnel, les intégrations et les paramètres du cabinet',
      who3: '<strong>Personnel d’accueil et de facturation</strong> : prennent les rendez-vous, vérifient les assurances, traitent les paiements',
      who4: '<strong>Patients</strong> : réservent des rendez-vous, consultent leurs dossiers et rejoignent les téléconsultations depuis le portail patient',
      contactTitle: 'Contact',
      contactText: 'Pour toute question sur cette application, le traitement des données ou l’intégration Google, écrivez à <a href="mailto:support@aureoncare.tech" style="color:#16a34a">support@aureoncare.tech</a>.'
    },
    de: {
      language: 'Sprache',
      legalNotice: 'Dieses Dokument ist nur auf Englisch verfügbar. Eine Übersetzung ist in Vorbereitung.',
      footSignIn: 'Anmelden',
      footAbout: 'Über AureonCare',
      footPrivacyHipaa: 'Datenschutzerklärung & HIPAA-Hinweis',
      footPrivacy: 'Datenschutzerklärung',
      footTerms: 'Nutzungsbedingungen',
      footDpa: 'Auftragsverarbeitungsvertrag',
      footSubprocessors: 'Unterauftragsverarbeiter',
      footRights: '&copy; RAJ Technologies. AureonCare ist ein Produkt von RAJ Technologies. Alle Rechte vorbehalten.',
      aboutTitle: 'AureonCare – Praxisverwaltungs- und Telemedizin-Software für Arztpraxen',
      heroTitle: 'Praxisverwaltungs- und Telemedizin-Software für Arztpraxen',
      heroText: 'AureonCare ist eine webbasierte Plattform, mit der Behandler und Praxisteams ihren Praxisalltag organisieren: Termine planen, Patientenakten führen, Medikamente elektronisch verordnen, Abrechnungsanträge an Versicherungen senden und Videosprechstunden mit Patienten durchführen.',
      heroCta: 'Bei AureonCare anmelden',
      whatTitle: 'Was AureonCare leistet',
      f1Title: 'Terminplanung',
      f1Text: 'Behandler verwalten ihre Verfügbarkeit, Patienten buchen online, und das Praxisteam kümmert sich um Wartelisten und Erinnerungen.',
      f2Title: 'Patientenakten',
      f2Text: 'Klinische Notizen, Diagnosen, medizinische Dokumente und Verlauf in einem HIPAA-konformen Aktensystem.',
      f3Title: 'Videosprechstunden',
      f3Text: 'Behandler starten sichere Videosprechstunden mit Patienten direkt aus dem Termin heraus.',
      f4Title: 'E-Rezept',
      f4Text: 'Rezepte werden erstellt und an die bevorzugte Apotheke des Patienten übermittelt.',
      f5Title: 'Abrechnung & Anträge',
      f5Text: 'Rechnungen, Abrechnungsanträge an Versicherungen, Zahlungsbuchungen und Patientenkontoauszüge.',
      f6Title: 'Patientenportal',
      f6Text: 'Patienten sehen anstehende Termine, Rezepte und Unterlagen und nehmen an Videosprechstunden teil.',
      googleTitle: 'Wie AureonCare Google-APIs nutzt',
      googleText: 'Die Verbindung eines Google-Kontos mit AureonCare ist optional. Ein Praxisadministrator kann ein Konto verbinden, damit in AureonCare gebuchte Videosprechstunden automatisch einen Google-Meet-Link erhalten. Die Verbindung wird einmalig unter <strong>Verwaltung&nbsp;&rarr;&nbsp;Integrationen&nbsp;&rarr;&nbsp;Google&nbsp;Meet</strong> hergestellt und kann dort jederzeit widerrufen werden.',
      scopeHeader: 'Angeforderte Berechtigung',
      whyHeader: 'Wozu AureonCare sie benötigt',
      scopeCalendar: 'Um einen Google-Kalender-Termin mit Meet-Konferenzlink zu erstellen, wenn ein Behandler eine Videosprechstunde plant. AureonCare erstellt und verwaltet nur selbst erzeugte Termine – bestehende Kalendereinträge des Nutzers werden weder gelesen noch geändert oder gelöscht.',
      scopeMeet: 'Um den Meet-Raum für eine Videosprechstunde zu erstellen, seinen Beitrittslink abzurufen, damit Behandler und Patient die Sprechstunde aus AureonCare betreten können, und den Raum nach der Sitzung zu schließen. Der Zugriff ist auf von AureonCare erstellte Meet-Räume beschränkt.',
      googleData: 'AureonCare zeichnet keine Besprechungen auf, greift weder auf deren Inhalte noch auf Teilnehmerlisten zu und liest keine Kalender oder Kontakte, die nicht zu selbst erstellten Terminen gehören. Google-Nutzerdaten werden niemals verkauft, an Dritte weitergegeben oder für Werbung oder das Training von KI-Modellen verwendet. OAuth-Tokens werden verschlüsselt gespeichert und sofort gelöscht, wenn der Administrator die Integration trennt.',
      whoTitle: 'Wer AureonCare nutzt',
      who1: '<strong>Ärztinnen, Ärzte und Behandler</strong> – behandeln Patienten, dokumentieren Besuche, verordnen Medikamente',
      who2: '<strong>Praxisadministratoren</strong> – verwalten Mitarbeiterkonten, Integrationen und Praxiseinstellungen',
      who3: '<strong>Empfangs- und Abrechnungsteam</strong> – bucht Termine, prüft Versicherungen, verarbeitet Zahlungen',
      who4: '<strong>Patienten</strong> – buchen Termine, sehen ihre Unterlagen ein und nehmen über das Patientenportal an Videosprechstunden teil',
      contactTitle: 'Kontakt',
      contactText: 'Bei Fragen zu dieser Anwendung, zum Umgang mit Daten oder zur Google-Integration wenden Sie sich an <a href="mailto:support@aureoncare.tech" style="color:#16a34a">support@aureoncare.tech</a>.'
    },
    ar: {
      language: 'اللغة',
      legalNotice: 'هذه الوثيقة متاحة باللغة الإنجليزية فقط. الترجمة قيد الإعداد.',
      footSignIn: 'تسجيل الدخول',
      footAbout: 'حول AureonCare',
      footPrivacyHipaa: 'سياسة الخصوصية وإشعار HIPAA',
      footPrivacy: 'سياسة الخصوصية',
      footTerms: 'شروط الخدمة',
      footDpa: 'اتفاقية معالجة البيانات',
      footSubprocessors: 'المعالجون الفرعيون',
      footRights: '&copy; RAJ Technologies. AureonCare منتج من RAJ Technologies. جميع الحقوق محفوظة.',
      aboutTitle: 'AureonCare — برنامج إدارة العيادات والرعاية عن بُعد للعيادات الطبية',
      heroTitle: 'برنامج إدارة العيادات والرعاية عن بُعد للعيادات الطبية',
      heroText: 'AureonCare منصة على الويب يستخدمها مقدمو الرعاية الصحية وموظفو العيادات لإدارة عملهم اليومي: جدولة المواعيد، والاحتفاظ بسجلات المرضى، وإصدار الوصفات الإلكترونية، وتقديم المطالبات إلى شركات التأمين، وإجراء زيارات الرعاية عن بُعد بالفيديو مع المرضى.',
      heroCta: 'تسجيل الدخول إلى AureonCare',
      whatTitle: 'ما يقدمه AureonCare',
      f1Title: 'جدولة المواعيد',
      f1Text: 'يدير مقدمو الرعاية أوقات توفرهم، ويحجز المرضى عبر الإنترنت، ويتولى الموظفون قوائم الانتظار والتذكيرات.',
      f2Title: 'سجلات المرضى',
      f2Text: 'الملاحظات السريرية والتشخيصات والمستندات الطبية والتاريخ المرضي محفوظة في نظام سجلات متوافق مع HIPAA.',
      f3Title: 'زيارات الرعاية عن بُعد',
      f3Text: 'يبدأ الأطباء استشارات فيديو آمنة مع المرضى مباشرة من سجل الموعد.',
      f4Title: 'الوصفات الإلكترونية',
      f4Text: 'تُنشأ الوصفات وتُرسل إلى الصيدلية التي يفضلها المريض.',
      f5Title: 'الفوترة والمطالبات',
      f5Text: 'الفواتير ومطالبات التأمين وترحيل المدفوعات وكشوف حساب المرضى.',
      f6Title: 'بوابة المريض',
      f6Text: 'يطّلع المرضى على زياراتهم القادمة ووصفاتهم وسجلاتهم، وينضمون إلى جلسات الرعاية عن بُعد.',
      googleTitle: 'كيف يستخدم AureonCare واجهات Google البرمجية',
      googleText: 'ربط حساب Google بـ AureonCare اختياري. يمكن لمسؤول العيادة ربط حساب حتى تحصل مواعيد الرعاية عن بُعد المحجوزة في AureonCare تلقائيًا على رابط فيديو من Google Meet. يتم الربط مرة واحدة من <strong>الإدارة&nbsp;&larr;&nbsp;التكاملات&nbsp;&larr;&nbsp;Google&nbsp;Meet</strong>، ويمكن إلغاؤه في أي وقت من الشاشة نفسها.',
      scopeHeader: 'الصلاحية المطلوبة',
      whyHeader: 'سبب حاجة AureonCare إليها',
      scopeCalendar: 'لإنشاء حدث في تقويم Google يتضمن رابط مؤتمر Meet عندما يجدول الطبيب موعد رعاية عن بُعد. لا ينشئ AureonCare ولا يدير إلا الأحداث التي أنشأها بنفسه، ولا يقرأ أحداث التقويم الموجودة لدى المستخدم ولا يعدّلها ولا يحذفها.',
      scopeMeet: 'لإنشاء مساحة Meet لجلسة الرعاية عن بُعد، والحصول على رابط الانضمام حتى يدخل مقدم الرعاية والمريض الزيارة من AureonCare، وإنهاء المساحة عند انتهاء الجلسة. يقتصر الوصول على مساحات Meet التي أنشأها AureonCare.',
      googleData: 'لا يسجّل AureonCare الاجتماعات، ولا يصل إلى محتواها أو قوائم المشاركين، ولا يقرأ التقويمات أو جهات الاتصال غير المرتبطة بالمواعيد التي أنشأها. لا تُباع بيانات مستخدمي Google أبدًا، ولا تُشارك مع أطراف ثالثة، ولا تُستخدم للإعلانات أو لتدريب نماذج الذكاء الاصطناعي. تُخزّن رموز OAuth مشفّرة وتُحذف فور فصل المسؤول للتكامل.',
      whoTitle: 'من يستخدم AureonCare',
      who1: '<strong>الأطباء ومقدمو الرعاية</strong> — يستشيرون المرضى ويوثّقون الزيارات ويصفون الأدوية',
      who2: '<strong>مسؤولو العيادات</strong> — يديرون حسابات الموظفين والتكاملات وإعدادات العيادة',
      who3: '<strong>موظفو الاستقبال والفوترة</strong> — يحجزون المواعيد ويتحققون من التأمين ويعالجون المدفوعات',
      who4: '<strong>المرضى</strong> — يحجزون الزيارات ويطّلعون على سجلاتهم وينضمون إلى جلسات الرعاية عن بُعد عبر بوابة المريض',
      contactTitle: 'التواصل',
      contactText: 'للاستفسار عن هذا التطبيق أو معالجة البيانات أو التكامل مع Google، راسلنا على <a href="mailto:support@aureoncare.tech" style="color:#16a34a">support@aureoncare.tech</a>.'
    }
  };

  function normalize(v) {
    var code = String(v || '').trim().toLowerCase().split(/[-_]/)[0];
    return CODES.indexOf(code) >= 0 ? code : null;
  }
  function saved() {
    try { var s = normalize(window.localStorage.getItem(STORAGE_KEY)); if (s) return s; } catch (e) { /* storage blocked */ }
    var m = document.cookie.match(/(?:^|;\s*)aureoncare_lang=([^;]+)/);
    try { return m ? normalize(decodeURIComponent(m[1])) : null; } catch (e) { return null; }
  }
  function browser() {
    var list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    for (var i = 0; i < list.length; i++) { var c = normalize(list[i]); if (c) return c; }
    return null;
  }
  function save(code) {
    try { window.localStorage.setItem(STORAGE_KEY, code); } catch (e) { /* storage blocked */ }
    document.cookie = COOKIE + '=' + code + '; Path=/; Max-Age=31536000; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  }

  var english = {};
  function apply(lang) {
    var dict = T[lang] || {};
    var root = document.documentElement;
    root.lang = lang;
    root.dir = lang === 'ar' ? 'rtl' : 'ltr';

    var nodes = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i], key = el.getAttribute('data-i18n');
      if (!(key in english)) english[key] = el.tagName === 'TITLE' ? el.textContent : el.innerHTML;
      var value = lang !== 'en' && dict[key] ? dict[key] : english[key];
      if (el.tagName === 'TITLE') el.textContent = value; else el.innerHTML = value;
    }

    var notice = document.getElementById('ac-lang-notice');
    if (notice) {
      notice.hidden = lang === 'en' || !dict.legalNotice;
      notice.textContent = dict.legalNotice || '';
    }

    var picker = document.getElementById('ac-lang-select');
    if (picker) {
      picker.value = lang;
      picker.setAttribute('aria-label', dict.language || 'Language');
    }
  }

  function buildPicker() {
    var host = document.getElementById('ac-lang-switch');
    if (!host) return;
    var select = document.createElement('select');
    select.id = 'ac-lang-select';
    select.style.cssText = 'font:inherit;padding:4px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#0f172a';
    LANGS.forEach(function (l) {
      var o = document.createElement('option');
      o.value = l.code; o.lang = l.code; o.textContent = l.label;
      select.appendChild(o);
    });
    select.addEventListener('change', function () {
      var code = normalize(select.value) || 'en';
      save(code);
      apply(code);
    });
    host.appendChild(select);
  }

  function start() {
    var fromQuery = null;
    try { fromQuery = normalize(new URLSearchParams(location.search).get('lang')); } catch (e) { /* old browser */ }
    if (fromQuery) save(fromQuery);
    var lang = fromQuery || saved() || browser() || 'en';
    buildPicker();
    apply(lang);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
