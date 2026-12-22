(function () {
  'use strict';

  var API_BASE =
    (document.documentElement.getAttribute('data-api-base') || '').trim() ||
    (window.RV_BOOTSTRAP && window.RV_BOOTSTRAP.apiBase) ||
    '/apps/carta-invitacion-mexico/api';

  var STORAGE_KEY = 'rv_carta_mx_v1_draft';
  var FOLIO_KEY = 'rv_carta_mx_v1_folio';
  var CONSENT_KEY = 'rv_consent_analytics_v1';
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  var currentLang =
    (document.documentElement.getAttribute('data-app-lang') || document.documentElement.getAttribute('lang') || '')
      .toLowerCase()
      .indexOf('en') === 0 || /\/en(\/|$)/.test(location.pathname)
      ? 'en'
      : 'es';

  var I18N = {
    es: {
      slides: {
        es: 'Vista previa oficial (Español para INM)',
        en: 'Copia de referencia en inglés',
        pocket: 'Tarjeta de bolsillo Flight Summary (Vista previa)'
      },
      otherAirport: 'Otro aeropuerto internacional',
      dlDraftEs: 'Descargar Borrador ES (PDF)',
      dlLetterEs: 'Descargar Carta ES (PDF)',
      dlSummaryEn: 'Descargar Resumen EN (PDF)',
      dlCopyEn: 'Descargar Copia EN (PDF)',
      dlPocket: 'Descargar Pocket Card (PDF)',
      enBannerFree: '<strong>Traducción solo de referencia.</strong> El documento oficial ante el INM es la carta en español.',
      enBanner5: function (p5) { return '<strong>Resumen corto en inglés (Plan ' + p5 + ').</strong> El documento oficial ante el INM es la carta en español.'; },
      enBanner15: '<strong>Translation for reference only (Copia espejo completa).</strong> El documento oficial ante el INM es la carta en español.',
      enLockDesc: function (p5, p15) { return 'Desbloquea un resumen corto en inglés en el plan de ' + p5 + ', o la copia espejo completa en el Kit Completo de ' + p15 + '.'; },
      btnUnlockEn5: function (p5) { return 'Ver resumen (' + p5 + ')'; },
      btnUnlockEn15: function (p15) { return 'Desbloquear completa (' + p15 + ')'; },
      btnOpenSample: function (p15) { return 'Ver muestra de lo que incluye (' + p15 + ')'; },
      sampleBuyBtn: function (p15) { return 'Elegir Kit Completo (' + p15 + ')'; },
      btnUnlockPocketGate: function (p15) { return 'Desbloquear (' + p15 + ')'; },
      pocketUnlocked: '<span><strong>Desbloqueada en tu Kit Completo.</strong> Descárgalo como PDF o imprímelo para llevarlo sin conexión en tu celular.</span>',
      pocketLocked5: function (p15) { return '<span><strong>Vista previa parcial (incluida en Kit ' + p15 + ')</strong> — actualiza para descargar el PDF de la Pocket Card.</span><button type="button" class="btn btn-primary btn-sm" id="btnBuyPocket15">Obtener Kit ' + p15 + '</button>'; },
      pocketLockedFree: function (p15) { return '<span><strong>Vista previa parcial (Kit ' + p15 + ')</strong> — desbloqueo total y descarga PDF solo en ' + p15 + '.</span><button type="button" class="btn btn-primary btn-sm" id="btnBuyPocket15">Obtener Kit ' + p15 + '</button>'; },
      planContent: function (p5, p15) {
        return {
          free: {
            title: 'Borrador básico — Gratis',
            desc: 'Ideal para probar la herramienta y ver la vista previa parcial de la tarjeta de bolsillo antes de pagar. Solo PDF.',
            items: [
              'Vista previa en carrusel + validaciones de fechas y estancia',
              'Checklist interactivo de documentos de soporte',
              'Vista previa parcial de la tarjeta de bolsillo Flight Summary (completa en ' + p15 + ')',
              'PDF descargable con marca de agua de borrador',
              'Eliminación manual inmediata (+ auto-borrado 72 h)'
            ],
            cta: 'Descargar borrador gratis'
          },
          '5': {
            title: 'Carta Lista — ' + p5 + ' (pago único global)',
            desc: 'Documento formal en PDF limpio, enviado por correo y listo para imprimir y firmar.',
            items: [
              'PDF limpio sin marca de agua enviado por correo + firma digital en navegador',
              'Selector de tamaño de papel (Letter / A4)',
              'Documento de fundamentos legales (INM) y checklist',
              'Resumen corto en inglés en PDF (Short Summary)',
              'Correos diferenciados + eliminación manual inmediata (+ auto-borrado 72 h)'
            ],
            cta: 'Elegir Carta Lista (' + p5 + ')'
          },
          '15': {
            title: 'Kit Completo — ' + p15 + ' (pago único global)',
            desc: 'Todos los entregables en PDF generados y enviados al instante a ambos correos.',
            items: [
              'Todo lo del plan de ' + p5 + ' (PDF limpio, Letter/A4, firma, fundamentos legales y checklist)',
              'Copia espejo completa en inglés en PDF (Translation for reference only)',
              'Tarjeta de bolsillo Flight Summary en PDF vertical para celular e impresión',
              'Guía breve de preguntas frecuentes migratorias (INM)',
              'Correos diferenciados con PDFs adjuntos + doble recordatorio en Google Calendar (48 h antes + salida)',
              'Sesión de edición por 72 h (máx. 5 ediciones) bloqueando nombre completo y pasaporte',
              'Eliminación manual inmediata desde tu correo o folio'
            ],
            cta: 'Elegir Kit Completo (' + p15 + ')'
          }
        };
      },
      checkout: {
        freeTitle: 'Descargar borrador gratuito (PDF)',
        freeSummary: 'Ingresa tu correo para generar tu folio y descargar tu borrador PDF con marca de agua.',
        freeCta: 'Generar folio y descargar PDF',
        p5Title: function (p5) { return 'Carta Lista — ' + p5 + ' (pago único global)'; },
        p5Summary: 'Incluye PDF limpio (Letter/A4), resumen corto en inglés en PDF, fundamentos legales, checklist y correos diferenciados. Tu banco convierte automáticamente a tu moneda local.',
        p15Title: function (p15) { return 'Kit Completo — ' + p15 + ' (pago único global)'; },
        p15Summary: 'Genera y envía los 3 PDFs (español, copia espejo en inglés y Pocket Card), guía FAQ migratoria, doble recordatorio en Google Calendar (48 h antes + salida) y sesión de edición por 72 h (máx. 5 ediciones). Tu banco convierte automáticamente a tu moneda local.',
        paidCta: function (p) { return 'Continuar al pago (' + p + ')'; },
        singleEmailBtnOff: 'Sólo cuento con un correo',
        singleEmailBtnOn: 'Usar dos correos distintos',
        singleEmailHostLabel: 'Correo electrónico (recibirá todos los documentos)',
        singleEmailHint: 'Todos los documentos y correos (anfitrión y viajero) se enviarán a este único correo.',
        lockNoticeBase: 'Importante: revisa que tu nombre completo y número de pasaporte estén correctos; no podrás cambiarlos después de generar tu folio.',
        lockNoticePreview: function (name, pass) {
          var n = name || 'Sin capturar';
          var p = pass || 'Sin capturar';
          return ' Verifica: ' + n + ' · Pasaporte: ' + p + '.';
        },
        errHostEmail: 'Ingresa un correo válido para el anfitrión.',
        errSingleEmail: 'Ingresa un correo electrónico válido para recibir todos los documentos.',
        errGuestEmailReq: 'En los planes de pago, ingresa también un correo válido para el invitado (o pulsa "Sólo cuento con un correo").',
        errGuestEmailFmt: 'El correo del invitado no tiene un formato válido.',
        errIdentityReq: 'Completa el nombre completo y número de pasaporte del viajero antes de continuar, ya que no podrán cambiarse después.',
        generating: 'Generando folio seguro...',
        errCreate: 'No se pudo generar el folio.',
        redirectStripe: 'Redirigiendo a pago seguro con Stripe...',
        errStripe: 'No se pudo iniciar el pago con Stripe.',
        errPayConn: 'Error al conectar con la pasarela de pago.',
        errConn: 'Error de conexión. Intenta de nuevo.'
      },
      pkExp: { host: 'Anfitrión cubre hospedaje y gastos', shared: 'Compartidos (anfitrión brinda hospedaje)', guest: 'El viajero cubre sus gastos' },
      pkGuestFallback: '[Nombre del viajero]',
      pkHostFallback: '[Nombre del anfitrión]',
      stayErrOrder: 'Error: la fecha de salida debe ser posterior a la de llegada.',
      stayWarn180: function (label) { return 'Atención: tu estancia es de ' + label + ' y supera el máximo habitual de 180 días.'; },
      stayOk: function (label) { return 'Estancia válida: ' + label + ' (dentro del rango habitual de hasta 180 días).'; },
      dayLabel: function (d) { return d === 1 ? '1 día' : d + ' días'; },
      dayLabelEsStay: function (d) { return d === 1 ? '1 día de estancia' : d + ' días de estancia'; },
      freeReady: function (f) { return 'Borrador creado (folio ' + f + '). Si no se abrió automáticamente, usa el botón de descarga PDF aquí. No se envió correo.'; },
      freePopupBlocked: function (f) { return 'Folio ' + f + ' creado. Tu navegador bloqueó la pestaña automática; pulsa el botón de descarga PDF en esta página.'; },
      folioEmailLabel: 'Correo electrónico (anfitrión o invitado)',
      folioEmailPlaceholder: 'tu-correo@ejemplo.com',
      folioNeedCode: 'Ingresa un número de folio.',
      folioBadEmail: 'Ingresa un correo electrónico válido para verificar tu folio.',
      folioChecking: 'Consultando...',
      folioNotFound: 'Folio no encontrado o correo incorrecto.',
      folioDeleted: function (f, s) { return 'Folio ' + f + ' registrado (' + s + '), sus datos personales ya fueron eliminados.'; },
      folioActiveOk: function (f, p, h, extra) { return 'Sesión activa para ' + f + ' (plan ' + p + '). Expira en ~' + h + ' h.' + extra; },
      folioEditsExtra: function (n) { return ' Ediciones restantes: ' + n + ' (nombre y pasaporte bloqueados).'; },
      folioEditsBadge: function (n) { return 'Ediciones restantes: ' + n; },
      folioNeedEmail: function (f, p, h) { return 'Folio ' + f + ' activo (plan ' + p + ', ~' + h + ' h). Ingresa tu correo arriba para desbloquear la edición y descargas PDF.'; },
      folioErrLookup: 'Error al consultar el folio.',
      editFocusToast: 'Modo edición activo. Actualiza tus datos en el formulario y pulsa "Guardar PDFs actualizados" en el banner superior.',
      editNoMore: 'Se alcanzó el límite de ediciones para este folio. Puedes seguir descargando tus PDFs actualizados.',
      editErrDates: 'La fecha de salida debe ser posterior a la fecha de llegada.',
      editErrInvalidDate: 'Revisa que ambas fechas tengan un formato válido.',
      editErrNoFolio: 'No hay un folio activo cargado en esta sesión.',
      editErrNoToken: 'Primero consulta tu folio con tu correo electrónico en "Consultar folio" para habilitar la edición segura.',
      editSaving: 'Guardando cambios y actualizando tus PDFs...',
      editErrFail: 'No se pudo actualizar este folio.',
      editOk: function (n) { return 'Folio actualizado. Ediciones restantes: ' + n + '. Ya puedes descargar tus 3 PDFs actualizados.'; },
      editErrConn: 'Error de conexión al guardar los cambios en el servidor.',
      payOk: function (f) { return 'Pago confirmado para el folio ' + f + '. Tus PDFs ya están listos para descargar y también se enviaron a tus correos.'; },
      payOkNoSession: function (f) { return 'Pago confirmado para el folio ' + f + '. Por seguridad, ingresa tu correo en "Consultar folio" para desbloquear tus descargas y edición.'; },
      payCancel: function (f) { return 'El pago del folio ' + f + ' fue cancelado. Puedes retomarlo cuando gustes.'; },
      delOkLocal: 'Tus datos locales y el folio fueron eliminados.',
      delErrAuth: 'No se pudo eliminar en el servidor porque la sesión no está verificada. Consulta tu folio con tu correo o usa el enlace recibido.',
      delWarnServer: 'Se limpió tu sesión local, pero no se pudo confirmar el borrado en el servidor. Intenta de nuevo desde tu correo o con tu folio.'
    },
    en: {
      slides: {
        es: 'Official Preview (Spanish for INM)',
        en: 'English Reference Copy',
        pocket: 'Flight Summary Pocket Card (Preview)'
      },
      otherAirport: 'Other international airport',
      dlDraftEs: 'Download ES Draft (PDF)',
      dlLetterEs: 'Download ES Letter (PDF)',
      dlSummaryEn: 'Download EN Summary (PDF)',
      dlCopyEn: 'Download EN Copy (PDF)',
      dlPocket: 'Download Pocket Card (PDF)',
      enBannerFree: '<strong>Translation for reference only.</strong> The official document presented at Mexican airports is the Spanish letter.',
      enBanner5: function (p5) { return '<strong>Short English Summary (' + p5 + ' plan).</strong> The official document presented to INM is the Spanish letter.'; },
      enBanner15: '<strong>Translation for reference only (Full Mirror Copy).</strong> The official document presented at Mexican airports is the Spanish letter.',
      enLockDesc: function (p5, p15) { return 'Unlock a short English summary in the ' + p5 + ' plan, or the full word-for-word mirror copy in the ' + p15 + ' Full Entry Kit.'; },
      btnUnlockEn5: function (p5) { return 'Get Summary (' + p5 + ')'; },
      btnUnlockEn15: function (p15) { return 'Unlock Full (' + p15 + ')'; },
      btnOpenSample: function (p15) { return 'Preview what is included (' + p15 + ')'; },
      sampleBuyBtn: function (p15) { return 'Choose Full Kit (' + p15 + ')'; },
      btnUnlockPocketGate: function (p15) { return 'Unlock (' + p15 + ')'; },
      pocketUnlocked: '<span><strong>Unlocked in your Full Entry Kit.</strong> Download the PDF or print it to keep offline on your phone.</span>',
      pocketLocked5: function (p15) { return '<span><strong>Partial preview (included in ' + p15 + ' Kit)</strong> — upgrade to unlock all details and download the PDF.</span><button type="button" class="btn btn-primary btn-sm" id="btnBuyPocket15">Get ' + p15 + ' Kit</button>'; },
      pocketLockedFree: function (p15) { return '<span><strong>Partial preview (' + p15 + ' Kit)</strong> — full unlock and PDF download only in ' + p15 + '.</span><button type="button" class="btn btn-primary btn-sm" id="btnBuyPocket15">Get ' + p15 + ' Kit</button>'; },
      planContent: function (p5, p15) {
        return {
          free: {
            title: 'Basic Draft — Free',
            desc: 'Ideal to test the tool and see a partial live preview of the Pocket Card before paying. PDF only.',
            items: [
              'Carousel live preview + date & stay length validations',
              'Interactive supporting documents checklist',
              'Partial live preview of the Flight Summary pocket card (full unlock in ' + p15 + ')',
              'Watermarked PDF draft download',
              'Instant manual deletion (+ 72 h auto-deletion)'
            ],
            cta: 'Download free draft'
          },
          '5': {
            title: 'Clean Letter — ' + p5 + ' (global one-time)',
            desc: 'Clean formal PDF sent by email, ready to print, sign, and carry to the airport.',
            items: [
              'Clean PDF without watermark emailed to you + browser digital signature',
              'Paper size selector (Letter / A4)',
              'Legal basis document (INM) and checklist',
              'Short English summary PDF (Short Summary)',
              'Differentiated emails + instant manual deletion (+ 72 h auto-deletion)'
            ],
            cta: 'Choose Clean Letter (' + p5 + ')'
          },
          '15': {
            title: 'Full Entry Kit — ' + p15 + ' (global one-time)',
            desc: 'All PDF deliverables generated and sent instantly to both email addresses.',
            items: [
              'Everything in ' + p5 + ' (clean PDF, Letter/A4, signature, legal basis & checklist)',
              'Full English mirror copy PDF (Translation for reference only)',
              'Flight Summary Pocket Card vertical PDF (phone & print ready)',
              'Brief immigration FAQ guide (common INM questions)',
              'Differentiated emails with attached PDFs + dual Google Calendar reminders (48 h before arrival + departure)',
              '72-hour editing session (max 5 edits), locking guest full name and passport number',
              'Instant manual deletion anytime from your email or reference code'
            ],
            cta: 'Choose Full Kit (' + p15 + ')'
          }
        };
      },
      checkout: {
        freeTitle: 'Download free PDF draft',
        freeSummary: 'Enter your email to generate your reference code and download your watermarked PDF draft.',
        freeCta: 'Generate reference & download PDF',
        p5Title: function (p5) { return 'Clean Letter — ' + p5 + ' (global one-time)'; },
        p5Summary: 'Includes clean PDF (Letter/A4), short English summary PDF, legal basis, checklist, and differentiated emails. Your bank automatically converts to your local currency.',
        p15Title: function (p15) { return 'Full Entry Kit — ' + p15 + ' (global one-time)'; },
        p15Summary: 'Generates and sends all 3 PDFs (Spanish, full English mirror copy, and Pocket Card), immigration FAQ guide, dual Google Calendar reminders (48 h before + departure), and a 72 h editing session (max 5 edits). Your bank automatically converts to your local currency.',
        paidCta: function (p) { return 'Continue to payment (' + p + ')'; },
        singleEmailBtnOff: 'I only have one email',
        singleEmailBtnOn: 'Use two separate emails',
        singleEmailHostLabel: 'Email address (will receive all documents)',
        singleEmailHint: 'All documents and emails (host and traveler) will be sent to this single email address.',
        lockNoticeBase: 'Important: double-check that the guest full name and passport number are correct; you cannot change them after generating your reference code.',
        lockNoticePreview: function (name, pass) {
          var n = name || 'Not entered';
          var p = pass || 'Not entered';
          return ' Verify: ' + n + ' · Passport: ' + p + '.';
        },
        errHostEmail: 'Enter a valid host email address.',
        errSingleEmail: 'Enter a valid email address to receive all documents.',
        errGuestEmailReq: 'For paid plans, please also enter a valid guest email (or click "I only have one email").',
        errGuestEmailFmt: 'The guest email format is invalid.',
        errIdentityReq: 'Please fill in the guest full name and passport number before continuing, as they cannot be changed later.',
        generating: 'Generating secure reference...',
        errCreate: 'Could not generate reference.',
        redirectStripe: 'Redirecting to secure Stripe checkout...',
        errStripe: 'Could not start Stripe checkout.',
        errPayConn: 'Error connecting to payment gateway.',
        errConn: 'Connection error. Please try again.'
      },
      pkExp: { host: 'Host covers lodging & expenses', shared: 'Shared (host provides lodging)', guest: 'Traveler covers own expenses' },
      pkGuestFallback: '[Guest name]',
      pkHostFallback: '[Host name]',
      stayErrOrder: 'Error: departure date must be after arrival date.',
      stayWarn180: function (label) { return 'Warning: your stay is ' + label + ', exceeding the usual 180-day limit for visitors without work authorization.'; },
      stayOk: function (label) { return 'Valid stay length: ' + label + ' (within the usual 180-day limit).'; },
      dayLabel: function (d) { return d === 1 ? '1 day' : d + ' days'; },
      dayLabelEsStay: function (d) { return d === 1 ? '1 día de estancia' : d + ' días de estancia'; },
      freeReady: function (f) { return 'Draft created (reference ' + f + '). If it did not open automatically, use the PDF download button here. No email was sent.'; },
      freePopupBlocked: function (f) { return 'Reference ' + f + ' created. Your browser blocked the automatic tab; click the PDF download button on this page.'; },
      folioEmailLabel: 'Email address (host or guest)',
      folioEmailPlaceholder: 'you@example.com',
      folioNeedCode: 'Please enter a reference code.',
      folioBadEmail: 'Please enter a valid email address to verify your reference.',
      folioChecking: 'Checking...',
      folioNotFound: 'Reference not found or email does not match.',
      folioDeleted: function (f, s) { return 'Reference ' + f + ' is logged (' + s + '), personal data has already been deleted.'; },
      folioActiveOk: function (f, p, h, extra) { return 'Active session for ' + f + ' (plan ' + p + '). Expires in ~' + h + ' h.' + extra; },
      folioEditsExtra: function (n) { return ' Edits left: ' + n + ' (name and passport locked).'; },
      folioEditsBadge: function (n) { return 'Edits left: ' + n; },
      folioNeedEmail: function (f, p, h) { return 'Reference ' + f + ' is active (plan ' + p + ', ~' + h + ' h). Enter your email above to unlock editing and PDF downloads.'; },
      folioErrLookup: 'Error checking reference.',
      editFocusToast: 'Edit mode active. Update your details in the form and click "Save updated PDFs" in the top banner.',
      editNoMore: 'The edit limit for this reference has been reached. You can still download your updated PDFs.',
      editErrDates: 'Departure date must be after arrival date.',
      editErrInvalidDate: 'Please check that both dates have a valid format.',
      editErrNoFolio: 'No active reference is loaded in this session.',
      editErrNoToken: 'First look up your reference with your email under "Lookup reference" to enable secure editing.',
      editSaving: 'Saving changes and updating your PDFs...',
      editErrFail: 'Could not update this reference.',
      editOk: function (n) { return 'Reference updated. Edits left: ' + n + '. You can now download your 3 updated PDFs.'; },
      editErrConn: 'Connection error while saving edits to the server.',
      payOk: function (f) { return 'Payment confirmed for reference ' + f + '. Your PDFs are ready to download and were also emailed to you.'; },
      payOkNoSession: function (f) { return 'Payment confirmed for reference ' + f + '. For security, enter your email under "Lookup reference" to unlock downloads and editing.'; },
      payCancel: function (f) { return 'Payment for reference ' + f + ' was canceled. You can resume whenever you are ready.'; },
      delOkLocal: 'Your local data and reference were deleted.',
      delErrAuth: 'Could not delete from the server because your session is not verified. Look up your reference with your email or use the link you received.',
      delWarnServer: 'Your local session was cleared, but server deletion could not be confirmed. Please retry from your email link or reference code.'
    }
  };

  var T = I18N[currentLang];

  var activePlanTab = null;
  var pendingPlan = 'free';
  var singleEmailMode = false;
  var ttlTimer = null;
  var dynamicPrices = {
    free: 0,
    '5': (window.RV_BOOTSTRAP && window.RV_BOOTSTRAP.prices && Number(window.RV_BOOTSTRAP.prices['5'])) || 5,
    '15': (window.RV_BOOTSTRAP && window.RV_BOOTSTRAP.prices && Number(window.RV_BOOTSTRAP.prices['15'])) || 15
  };
  var activePaidPlan = null; // null | '5' | '15'
  var currentDownloadUrls = null;
  var currentEditsLeft = null;
  var sessionTokenCache = {};
  var slides = ['es', 'en', 'pocket'];
  var currentSlideIndex = 0;
  var airportsLoaded = false;
  var pendingAirportValue = '';
  var pendingAirportIata = '';

  // Trazos vectoriales de firma normalizados (0..1)
  var signatureStrokes = [];
  var currentStroke = null;

  var fieldIds = [
    'hostName', 'hostNat', 'hostIdType', 'hostIdNum', 'hostJob', 'hostAddress', 'hostPhone',
    'guestName', 'guestNat', 'guestPassport', 'guestDob', 'relationType', 'relation',
    'airportCode', 'airport', 'airportCustom', 'dateIn', 'dateOut', 'purpose', 'expenses', 'issueCity'
  ];

  var iataMap = {
    MEX: 'Aeropuerto Internacional de Ciudad de México (AICM) (MEX)',
    CUN: 'Aeropuerto Internacional de Cancún (CUN)',
    GDL: 'Aeropuerto Internacional de Guadalajara (GDL)',
    MTY: 'Aeropuerto Internacional de Monterrey (MTY)'
  };

  var idTypeEnMap = {
    'Credencial para votar (INE)': 'Mexican Voter ID (INE)',
    'Pasaporte mexicano': 'Mexican passport',
    'Tarjeta de Residente Permanente': 'Permanent Resident Card',
    'Tarjeta de Residente Temporal': 'Temporary Resident Card'
  };

  var relLabelsEs = { amistad: 'Amistad', pareja: 'Relación sentimental (pareja)', familiar: 'Familiar', negocios: 'Negocios / profesional' };
  var relLabelsEn = { amistad: 'Friendship', pareja: 'Romantic partner', familiar: 'Family', negocios: 'Business / professional' };
  var purpEnMap = {
    'turismo y visita personal, sin realizar actividades remuneradas': 'tourism and personal visit, with no remunerated activities',
    'visita familiar, sin realizar actividades remuneradas': 'family visit, with no remunerated activities',
    'asistencia a un evento social o familiar, sin realizar actividades remuneradas': 'attending a social or family event, with no remunerated activities',
    'reuniones informativas o actividades de negocios no remuneradas en México': 'unpaid informational or business meetings in Mexico'
  };

  function $(id) { return document.getElementById(id); }

  function on(elOrId, ev, fn, opts) {
    var el = typeof elOrId === 'string' ? $(elOrId) : elOrId;
    if (el) el.addEventListener(ev, fn, opts);
  }

  function setText(id, text) {
    var el = $(id);
    if (el) el.textContent = text;
  }

  function safeUrl(u) {
    if (typeof u !== 'string') return '';
    var trimmed = u.trim();
    if (/^\/(?!\/)/.test(trimmed)) return trimmed;
    if (/^https:\/\//i.test(trimmed)) return trimmed;
    return '';
  }

  function fmtPrice(planKey) {
    return '$' + dynamicPrices[planKey] + ' USD';
  }

  /* Tracking anónimo compatible con GTM/dataLayer y admin panel */
  function trackEvent(name, meta) {
    if (!name) return;
    try {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push(Object.assign({ event: 'rv_' + name, lang: currentLang }, meta || {}));
    } catch (e) {}

    try {
      if (localStorage.getItem(CONSENT_KEY) === 'rejected') return;
    } catch (e) {}

    var payload = JSON.stringify({ event: name, lang: currentLang, path: location.pathname });
    if (navigator.sendBeacon) {
      try {
        navigator.sendBeacon(API_BASE + '/track', new Blob([payload], { type: 'application/json' }));
        return;
      } catch (e) {}
    }
    fetch(API_BASE + '/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true
    }).catch(function () {});
  }

  function showToast(msg, type) {
    var el = $('rvToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'rvToast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    var palette = {
      ok: 'background:#065f46;color:#ffffff;',
      warn: 'background:#92400e;color:#ffffff;',
      err: 'background:#991b1b;color:#ffffff;',
      info: 'background:#1e3a5f;color:#ffffff;'
    };
    el.style.cssText = 'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:9999;max-width:min(92vw,520px);padding:12px 16px;border-radius:10px;font-size:0.88rem;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,0.18);opacity:1;pointer-events:auto;cursor:pointer;transition:opacity 0.2s ease;' + (palette[type] || palette.info);
    el.textContent = msg;
    var hide = function () { el.style.opacity = '0'; el.style.pointerEvents = 'none'; };
    el.onclick = hide;
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(hide, 6500);
  }

  function getSavedFolioObj() {
    try {
      var parsed = JSON.parse(localStorage.getItem(FOLIO_KEY) || 'null');
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  function saveFolioObj(obj) {
    if (obj && obj.code && obj.token) {
      sessionTokenCache[obj.code] = obj.token;
    }
    try { localStorage.setItem(FOLIO_KEY, JSON.stringify(obj)); } catch (e) {}
  }

  function getStoredTokenFor(code) {
    if (!code) return '';
    if (sessionTokenCache[code]) return sessionTokenCache[code];
    var saved = getSavedFolioObj();
    if (saved && saved.code === code && saved.token) {
      sessionTokenCache[code] = saved.token;
      return saved.token;
    }
    var params = new URLSearchParams(window.location.search);
    if ((params.get('folio') || '').trim().toUpperCase() === code) {
      var urlToken = params.get('token') || '';
      if (urlToken) {
        sessionTokenCache[code] = urlToken;
        return urlToken;
      }
    }
    return '';
  }

  function resetTurnstile() {
    if (window.turnstile && typeof window.turnstile.reset === 'function') {
      try { window.turnstile.reset(); } catch (e) {}
    }
  }

  /* Crea dinámicamente contenedores de descarga si no existen en el HTML */
  function ensureDownloadContainer(id, anchorId, parentSelector) {
    var existing = $(id);
    if (existing) return existing;
    var anchor = $(anchorId);
    var parent = anchor ? anchor.parentNode : (parentSelector ? document.querySelector(parentSelector) : null);
    if (!parent) return null;
    var wrap = document.createElement('div');
    wrap.id = id;
    wrap.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;';
    parent.appendChild(wrap);
    return wrap;
  }

  /* Asegura que #folioEmailInput exista dentro de #folioModal */
  function ensureFolioEmailField() {
    var existing = $('folioEmailInput');
    if (existing) return existing;

    var resultEl = $('folioSearchResult');
    if (!resultEl || !resultEl.parentNode) return null;

    var wrap = document.createElement('div');
    wrap.className = 'field';
    wrap.id = 'folioEmailWrap';
    wrap.style.margin = '10px 0 6px';

    var lbl = document.createElement('label');
    lbl.setAttribute('for', 'folioEmailInput');
    lbl.textContent = T.folioEmailLabel;

    var inp = document.createElement('input');
    inp.type = 'email';
    inp.id = 'folioEmailInput';
    inp.maxLength = 100;
    inp.autocomplete = 'email';
    inp.placeholder = T.folioEmailPlaceholder;

    wrap.appendChild(lbl);
    wrap.appendChild(inp);
    resultEl.parentNode.insertBefore(wrap, resultEl);

    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var btn = $('folioSearchBtn');
        if (btn) btn.click();
      }
    });
    return inp;
  }

  /* Aviso de nombre/pasaporte bloqueados dentro de #checkoutModal */
  function ensureCheckoutIdentityWarning() {
    var existing = $('checkoutIdentityWarning');
    if (existing) return existing;

    var alertBox = $('checkoutAlert');
    if (!alertBox || !alertBox.parentNode) return null;

    var box = document.createElement('div');
    box.id = 'checkoutIdentityWarning';
    box.className = 'alert-pill is-warn';
    box.setAttribute('role', 'alert');
    box.style.margin = '10px 0';
    alertBox.parentNode.insertBefore(box, alertBox);
    return box;
  }

  /* Helpers para modo "Sólo cuento con un correo" */
  function getGuestEmailWrap() {
    var gInput = $('dlGuestEmail');
    if (!gInput) return null;
    return (gInput.closest && gInput.closest('.field')) || gInput.parentNode || gInput;
  }

  function getHostEmailLabel() {
    return document.querySelector('label[for="dlHostEmail"]');
  }

  function ensureSingleEmailToggle() {
    var btn = $('btnSingleEmailToggle');
    var wrap = $('singleEmailToggleWrap');
    var hint = $('singleEmailHint');

    if (!btn) {
      var guestWrap = getGuestEmailWrap();
      var anchor = guestWrap || $('checkoutAlert');
      if (!anchor || !anchor.parentNode) return null;

      wrap = document.createElement('div');
      wrap.id = 'singleEmailToggleWrap';
      wrap.style.cssText = 'margin:4px 0 10px;';

      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'btnSingleEmailToggle';
      btn.className = 'btn btn-sm';
      btn.setAttribute('aria-pressed', 'false');

      hint = document.createElement('div');
      hint.id = 'singleEmailHint';
      hint.className = 'alert-pill is-info';
      hint.setAttribute('role', 'status');
      hint.style.cssText = 'display:none;margin-top:8px;';

      wrap.appendChild(btn);
      wrap.appendChild(hint);
      anchor.parentNode.insertBefore(wrap, anchor);
    } else {
      if (!wrap) wrap = btn.parentNode;
      if (!hint) {
        hint = document.createElement('div');
        hint.id = 'singleEmailHint';
        hint.className = 'alert-pill is-info';
        hint.setAttribute('role', 'status');
        hint.style.cssText = 'display:none;margin-top:8px;';
        if (wrap) wrap.appendChild(hint);
      }
    }

    if (!btn.dataset.singleEmailBound) {
      btn.dataset.singleEmailBound = '1';
      btn.addEventListener('click', function () {
        singleEmailMode = !singleEmailMode;
        syncSingleEmailUI();
        var alertBox = $('checkoutAlert');
        if (alertBox) { alertBox.className = 'alert-pill'; alertBox.textContent = ''; }
      });
    }

    return { wrap: wrap, btn: btn, hint: hint };
  }

  function syncSingleEmailUI() {
    var controls = ensureSingleEmailToggle();
    if (!controls) return;

    var isPaid = pendingPlan !== 'free';
    var active = isPaid && singleEmailMode;
    var guestWrap = getGuestEmailWrap();
    var hostLbl = getHostEmailLabel();

    if (controls.wrap) controls.wrap.style.display = isPaid ? '' : 'none';
    controls.btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    controls.btn.classList.toggle('is-active', active);
    controls.btn.textContent = active ? T.checkout.singleEmailBtnOn : T.checkout.singleEmailBtnOff;
    controls.hint.style.display = active ? '' : 'none';
    controls.hint.textContent = active ? T.checkout.singleEmailHint : '';

    if (guestWrap) {
      if (guestWrap.dataset.origDisplay === undefined) {
        guestWrap.dataset.origDisplay = guestWrap.style.display || '';
      }
      guestWrap.style.display = active ? 'none' : guestWrap.dataset.origDisplay;
    }

    if (hostLbl) {
      if (hostLbl.dataset.origText === undefined) {
        hostLbl.dataset.origText = hostLbl.textContent || '';
      }
      hostLbl.textContent = active ? T.checkout.singleEmailHostLabel : hostLbl.dataset.origText;
    }
  }

  /* Render seguro de botones de descarga directa desde el Worker */
  function buildDownloadLinksInto(containerEl, urls, plan) {
    if (!containerEl) return;
    containerEl.innerHTML = '';
    if (!urls) return;

    var items = [];
    if (urls.es) items.push({ href: safeUrl(urls.es), label: plan ? T.dlLetterEs : T.dlDraftEs, primary: true });
    if (urls.en) items.push({ href: safeUrl(urls.en), label: plan === '15' ? T.dlCopyEn : T.dlSummaryEn, primary: false });
    if (urls.pocket) items.push({ href: safeUrl(urls.pocket), label: T.dlPocket, primary: false });

    items.forEach(function (it) {
      if (!it.href) return;
      var a = document.createElement('a');
      a.href = it.href;
      a.target = '_blank';
      a.rel = 'noopener';
      a.className = it.primary ? 'btn btn-primary btn-sm' : 'btn btn-sm';
      a.textContent = it.label;
      containerEl.appendChild(a);
    });
  }

  function refreshAllDownloadButtons(urls, plan) {
    currentDownloadUrls = urls || null;
    var serverWrap = ensureDownloadContainer('serverPdfDownloads', 'folioBanner', '.folio-card');
    var modalWrap = ensureDownloadContainer('folioModalDownloads', 'folioModalActions', '#folioModal .modal-card');
    buildDownloadLinksInto(serverWrap, urls, plan);
    buildDownloadLinksInto(modalWrap, urls, plan);
  }

  /* Carrusel, impresión y visibilidad */
  function updatePrintButtonVisibility() {
    var printRow = $('printActionRow');
    var btnPrintBanner = $('btnPrintBanner');
    var isPaid = activePaidPlan === '5' || activePaidPlan === '15';
    var currentSlide = slides[currentSlideIndex];
    var canPrintSlide = activePaidPlan === '15' || (activePaidPlan === '5' && currentSlide !== 'pocket');

    if (printRow) printRow.style.display = canPrintSlide ? 'flex' : 'none';
    if (btnPrintBanner) btnPrintBanner.style.display = isPaid ? '' : 'none';
  }

  function showSlide(key) {
    var idx = slides.indexOf(key);
    if (idx === -1) return;
    currentSlideIndex = idx;
    document.querySelectorAll('.carousel-slide').forEach(function (el) {
      el.classList.toggle('is-active', el.getAttribute('data-slide') === key);
    });
    document.querySelectorAll('[data-slide-btn]').forEach(function (btn) {
      var isAct = btn.getAttribute('data-slide-btn') === key;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
    setText('previewSlideTitle', T.slides[key] || '');
    updatePrintButtonVisibility();
  }

  /* Sincronización de banners, precios dinámicos y planes */
  var planContent = T.planContent(fmtPrice('5'), fmtPrice('15'));

  function syncEnBanner(plan) {
    var enBanner = $('enBannerText');
    if (!enBanner) return;
    if (plan === '5') enBanner.innerHTML = T.enBanner5(fmtPrice('5'));
    else if (plan === '15') enBanner.innerHTML = T.enBanner15;
    else enBanner.innerHTML = T.enBannerFree;
  }

  function syncPocketRibbon(plan) {
    var pocketRibbon = $('pocketRibbon');
    if (!pocketRibbon) return;
    var p15 = fmtPrice('15');
    if (plan === '15') {
      pocketRibbon.classList.add('is-unlocked');
      pocketRibbon.innerHTML = T.pocketUnlocked;
      return;
    }
    pocketRibbon.classList.remove('is-unlocked');
    pocketRibbon.innerHTML = plan === '5' ? T.pocketLocked5(p15) : T.pocketLockedFree(p15);
    on('btnBuyPocket15', 'click', function () { openCheckoutModal('15'); });
  }

  function applyDynamicPrices() {
    var p5 = fmtPrice('5');
    var p15 = fmtPrice('15');

    setText('tabPrice5', p5);
    setText('tabPrice15', p15);
    setText('buyPrice5', p5);
    setText('buyPrice15', p15);

    document.querySelectorAll('[data-price-plan="5"], [data-cms-price="5"]').forEach(function (el) { el.textContent = p5; });
    document.querySelectorAll('[data-price-plan="15"], [data-cms-price="15"]').forEach(function (el) { el.textContent = p15; });

    setText('btnOpenSample', T.btnOpenSample(p15));
    setText('sampleBuyBtn', T.sampleBuyBtn(p15));
    setText('btnUnlockEn5', T.btnUnlockEn5(p5));
    setText('btnUnlockEn15', T.btnUnlockEn15(p15));
    setText('enLockDesc', T.enLockDesc(p5, p15));
    setText('btnUnlockPocketGate', T.btnUnlockPocketGate(p15));

    planContent = T.planContent(p5, p15);
    syncEnBanner(activePaidPlan);
    syncPocketRibbon(activePaidPlan);
    if (activePlanTab) renderPlanDrawer();
  }

  function renderPlanDrawer() {
    var drawer = $('planDrawer');
    document.querySelectorAll('[data-plan-tab]').forEach(function (btn) {
      var isMatch = btn.getAttribute('data-plan-tab') === activePlanTab;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-expanded', isMatch ? 'true' : 'false');
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });
    if (!drawer) return;
    if (!activePlanTab || !planContent[activePlanTab]) {
      drawer.classList.remove('is-open');
      return;
    }
    var data = planContent[activePlanTab];
    setText('drawerTitle', data.title);
    setText('drawerDesc', data.desc);
    var ul = $('drawerList');
    if (ul) {
      ul.innerHTML = '';
      data.items.forEach(function (text) {
        var li = document.createElement('li');
        li.textContent = text;
        ul.appendChild(li);
      });
    }
    setText('drawerActionBtn', data.cta);
    var sampleBtn = $('btnOpenSample');
    if (sampleBtn) sampleBtn.style.display = activePlanTab === '15' ? '' : 'none';
    drawer.classList.add('is-open');
  }

  function loadConfigFromApi() {
    fetch(API_BASE + '/config')
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data && data.ok && data.prices) {
          var p5 = Number(data.prices['5']);
          var p15 = Number(data.prices['15']);
          if (Number.isFinite(p5) && p5 > 0) dynamicPrices['5'] = p5;
          if (Number.isFinite(p15) && p15 > 0) dynamicPrices['15'] = p15;
          applyDynamicPrices();
        }
      })
      .catch(function () {});
  }

  /* Aeropuertos */
  function populateAirportsSelect(list) {
    var sel = $('airport');
    if (!sel) return;
    var currentVal = sel.value;
    sel.innerHTML = '';

    list.forEach(function (a) {
      var label = a.iata ? a.nombre + ' (' + a.iata + ')' : a.nombre;
      var val = a.iata
        ? 'Aeropuerto Internacional de ' + a.nombre + ' (' + a.iata + ')'
        : 'Aeropuerto de ' + a.nombre;
      if (a.iata) iataMap[a.iata] = val;
      var opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      if (a.iata) opt.setAttribute('data-iata', a.iata);
      sel.appendChild(opt);
    });

    var otherOpt = document.createElement('option');
    otherOpt.value = 'Otro';
    otherOpt.textContent = T.otherAirport;
    sel.appendChild(otherOpt);

    airportsLoaded = true;
    var targetVal = pendingAirportValue || currentVal;
    var draftCodeEl = $('airportCode');
    var draftCode = draftCodeEl ? draftCodeEl.value.trim().toUpperCase() : '';

    if (pendingAirportIata && iataMap[pendingAirportIata]) {
      sel.value = iataMap[pendingAirportIata];
    } else if (draftCode.length === 3 && iataMap[draftCode]) {
      sel.value = iataMap[draftCode];
    } else if (targetVal && Array.prototype.some.call(sel.options, function (o) { return o.value === targetVal; })) {
      sel.value = targetVal;
    } else if (iataMap.MEX) {
      sel.value = iataMap.MEX;
    }

    pendingAirportValue = '';
    pendingAirportIata = '';
    updatePreview();
  }

  function loadAirportsFromApi() {
    fetch(API_BASE + '/aeropuertos')
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data && data.ok && Array.isArray(data.airports) && data.airports.length) {
          populateAirportsSelect(data.airports);
        }
      })
      .catch(function () {});
  }

  function handleAirportCode() {
    var codeEl = $('airportCode');
    if (!codeEl) return;
    var code = codeEl.value.trim().toUpperCase().replace(/[^A-Z]/g, '');
    codeEl.value = code;
    if (code.length === 3) {
      var sel = $('airport');
      var customWrap = $('airportCustomWrap');
      if (iataMap[code]) {
        if (airportsLoaded && sel) {
          sel.value = iataMap[code];
          pendingAirportValue = '';
          pendingAirportIata = '';
        } else {
          pendingAirportIata = code;
          pendingAirportValue = iataMap[code];
        }
        if (customWrap) customWrap.style.display = 'none';
      } else {
        if (airportsLoaded && sel) sel.value = 'Otro';
        pendingAirportIata = code;
        pendingAirportValue = 'Otro';
        if (customWrap) customWrap.style.display = '';
      }
      updatePreview();
    }
  }

  /* Fechas, saneamiento y helpers */
  function formatSpanishDate(iso) {
    if (!iso) return '';
    var parts = iso.split('-');
    if (parts.length !== 3) return iso;
    var m = parseInt(parts[1], 10) - 1;
    var months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    if (m < 0 || m > 11) return iso;
    return parseInt(parts[2], 10) + ' de ' + months[m] + ' de ' + parts[0];
  }

  function formatEnglishDate(iso) {
    if (!iso) return '';
    var parts = iso.split('-');
    if (parts.length !== 3) return iso;
    var m = parseInt(parts[1], 10) - 1;
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    if (m < 0 || m > 11) return iso;
    return months[m] + ' ' + parseInt(parts[2], 10) + ', ' + parts[0];
  }

  function formatLocalDate(iso) {
    return currentLang === 'en' ? formatEnglishDate(iso) : formatSpanishDate(iso);
  }

  function isValidIsoDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return false;
    var p = iso.split('-');
    var y = parseInt(p[0], 10);
    var m = parseInt(p[1], 10);
    var d = parseInt(p[2], 10);
    var dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function calcDaysUtc(dIn, dOut) {
    var p1 = dIn.split('-').map(Number);
    var p2 = dOut.split('-').map(Number);
    var t1 = Date.UTC(p1[0], p1[1] - 1, p1[2]);
    var t2 = Date.UTC(p2[0], p2[1] - 1, p2[2]);
    return Math.round((t2 - t1) / 86400000);
  }

  function calcAge(dobIso, refIso) {
    if (!isValidIsoDate(dobIso)) return null;
    var ref = isValidIsoDate(refIso) ? new Date(refIso + 'T00:00:00') : new Date();
    var dob = new Date(dobIso + 'T00:00:00');
    var age = ref.getFullYear() - dob.getFullYear();
    var m = ref.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && ref.getDate() < dob.getDate())) age--;
    return age;
  }

  function sanitizeField(el) {
    if (!el) return;
    var v = el.value;
    if (el.id === 'hostIdNum' || el.id === 'guestPassport') {
      v = v.toUpperCase().replace(/[^A-Z0-9-]/g, '');
    } else if (el.id === 'hostPhone') {
      v = v.replace(/[^0-9+\-\s()]/g, '');
    } else if (el.id === 'folioSearchInput') {
      v = v.toUpperCase().replace(/[^A-Z0-9-]/g, '');
    } else if (el.tagName === 'INPUT' && el.type === 'text') {
      v = v.replace(/[<>`{}]/g, '');
    }
    if (v !== el.value) el.value = v;
  }

  function setPreviewValue(id, value, fallback) {
    var el = $(id);
    if (!el) return;
    if (value && value.trim()) {
      el.textContent = value.trim();
      el.classList.remove('letter-placeholder');
    } else {
      el.textContent = fallback;
      el.classList.add('letter-placeholder');
    }
  }

  function getVal(id) {
    var el = $(id);
    return el && el.value !== undefined ? String(el.value) : '';
  }

  function getSelectedAirportIata() {
    var selAirport = $('airport');
    var airportIata = '';
    if (selAirport && selAirport.selectedIndex >= 0) {
      var selectedOpt = selAirport.options[selAirport.selectedIndex];
      airportIata = selectedOpt ? (selectedOpt.getAttribute('data-iata') || '') : '';
    }
    var codeVal = getVal('airportCode').trim().toUpperCase();
    if (!airportIata && codeVal.length === 3) airportIata = codeVal;
    return airportIata;
  }

  function buildFieldsPayload() {
    var fieldsPayload = {};
    fieldIds.forEach(function (id) { fieldsPayload[id] = getVal(id); });
    fieldsPayload.paperSize = getVal('paperSizeSelect') || 'letter';
    if (signatureStrokes.length > 0) {
      fieldsPayload.signatureStrokes = signatureStrokes;
    }
    return fieldsPayload;
  }

  function hydrateFormFields(fields) {
    if (!fields || typeof fields !== 'object') return;
    fieldIds.forEach(function (id) {
      var el = $(id);
      if (fields[id] !== undefined && fields[id] !== null && el) {
        el.value = fields[id];
      }
    });

    var customWrap = $('airportCustomWrap');
    var airportEl = $('airport');
    if (fields.airportIata) {
      var codeEl = $('airportCode');
      if (codeEl) codeEl.value = fields.airportIata;
      if (iataMap[fields.airportIata]) {
        if (airportsLoaded && airportEl) {
          airportEl.value = iataMap[fields.airportIata];
          pendingAirportValue = '';
          pendingAirportIata = '';
        } else {
          pendingAirportIata = fields.airportIata;
          pendingAirportValue = iataMap[fields.airportIata];
        }
        if (customWrap) customWrap.style.display = 'none';
      } else {
        if (airportsLoaded && airportEl) airportEl.value = 'Otro';
        else {
          pendingAirportIata = fields.airportIata;
          pendingAirportValue = 'Otro';
        }
        if (customWrap) customWrap.style.display = '';
      }
    } else if (fields.airportCustom) {
      if (airportEl) airportEl.value = 'Otro';
      var ac = $('airportCustom');
      if (ac) ac.value = fields.airportCustom;
      if (customWrap) customWrap.style.display = '';
    }

    if (fields.paperSize && (fields.paperSize === 'a4' || fields.paperSize === 'letter')) {
      var ps = $('paperSizeSelect');
      var dynStyle = $('dynamicPageStyle');
      if (ps) ps.value = fields.paperSize;
      if (dynStyle) dynStyle.textContent = '@page { size: ' + (fields.paperSize === 'a4' ? 'A4' : 'letter') + '; margin: 12mm; }';
    }

    if (Array.isArray(fields.signatureStrokes) && fields.signatureStrokes.length > 0) {
      signatureStrokes = fields.signatureStrokes;
      redrawSignatureCanvas();
    }

    updatePreview();
  }

  function updatePreview() {
    var city = getVal('issueCity').trim() || 'México';
    var today = new Date();
    var todayIso =
      today.getFullYear() + '-' +
      String(today.getMonth() + 1).padStart(2, '0') + '-' +
      String(today.getDate()).padStart(2, '0');

    setText('pvDate', city + ', a ' + formatSpanishDate(todayIso) + '.');
    setText('pvEnDate', city + ', ' + formatEnglishDate(todayIso) + '.');

    var activeAirportVal =
      !airportsLoaded && pendingAirportValue
        ? pendingAirportValue
        : (pendingAirportIata && iataMap[pendingAirportIata] ? iataMap[pendingAirportIata] : getVal('airport'));

    var isOtherAirport = activeAirportVal === 'Otro';
    var customWrap = $('airportCustomWrap');
    if (customWrap) customWrap.style.display = isOtherAirport ? '' : 'none';
    var airportText = isOtherAirport
      ? (getVal('airportCustom').trim() || '[Aeropuerto de llegada en México]')
      : activeAirportVal;

    setText('pvAirport', airportText);
    setText('pvEnAirport', airportText);

    var hostNameVal = getVal('hostName');
    var hostNatVal = getVal('hostNat');
    var hostIdTypeVal = getVal('hostIdType');
    var hostIdNumVal = getVal('hostIdNum');
    var hostJobVal = getVal('hostJob');
    var hostAddrVal = getVal('hostAddress');
    var hostPhoneVal = getVal('hostPhone');
    var guestNameVal = getVal('guestName');
    var guestNatVal = getVal('guestNat');
    var guestPassVal = getVal('guestPassport');
    var dob = getVal('guestDob');

    /* Slide 1: Carta oficial (siempre en español para INM) */
    setPreviewValue('pvHostName', hostNameVal, '[Nombre del anfitrión]');
    setPreviewValue('pvHostNat', hostNatVal, '[Nacionalidad]');
    setText('pvHostIdType', hostIdTypeVal);
    setPreviewValue('pvHostIdNum', hostIdNumVal, '[Núm. ID]');
    setText('pvHostJobWrap', hostJobVal.trim() ? ', de ocupación ' + hostJobVal.trim() : '');
    setPreviewValue('pvHostAddress', hostAddrVal, '[Domicilio completo en México]');
    setPreviewValue('pvHostPhone', hostPhoneVal, '[Teléfono]');

    setPreviewValue('pvGuestName', guestNameVal, '[Nombre del viajero]');
    setPreviewValue('pvGuestNat', guestNatVal, '[Nacionalidad]');
    setPreviewValue('pvGuestPassport', guestPassVal, '[Núm. de pasaporte]');

    var dobRow = $('pvGuestDobRow');
    if (dobRow) dobRow.style.display = dob ? '' : 'none';
    if (dob) setText('pvGuestDob', formatSpanishDate(dob));

    var minorBox = $('minorBox');
    var age = calcAge(dob, getVal('dateIn') || null);
    if (minorBox) {
      if (age !== null && age >= 0 && age < 18) {
        setText('minorAge', age);
        minorBox.classList.add('is-visible');
      } else {
        minorBox.classList.remove('is-visible');
      }
    }

    var relType = getVal('relationType');
    var relCustom = getVal('relation').trim();
    var relTextEs = relCustom || relLabelsEs[relType] || '';
    var relTextEn = relCustom || relLabelsEn[relType] || '';
    setPreviewValue('pvRelation', relTextEs, '[Vínculo]');

    var purposeVal = getVal('purpose');
    setText('pvPurpose', purposeVal);
    var dIn = getVal('dateIn');
    var dOut = getVal('dateOut');
    setPreviewValue('pvDateIn', dIn ? formatSpanishDate(dIn) : '', '[Fecha de llegada]');
    setPreviewValue('pvDateOut', dOut ? formatSpanishDate(dOut) : '', '[Fecha de salida]');

    var exp = getVal('expenses');
    var expEnText = 'The invited guest will cover their own travel and living expenses during their stay in Mexico.';
    var pkExpShort = T.pkExp.guest;
    if (exp === 'host') {
      setText('pvExpenses', 'Manifiesto que cubriré los gastos de hospedaje, alimentación y manutención durante su estancia en México.');
      expEnText = 'I confirm that I will cover lodging, meals, and living expenses during their stay in Mexico.';
      pkExpShort = T.pkExp.host;
    } else if (exp === 'shared') {
      setText('pvExpenses', 'Brindaré hospedaje en mi domicilio, mientras que los demás gastos de viaje y traslado serán cubiertos de forma compartida o por la persona invitada.');
      expEnText = 'I will provide lodging at my residence, while remaining travel expenses will be shared or covered by the guest.';
      pkExpShort = T.pkExp.shared;
    } else {
      setText('pvExpenses', 'La persona invitada cubrirá sus propios gastos de viaje y manutención durante su estancia en México.');
    }

    setPreviewValue('pvSigName', hostNameVal, '[Nombre del anfitrión]');
    setText('pvSigId', hostIdTypeVal + ': ' + (hostIdNumVal.trim() || '—'));

    /* Slide 2: Copia espejo (siempre en inglés) */
    setPreviewValue('pvEnHostName', hostNameVal, '[Host name]');
    setPreviewValue('pvEnHostNat', hostNatVal, '[Nationality]');
    setText('pvEnHostIdType', idTypeEnMap[hostIdTypeVal] || hostIdTypeVal);
    setPreviewValue('pvEnHostIdNum', hostIdNumVal, '[ID number]');
    setText('pvEnHostJobWrap', hostJobVal.trim() ? ', occupation ' + hostJobVal.trim() : '');
    setPreviewValue('pvEnHostAddress', hostAddrVal, '[Full address in Mexico]');
    setPreviewValue('pvEnHostPhone', hostPhoneVal, '[Phone]');
    setPreviewValue('pvEnGuestName', guestNameVal, '[Guest name]');
    setPreviewValue('pvEnGuestNat', guestNatVal, '[Nationality]');
    setPreviewValue('pvEnGuestPassport', guestPassVal, '[Passport number]');

    var enDobRow = $('pvEnGuestDobRow');
    if (enDobRow) enDobRow.style.display = dob ? '' : 'none';
    if (dob) setText('pvEnGuestDob', formatEnglishDate(dob));

    setPreviewValue('pvEnRelation', relTextEn, '[Relationship]');
    setText('pvEnPurpose', purpEnMap[purposeVal] || 'tourism and personal visit');
    setPreviewValue('pvEnDateIn', dIn ? formatEnglishDate(dIn) : '', '[Arrival date]');
    setPreviewValue('pvEnDateOut', dOut ? formatEnglishDate(dOut) : '', '[Departure date]');
    setText('pvEnExpenses', expEnText);

    /* Resumen corto ($5 USD) */
    setText('pvEnSumHost', hostNameVal.trim() || '[Host]');
    setText('pvEnSumGuest', guestNameVal.trim() || '[Guest]');
    setText('pvEnSumPass', guestPassVal.trim() || '—');
    setText('pvEnSumIn', dIn ? formatEnglishDate(dIn) : '—');
    setText('pvEnSumOut', dOut ? formatEnglishDate(dOut) : '—');
    setText('pvEnSumAddr', hostAddrVal.trim() || '—');

    /* Slide 3: Pocket Card */
    setText('pkGuestName', guestNameVal.trim() || T.pkGuestFallback);
    setText('pkPassport', guestPassVal.trim() || '—');
    setText('pkRelation', (currentLang === 'en' ? relTextEn : relTextEs) || '—');
    setText('pkDateIn', dIn ? formatLocalDate(dIn) : '—');
    setText('pkDateOut', dOut ? formatLocalDate(dOut) : '—');
    setText('pkAirport', airportText || '—');
    setText('pkHostName', hostNameVal.trim() || T.pkHostFallback);
    setText('pkHostPhone', hostPhoneVal.trim() || '—');
    setText('pkHostAddress', hostAddrVal.trim() || '—');
    setText('pkExpenses', pkExpShort);

    validateAndScore();
    saveDraft();
  }

  function validateAndScore() {
    var reqFields = document.querySelectorAll('[data-req="1"]');
    var filled = 0;
    reqFields.forEach(function (el) {
      var v = el.value.trim();
      var invalid = el.id === 'hostPhone' && v && v.replace(/\D/g, '').length < 8;
      el.classList.toggle('is-invalid', invalid);
      if (v && !invalid) filled++;
    });

    var chks = document.querySelectorAll('.chk-annex');
    var checked = 0;
    chks.forEach(function (c) { if (c.checked) checked++; });

    var reqScore = reqFields.length ? (filled / reqFields.length) * 0.75 : 0;
    var chkScore = chks.length ? (checked / chks.length) * 0.25 : 0;
    var pct = Math.round((reqScore + chkScore) * 100);
    setText('progressPct', pct + '%');
    var fillEl = $('progressFill');
    if (fillEl) fillEl.style.width = pct + '%';

    var dIn = getVal('dateIn');
    var dOut = getVal('dateOut');
    var dateOutEl = $('dateOut');
    var alertEl = $('tripAlert');
    var daysBadge = $('daysBadge');
    setText('pvDaysText', '');
    setText('pvEnDaysText', '');
    setText('pvEnSumDays', '');

    if (dIn && dOut && isValidIsoDate(dIn) && isValidIsoDate(dOut)) {
      var days = calcDaysUtc(dIn, dOut);
      var lblLocal = T.dayLabel(days);
      var lblEsStay = T.dayLabelEsStay(days);
      var lblEn = days === 1 ? '1 day' : days + ' days';

      if (days <= 0) {
        if (alertEl) { alertEl.className = 'alert-pill is-err'; alertEl.textContent = T.stayErrOrder; }
        if (daysBadge) daysBadge.textContent = '';
        if (dateOutEl) dateOutEl.classList.add('is-invalid');
      } else if (days > 180) {
        if (alertEl) { alertEl.className = 'alert-pill is-warn'; alertEl.textContent = T.stayWarn180(lblLocal); }
        if (daysBadge) daysBadge.textContent = lblLocal;
        setText('pvDaysText', ' (' + lblEsStay + ')');
        setText('pvEnDaysText', ' (' + lblEn + ')');
        setText('pvEnSumDays', ' (' + lblEn + ')');
        if (dateOutEl) dateOutEl.classList.remove('is-invalid');
      } else {
        if (alertEl) { alertEl.className = 'alert-pill is-ok'; alertEl.textContent = T.stayOk(lblLocal); }
        if (daysBadge) daysBadge.textContent = lblLocal;
        setText('pvDaysText', ' (' + lblEsStay + ')');
        setText('pvEnDaysText', ' (' + lblEn + ')');
        setText('pvEnSumDays', ' (' + lblEn + ')');
        if (dateOutEl) dateOutEl.classList.remove('is-invalid');
      }
    } else {
      if (alertEl) { alertEl.className = 'alert-pill'; alertEl.textContent = ''; }
      if (daysBadge) daysBadge.textContent = '';
      if (dateOutEl) dateOutEl.classList.remove('is-invalid');
    }
  }

  function saveDraft() {
    var data = { lang: currentLang, fields: {}, checks: {} };
    fieldIds.forEach(function (id) {
      if (id === 'airport' && !airportsLoaded && pendingAirportValue) {
        data.fields[id] = pendingAirportValue;
      } else {
        var el = $(id);
        if (el) data.fields[id] = el.value;
      }
    });
    document.querySelectorAll('.chk-annex').forEach(function (c) {
      if (c.id) data.checks[c.id] = c.checked;
    });
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) {}
  }

  function loadDraft() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var data = JSON.parse(raw);
      if (data && data.fields) {
        fieldIds.forEach(function (id) {
          var el = $(id);
          if (data.fields[id] !== undefined && data.fields[id] !== null) {
            if (id === 'airport' && !airportsLoaded) pendingAirportValue = data.fields[id];
            if (el) el.value = data.fields[id];
          }
        });
        if (data.fields.airportCode && data.fields.airportCode.length === 3 && !airportsLoaded) {
          pendingAirportIata = String(data.fields.airportCode).toUpperCase();
        }
      }
      if (data && data.checks) {
        Object.keys(data.checks).forEach(function (cid) {
          var chk = $(cid);
          if (chk) chk.checked = !!data.checks[cid];
        });
      }
    } catch (e) {
      console.warn('Draft load error:', e);
    }
  }

  function syncEditsBadge() {
    var badge = $('folioEditsLeft');
    var saveBtn = $('btnSaveFolioEdits');
    if (activePaidPlan === '15' && currentEditsLeft !== null) {
      if (badge) {
        badge.textContent = T.folioEditsBadge(currentEditsLeft);
        badge.style.display = 'inline-block';
      }
      if (saveBtn) {
        saveBtn.style.display = '';
        saveBtn.disabled = currentEditsLeft === 0;
      }
    } else {
      if (badge) badge.style.display = 'none';
      if (saveBtn) saveBtn.style.display = 'none';
    }
  }

  function applyPlanEntitlements(plan) {
    activePaidPlan = plan;
    var isPaid = plan === '5' || plan === '15';
    var is15 = plan === '15';

    var sheet = $('letterSheet');
    var paperSel = $('paperSizeSelect');
    var dynStyle = $('dynamicPageStyle');
    var enOverlay = $('enLockOverlay');
    var enContent = $('enLetterContent');
    var enSummary = $('pvEnSummaryOnly');
    var enFull = $('pvEnFullBody');
    var slideEn = $('slideEn');
    var slidePocket = $('slidePocket');
    var pocketFrame = document.querySelector('.pocket-card-frame');
    var gName = $('guestName');
    var gPass = $('guestPassport');
    var gNameHint = $('guestNameLockHint');
    var btnEditBanner = $('btnEditFolioBanner');

    if (pocketFrame) pocketFrame.classList.toggle('is-unlocked', is15);
    if (sheet) sheet.classList.toggle('is-paid', isPaid);
    if (paperSel) {
      paperSel.disabled = !isPaid;
      if (!isPaid) paperSel.value = 'letter';
    }
    if (!isPaid && dynStyle) dynStyle.textContent = '@page { size: letter; margin: 12mm; }';

    if (enOverlay) enOverlay.style.display = isPaid ? 'none' : 'flex';
    if (enContent) enContent.classList.toggle('lock-blur', !isPaid);
    if (slideEn) slideEn.classList.toggle('is-printable', isPaid);
    if (slidePocket) slidePocket.classList.toggle('is-printable', is15);

    if (enSummary) enSummary.style.display = plan === '5' ? 'block' : 'none';
    if (enFull) enFull.style.display = plan === '5' ? 'none' : 'block';

    // Candado doble para plan $15: nombre completo y pasaporte
    if (gName) gName.readOnly = is15;
    if (gPass) gPass.readOnly = is15;
    if (gNameHint) gNameHint.style.display = is15 ? 'block' : 'none';
    if (btnEditBanner) btnEditBanner.style.display = is15 ? '' : 'none';

    syncEnBanner(plan);
    syncPocketRibbon(plan);
    syncEditsBadge();
    updatePrintButtonVisibility();
  }

  function openModal(id) {
    var el = $(id);
    if (el) el.classList.add('is-open');
  }

  function closeModal(id) {
    var el = $(id);
    if (el) el.classList.remove('is-open');
  }

  function startCountdown(expiresAt) {
    if (ttlTimer) clearInterval(ttlTimer);
    function tick() {
      var diff = Math.max(0, expiresAt - Date.now());
      var h = Math.floor(diff / 3600000);
      var m = Math.floor((diff % 3600000) / 60000);
      var s = Math.floor((diff % 60000) / 1000);
      setText(
        'ttlCountdown',
        String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0')
      );
      if (diff === 0) clearAll();
    }
    tick();
    ttlTimer = setInterval(tick, 1000);
  }

  /* Firma digital (canvas + trazos vectoriales para el Worker) */
  var sigCanvas = null;
  var sigCtx = null;
  var drawing = false;

  function getCanvasPos(e) {
    var rect = sigCanvas.getBoundingClientRect();
    var clientX = e.touches ? e.touches[0].clientX : e.clientX;
    var clientY = e.touches ? e.touches[0].clientY : e.clientY;
    var x = (clientX - rect.left) * (sigCanvas.width / rect.width);
    var y = (clientY - rect.top) * (sigCanvas.height / rect.height);
    return {
      x: Math.max(0, Math.min(sigCanvas.width, x)),
      y: Math.max(0, Math.min(sigCanvas.height, y)),
      nx: Math.round(Math.max(0, Math.min(1, x / sigCanvas.width)) * 10000) / 10000,
      ny: Math.round(Math.max(0, Math.min(1, y / sigCanvas.height)) * 10000) / 10000
    };
  }

  function redrawSignatureCanvas() {
    if (!sigCtx || !sigCanvas) return;
    sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
    signatureStrokes.forEach(function (stroke) {
      if (!Array.isArray(stroke) || stroke.length < 2) return;
      sigCtx.beginPath();
      sigCtx.moveTo(stroke[0][0] * sigCanvas.width, stroke[0][1] * sigCanvas.height);
      for (var i = 1; i < stroke.length; i++) {
        sigCtx.lineTo(stroke[i][0] * sigCanvas.width, stroke[i][1] * sigCanvas.height);
      }
      sigCtx.stroke();
    });
    var img = $('pvSigImg');
    if (img) {
      if (signatureStrokes.length > 0) {
        img.src = sigCanvas.toDataURL('image/png');
        img.style.display = 'block';
      } else {
        img.style.display = 'none';
        img.src = '';
      }
    }
  }

  function clearSignature() {
    signatureStrokes = [];
    currentStroke = null;
    if (sigCtx && sigCanvas) sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
    var img = $('pvSigImg');
    if (img) { img.style.display = 'none'; img.src = ''; }
  }

  function clearFolioSessionState() {
    sessionTokenCache = {};
    try { localStorage.removeItem(FOLIO_KEY); } catch (e) {}
    var banner = $('folioBanner');
    if (banner) banner.classList.remove('is-visible');
    var actions = $('folioModalActions');
    if (actions) actions.style.display = 'none';
    setText('folioCode', '—');
    refreshAllDownloadButtons(null, null);
    currentEditsLeft = null;
    applyPlanEntitlements(null);
    if (ttlTimer) clearInterval(ttlTimer);
  }

  function clearAll() {
    pendingAirportValue = '';
    pendingAirportIata = '';
    singleEmailMode = false;
    fieldIds.forEach(function (id) {
      var el = $(id);
      if (!el) return;
      if (el.tagName === 'SELECT') el.selectedIndex = 0;
      else el.value = '';
    });
    var customWrap = $('airportCustomWrap');
    if (customWrap) customWrap.style.display = 'none';
    document.querySelectorAll('.chk-annex').forEach(function (c) { c.checked = false; });
    clearSignature();
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    var confirmBtn = $('checkoutConfirmBtn');
    if (confirmBtn) confirmBtn.disabled = false;
    if ($('btnSingleEmailToggle')) syncSingleEmailUI();
    clearFolioSessionState();
    updatePreview();
  }

  /* Modal de checkout + modo un solo correo + aviso obligatorio de identidad */
  function openCheckoutModal(plan) {
    pendingPlan = plan;
    var alertBox = $('checkoutAlert');
    if (alertBox) { alertBox.className = 'alert-pill'; alertBox.textContent = ''; }
    var confirmBtn = $('checkoutConfirmBtn');
    if (confirmBtn) confirmBtn.disabled = false;

    if (plan === 'free') {
      setText('checkoutModalTitle', T.checkout.freeTitle);
      setText('checkoutPlanSummary', T.checkout.freeSummary);
      setText('checkoutConfirmBtn', T.checkout.freeCta);
    } else if (plan === '5') {
      var p5 = fmtPrice('5');
      setText('checkoutModalTitle', T.checkout.p5Title(p5));
      setText('checkoutPlanSummary', T.checkout.p5Summary);
      setText('checkoutConfirmBtn', T.checkout.paidCta(p5));
    } else {
      var p15 = fmtPrice('15');
      setText('checkoutModalTitle', T.checkout.p15Title(p15));
      setText('checkoutPlanSummary', T.checkout.p15Summary);
      setText('checkoutConfirmBtn', T.checkout.paidCta(p15));
    }

    syncSingleEmailUI();

    var warnBox = ensureCheckoutIdentityWarning();
    if (warnBox) {
      if (plan === 'free') {
        warnBox.className = 'alert-pill';
        warnBox.textContent = '';
      } else {
        warnBox.className = 'alert-pill is-warn';
        warnBox.textContent =
          T.checkout.lockNoticeBase +
          T.checkout.lockNoticePreview(getVal('guestName').trim(), getVal('guestPassport').trim());
      }
    }
    openModal('checkoutModal');
  }

  /* Edición inline en el formulario principal */
  function focusInlineEdit() {
    var formCol = $('formCol');
    if (formCol && formCol.scrollIntoView) {
      formCol.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    showToast(T.editFocusToast, 'info');
  }

  function saveInlineFolioEdits() {
    var fc = $('folioCode');
    var code = fc ? (fc.textContent || '').trim().toUpperCase() : '';
    var btn = $('btnSaveFolioEdits');
    var dIn = getVal('dateIn');
    var dOut = getVal('dateOut');

    if ((dIn && !isValidIsoDate(dIn)) || (dOut && !isValidIsoDate(dOut))) {
      showToast(T.editErrInvalidDate, 'err');
      return;
    }
    if (dIn && dOut && calcDaysUtc(dIn, dOut) <= 0) {
      showToast(T.editErrDates, 'err');
      return;
    }

    var sessionToken = getStoredTokenFor(code);
    if (!code || !/^RV-[A-Z2-9]{6,10}$/.test(code)) {
      showToast(T.editErrNoFolio, 'err');
      return;
    }
    if (!sessionToken) {
      showToast(T.editErrNoToken, 'warn');
      return;
    }

    var fieldsPayload = buildFieldsPayload();
    if (btn) btn.disabled = true;
    showToast(T.editSaving, 'info');

    fetch(API_BASE + '/folio/' + encodeURIComponent(code), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': sessionToken },
      body: JSON.stringify({
        sessionToken: sessionToken,
        airportIata: getSelectedAirportIata(),
        fields: fieldsPayload
      })
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (!res.ok || !res.data.ok) {
          if (btn) btn.disabled = false;
          showToast((res.data && res.data.error) || T.editErrFail, 'err');
          return;
        }
        if (res.data.fields) hydrateFormFields(res.data.fields);
        currentEditsLeft = res.data.editsLeft;
        syncEditsBadge();
        if (res.data.sessionToken) {
          saveFolioObj({ code: res.data.folio, expiresAt: res.data.expiresAt, token: res.data.sessionToken });
        }
        refreshAllDownloadButtons(res.data.downloadUrls || currentDownloadUrls, '15');
        showToast(currentEditsLeft === 0 ? T.editNoMore : T.editOk(res.data.editsLeft), 'ok');
      })
      .catch(function () {
        if (btn) btn.disabled = false;
        showToast(T.editErrConn, 'warn');
      });
  }

  /* Aplicar sesión validada */
  function applyActivatedSession(info) {
    var tokenToSave = info.sessionToken || getStoredTokenFor(info.folio);
    saveFolioObj({ code: info.folio, expiresAt: info.expiresAt, token: tokenToSave });
    setText('folioCode', info.folio);
    var banner = $('folioBanner');
    if (banner) banner.classList.add('is-visible');
    if (info.expiresAt) startCountdown(info.expiresAt);

    var editBtnModal = $('btnEditFromFolioModal');
    if (!info.sessionValid) {
      if (editBtnModal) editBtnModal.style.display = 'none';
      refreshAllDownloadButtons(null, null);
      return;
    }

    currentEditsLeft = typeof info.editsLeft === 'number' ? info.editsLeft : null;
    if (info.fields) hydrateFormFields(info.fields);

    if (info.status === 'paid') {
      applyPlanEntitlements(info.plan);
      refreshAllDownloadButtons(info.downloadUrls || null, info.plan);
    } else {
      applyPlanEntitlements(null);
      refreshAllDownloadButtons(info.downloadUrls || null, null);
    }
    if (editBtnModal) editBtnModal.style.display = (info.plan === '15' && info.status === 'paid') ? '' : 'none';
  }

  function cleanTransientUrlParams() {
    if (!window.history || typeof window.history.replaceState !== 'function') return;
    var url = new URL(window.location.href);
    var changed = false;
    ['token', 'pago', 'accion', 'session_id'].forEach(function (k) {
      if (url.searchParams.has(k)) { url.searchParams.delete(k); changed = true; }
    });
    if (changed) {
      var next = url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '') + url.hash;
      window.history.replaceState({}, '', next);
    }
  }

  /* Retorno de Stripe o acceso por enlace del correo */
  function checkPaymentReturn(attempt) {
    attempt = attempt || 0;
    var params = new URLSearchParams(window.location.search);
    var fCode = (params.get('folio') || '').trim().toUpperCase();
    var pago = params.get('pago');
    var urlToken = params.get('token') || '';
    var sessionId = params.get('session_id') || '';
    var accion = params.get('accion') || '';
    if (!fCode || !/^RV-[A-Z2-9]{6,10}$/.test(fCode)) return;

    var tokenToUse = urlToken || getStoredTokenFor(fCode);
    var qs = [];
    if (tokenToUse) qs.push('token=' + encodeURIComponent(tokenToUse));
    if (sessionId) qs.push('session_id=' + encodeURIComponent(sessionId));
    var reqUrl = API_BASE + '/folio/' + encodeURIComponent(fCode) + (qs.length ? '?' + qs.join('&') : '');

    fetch(reqUrl)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.ok) return;
        if (data.active && data.expiresAt) applyActivatedSession(data);

        if (data.status === 'paid') {
          if (pago === 'ok') {
            showToast(data.sessionValid ? T.payOk(data.folio) : T.payOkNoSession(data.folio), 'ok');
          } else if (accion === 'editar' && data.plan === '15' && data.sessionValid) {
            focusInlineEdit();
          } else if (accion === 'eliminar') {
            openModal('deleteConfirmModal');
          } else if (accion === 'descargar') {
            var target = $('serverPdfDownloads') || $('folioBanner');
            if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
          cleanTransientUrlParams();
        } else if (pago === 'ok' && attempt < 3) {
          setTimeout(function () { checkPaymentReturn(attempt + 1); }, 2500);
        } else if (pago === 'cancelado') {
          showToast(T.payCancel(data.folio), 'warn');
          cleanTransientUrlParams();
        }
      })
      .catch(function () {});
  }

  function restoreSavedSession() {
    var saved = getSavedFolioObj();
    if (!saved || !saved.code || !saved.expiresAt || saved.expiresAt <= Date.now()) return;
    if (saved.token) sessionTokenCache[saved.code] = saved.token;
    setText('folioCode', saved.code);
    var banner = $('folioBanner');
    if (banner) banner.classList.add('is-visible');
    startCountdown(saved.expiresAt);
    var reqUrl = API_BASE + '/folio/' + encodeURIComponent(saved.code) + (saved.token ? '?token=' + encodeURIComponent(saved.token) : '');
    fetch(reqUrl)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !data.ok) return;
        if (data.active && data.status !== 'deleted') applyActivatedSession(data);
        else clearFolioSessionState();
      })
      .catch(function () {});
  }

  function initConsentBanner() {
    var banner = $('consentBanner');
    if (!banner) return;
    var mode = banner.getAttribute('data-consent-mode');
    var saved = '';
    try { saved = localStorage.getItem(CONSENT_KEY) || ''; } catch (e) {}
    if (mode === 'on' && !saved) banner.hidden = false;

    on('consentAcceptBtn', 'click', function () {
      try { localStorage.setItem(CONSENT_KEY, 'accepted'); } catch (e) {}
      banner.hidden = true;
      window.dispatchEvent(new CustomEvent('rv:consent', { detail: { accepted: true } }));
    });
    on('consentRejectBtn', 'click', function () {
      try { localStorage.setItem(CONSENT_KEY, 'rejected'); } catch (e) {}
      banner.hidden = true;
      window.dispatchEvent(new CustomEvent('rv:consent', { detail: { accepted: false } }));
    });
  }

  function init() {
    /* Auto-ocultar cabecera en móvil */
    var appHeader = $('appHeader');
    var lastScrollY = window.scrollY || 0;
    if (appHeader) {
      window.addEventListener('scroll', function () {
        var y = window.scrollY || 0;
        if (window.innerWidth <= 768) {
          if (y > 90 && y > lastScrollY + 6) appHeader.classList.add('is-hidden');
          else if (y < lastScrollY - 6 || y <= 40) appHeader.classList.remove('is-hidden');
        } else {
          appHeader.classList.remove('is-hidden');
        }
        lastScrollY = Math.max(0, y);
      }, { passive: true });
    }

    /* Delegación global de data-track hacia /api/track y dataLayer */
    document.addEventListener('click', function (e) {
      var el = e.target && e.target.closest ? e.target.closest('[data-track]') : null;
      if (el) trackEvent(el.getAttribute('data-track'));
    }, { passive: true });

    /* Reactivar botón si regresan desde Stripe con botón Atrás (bfcache) */
    window.addEventListener('pageshow', function () {
      var btn = $('checkoutConfirmBtn');
      if (btn) btn.disabled = false;
    });

    /* Botón superior Descargar PDF gratis */
    on('btnDownloadFreeHeader', 'click', function () { openCheckoutModal('free'); });

    /* Carrusel */
    document.querySelectorAll('[data-slide-btn]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        showSlide(btn.getAttribute('data-slide-btn'));
      });
    });
    on('slidePrev', 'click', function () {
      showSlide(slides[(currentSlideIndex - 1 + slides.length) % slides.length]);
    });
    on('slideNext', 'click', function () {
      showSlide(slides[(currentSlideIndex + 1) % slides.length]);
    });

    /* Selector de tamaño de papel (Letter / A4) */
    on('paperSizeSelect', 'change', function () {
      var sz = this.value === 'a4' ? 'A4' : 'letter';
      var dynStyle = $('dynamicPageStyle');
      if (dynStyle) dynStyle.textContent = '@page { size: ' + sz + '; margin: 12mm; }';
    });

    /* Botones directos de compra / descarga */
    document.querySelectorAll('[data-plan-select]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var plan = btn.getAttribute('data-plan-select');
        if (plan === 'free' || plan === '5' || plan === '15') openCheckoutModal(plan);
      });
    });

    /* Pestañas de planes */
    document.querySelectorAll('[data-plan-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var tab = btn.getAttribute('data-plan-tab');
        activePlanTab = activePlanTab === tab ? null : tab;
        renderPlanDrawer();
      });
    });
    on('drawerCloseBtn', 'click', function () { activePlanTab = null; renderPlanDrawer(); });
    on('drawerActionBtn', 'click', function () { if (activePlanTab) openCheckoutModal(activePlanTab); });

    /* CTAs de bloqueos y muestra */
    on('btnUnlockEn5', 'click', function () { openCheckoutModal('5'); });
    on('btnUnlockEn15', 'click', function () { openCheckoutModal('15'); });
    on('btnBuyPocket15', 'click', function () { openCheckoutModal('15'); });
    on('btnUnlockPocketGate', 'click', function () { openCheckoutModal('15'); });
    on('btnOpenSample', 'click', function () { openModal('sampleModal'); });
    on('sampleBuyBtn', 'click', function () { closeModal('sampleModal'); openCheckoutModal('15'); });

    /* Ejemplo rápido (respeta candado doble) */
    on('btnExample', 'click', function () {
      var set = function (id, v) { var el = $(id); if (el && !el.readOnly) el.value = v; };
      set('hostName', 'Carlos Alberto Ramírez Hernández');
      set('hostNat', 'Mexicana');
      set('hostIdType', 'Credencial para votar (INE)');
      set('hostIdNum', 'IDMEX2048912345');
      set('hostJob', 'Arquitecto');
      set('hostAddress', 'Av. Chapultepec Sur 480, Col. Americana, C.P. 44160, Guadalajara, Jalisco');
      set('hostPhone', '+52 33 5550 1982');
      set('guestName', 'Ana Sofía Gómez Torres');
      set('guestNat', 'Colombiana');
      set('guestPassport', 'AR982341');
      set('guestDob', '1994-06-15');
      set('relationType', 'pareja');
      set('relation', 'Pareja (2 años de relación)');
      set('airportCode', 'GDL');
      if (airportsLoaded && $('airport')) {
        $('airport').value = iataMap.GDL;
        pendingAirportValue = '';
        pendingAirportIata = '';
      } else {
        pendingAirportIata = 'GDL';
        pendingAirportValue = iataMap.GDL;
      }
      var customWrap = $('airportCustomWrap');
      if (customWrap) customWrap.style.display = 'none';
      set('dateIn', '2027-01-15');
      set('dateOut', '2027-02-02');
      set('purpose', 'turismo y visita personal, sin realizar actividades remuneradas');
      set('expenses', 'shared');
      set('issueCity', 'Guadalajara, Jalisco');
      ['chk1', 'chk2', 'chk3', 'chk4'].forEach(function (id) { var c = $(id); if (c) c.checked = true; });
      updatePreview();
    });

    /* Borrado, impresión y cierre de modales */
    on('btnClear', 'click', function () {
      var saved = getSavedFolioObj();
      if (saved && saved.code) openModal('deleteConfirmModal');
      else clearAll();
    });
    on('btnDeleteNow', 'click', function () { openModal('deleteConfirmModal'); });
    on('btnDeleteFromFolioModal', 'click', function () { closeModal('folioModal'); openModal('deleteConfirmModal'); });
    on('btnPrintBanner', 'click', function () { window.print(); });
    on('btnPrintActive', 'click', function () { window.print(); });

    /* Edición inline en el formulario */
    on('btnEditFolioBanner', 'click', focusInlineEdit);
    on('btnEditFromFolioModal', 'click', function () { closeModal('folioModal'); focusInlineEdit(); });
    on('btnSaveFolioEdits', 'click', saveInlineFolioEdits);

    on('confirmDeleteBtn', 'click', function () {
      var fc = $('folioCode');
      var code = fc ? (fc.textContent || '').trim().toUpperCase() : '';
      if (!code || code === '—') {
        var saved = getSavedFolioObj();
        code = saved && saved.code ? saved.code : '';
      }
      closeModal('deleteConfirmModal');
      if (!code || !/^RV-[A-Z2-9]{6,10}$/.test(code)) { clearAll(); return; }
      var token = getStoredTokenFor(code);
      fetch(API_BASE + '/folio/' + encodeURIComponent(code), {
        method: 'DELETE',
        headers: token ? { 'X-Session-Token': token } : undefined
      })
        .then(function (r) {
          if (r.ok || r.status === 404 || r.status === 410) {
            clearAll();
            showToast(T.delOkLocal, 'ok');
            return;
          }
          if (r.status === 401) {
            showToast(T.delErrAuth, 'err');
            return;
          }
          clearAll();
          showToast(T.delWarnServer, 'warn');
        })
        .catch(function () {
          clearAll();
          showToast(T.delWarnServer, 'warn');
        });
    });

    document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
      btn.addEventListener('click', function () { closeModal(btn.getAttribute('data-close-modal')); });
    });
    document.querySelectorAll('.modal-backdrop').forEach(function (bg) {
      bg.addEventListener('click', function (e) { if (e.target === bg) bg.classList.remove('is-open'); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop.is-open').forEach(function (bg) { bg.classList.remove('is-open'); });
      }
    });

    /* Confirmación de descarga / checkout Stripe */
    on('checkoutConfirmBtn', 'click', function () {
      var hEmail = getVal('dlHostEmail').trim();
      var gEmail = getVal('dlGuestEmail').trim();
      var useSingleEmail = pendingPlan !== 'free' && singleEmailMode;
      var alertBox = $('checkoutAlert');
      var btn = $('checkoutConfirmBtn');

      if (!EMAIL_RE.test(hEmail)) {
        if (alertBox) {
          alertBox.className = 'alert-pill is-err';
          alertBox.textContent = useSingleEmail ? T.checkout.errSingleEmail : T.checkout.errHostEmail;
        }
        return;
      }
      if (pendingPlan !== 'free' && !useSingleEmail && !EMAIL_RE.test(gEmail)) {
        if (alertBox) { alertBox.className = 'alert-pill is-err'; alertBox.textContent = T.checkout.errGuestEmailReq; }
        return;
      }
      if (!useSingleEmail && gEmail && !EMAIL_RE.test(gEmail)) {
        if (alertBox) { alertBox.className = 'alert-pill is-err'; alertBox.textContent = T.checkout.errGuestEmailFmt; }
        return;
      }
      if (pendingPlan !== 'free' && (!getVal('guestName').trim() || !getVal('guestPassport').trim())) {
        if (alertBox) { alertBox.className = 'alert-pill is-err'; alertBox.textContent = T.checkout.errIdentityReq; }
        return;
      }

      var cDateIn = getVal('dateIn');
      var cDateOut = getVal('dateOut');
      if ((cDateIn && !isValidIsoDate(cDateIn)) || (cDateOut && !isValidIsoDate(cDateOut))) {
        if (alertBox) { alertBox.className = 'alert-pill is-err'; alertBox.textContent = T.editErrInvalidDate; }
        return;
      }
      if (cDateIn && cDateOut && calcDaysUtc(cDateIn, cDateOut) <= 0) {
        if (alertBox) { alertBox.className = 'alert-pill is-err'; alertBox.textContent = T.editErrDates; }
        return;
      }

      var fieldsPayload = buildFieldsPayload();
      var turnstileInput = document.querySelector('[name="cf-turnstile-response"]');
      var turnstileToken = turnstileInput ? turnstileInput.value : '';

      if (btn) btn.disabled = true;
      if (alertBox) { alertBox.className = 'alert-pill is-info'; alertBox.textContent = T.checkout.generating; }

      fetch(API_BASE + '/folio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan: pendingPlan,
          hostEmail: hEmail,
          guestEmail: useSingleEmail ? hEmail : gEmail,
          singleEmail: useSingleEmail,
          lang: currentLang,
          airportIata: getSelectedAirportIata(),
          fields: fieldsPayload,
          turnstileToken: turnstileToken
        })
      })
        .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
        .then(function (result) {
          if (!result.ok || !result.data.ok) {
            if (btn) btn.disabled = false;
            resetTurnstile();
            if (alertBox) { alertBox.className = 'alert-pill is-err'; alertBox.textContent = (result.data && result.data.error) || T.checkout.errCreate; }
            return;
          }

          var saved = { code: result.data.folio, expiresAt: result.data.expiresAt, token: result.data.sessionToken || '' };
          saveFolioObj(saved);
          setText('folioCode', saved.code);
          var banner = $('folioBanner');
          if (banner) banner.classList.add('is-visible');
          startCountdown(saved.expiresAt);

          if (pendingPlan === 'free') {
            if (btn) btn.disabled = false;
            refreshAllDownloadButtons(result.data.downloadUrls || null, null);
            closeModal('checkoutModal');
            var freeUrl = result.data.downloadUrls && safeUrl(result.data.downloadUrls.es);
            if (freeUrl) {
              var win = window.open(freeUrl, '_blank', 'noopener');
              showToast(win ? T.freeReady(saved.code) : T.freePopupBlocked(saved.code), win ? 'ok' : 'warn');
              var dlTarget = $('serverPdfDownloads') || $('folioBanner');
              if (dlTarget && dlTarget.scrollIntoView) dlTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } else {
              showSlide('es');
              window.print();
            }
            return;
          }

          if (alertBox) { alertBox.className = 'alert-pill is-info'; alertBox.textContent = T.checkout.redirectStripe; }
          fetch(API_BASE + '/checkout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folio: saved.code })
          })
            .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
            .then(function (payRes) {
              if (!payRes.ok || !payRes.data.ok || !payRes.data.checkoutUrl) {
                if (btn) btn.disabled = false;
                if (alertBox) { alertBox.className = 'alert-pill is-err'; alertBox.textContent = (payRes.data && payRes.data.error) || T.checkout.errStripe; }
                return;
              }
              window.location.href = payRes.data.checkoutUrl;
            })
            .catch(function () {
              if (btn) btn.disabled = false;
              if (alertBox) { alertBox.className = 'alert-pill is-err'; alertBox.textContent = T.checkout.errPayConn; }
            });
        })
        .catch(function () {
          if (btn) btn.disabled = false;
          resetTurnstile();
          if (alertBox) { alertBox.className = 'alert-pill is-err'; alertBox.textContent = T.checkout.errConn; }
        });
    });

    /* Consultar folio + sesión verificada por correo */
    on('btnLookupFolio', 'click', function () {
      ensureFolioEmailField();
      var resEl = $('folioSearchResult');
      if (resEl) { resEl.className = 'alert-pill'; resEl.textContent = ''; }
      var actionsEl = $('folioModalActions');
      if (actionsEl) actionsEl.style.display = 'none';
      var hintEl = $('folioSearchEditsHint');
      if (hintEl) hintEl.style.display = 'none';
      var dlEl = $('folioModalDownloads');
      if (dlEl) dlEl.innerHTML = '';
      openModal('folioModal');
      var searchInp = $('folioSearchInput');
      if (searchInp) searchInp.focus();
    });

    on('folioSearchBtn', 'click', function () {
      var emailEl = ensureFolioEmailField();
      var query = getVal('folioSearchInput').trim().toUpperCase();
      var emailVal = emailEl ? emailEl.value.trim() : '';
      var resEl = $('folioSearchResult');
      var actionsEl = $('folioModalActions');
      var hintEl = $('folioSearchEditsHint');
      if (actionsEl) actionsEl.style.display = 'none';
      if (hintEl) hintEl.style.display = 'none';
      var dlEl = $('folioModalDownloads');
      if (dlEl) dlEl.innerHTML = '';

      if (!query) {
        if (resEl) { resEl.className = 'alert-pill is-warn'; resEl.textContent = T.folioNeedCode; }
        return;
      }
      if (emailVal && !EMAIL_RE.test(emailVal)) {
        if (resEl) { resEl.className = 'alert-pill is-warn'; resEl.textContent = T.folioBadEmail; }
        if (emailEl) emailEl.focus();
        return;
      }

      if (resEl) { resEl.className = 'alert-pill is-info'; resEl.textContent = T.folioChecking; }

      var reqPromise;
      if (emailVal) {
        reqPromise = fetch(API_BASE + '/folio/' + encodeURIComponent(query) + '/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: emailVal })
        });
      } else {
        var existingToken = getStoredTokenFor(query);
        var url = API_BASE + '/folio/' + encodeURIComponent(query) + (existingToken ? '?token=' + encodeURIComponent(existingToken) : '');
        reqPromise = fetch(url);
      }

      reqPromise
        .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
        .then(function (result) {
          if (!result.ok || !result.data.ok) {
            if (resEl) { resEl.className = 'alert-pill is-err'; resEl.textContent = (result.data && result.data.error) || T.folioNotFound; }
            return;
          }
          var info = result.data;
          if (info.status === 'deleted' || !info.active) {
            if (resEl) { resEl.className = 'alert-pill is-info'; resEl.textContent = T.folioDeleted(info.folio, info.status); }
            return;
          }
          var hrsLeft = Math.max(1, Math.ceil((info.expiresAt - Date.now()) / 3600000));
          applyActivatedSession(info);

          if (info.sessionValid) {
            var extra = (info.plan === '15' && info.status === 'paid') ? T.folioEditsExtra(info.editsLeft) : '';
            if (resEl) { resEl.className = 'alert-pill is-ok'; resEl.textContent = T.folioActiveOk(info.folio, info.plan, hrsLeft, extra); }
            if (hintEl && info.plan === '15' && info.status === 'paid') {
              hintEl.textContent = T.folioEditsBadge(info.editsLeft);
              hintEl.style.display = 'block';
            }
            if (actionsEl) actionsEl.style.display = 'flex';
          } else {
            if (resEl) { resEl.className = 'alert-pill is-warn'; resEl.textContent = T.folioNeedEmail(info.folio, info.plan, hrsLeft); }
            if (emailEl) emailEl.focus();
          }
        })
        .catch(function () {
          if (resEl) { resEl.className = 'alert-pill is-err'; resEl.textContent = T.folioErrLookup; }
        });
    });

    on('folioSearchInput', 'keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); var b = $('folioSearchBtn'); if (b) b.click(); }
    });

    /* Firma digital */
    sigCanvas = $('sigCanvas');
    if (sigCanvas && sigCanvas.getContext) {
      sigCtx = sigCanvas.getContext('2d');
      sigCtx.lineWidth = 2.4;
      sigCtx.lineCap = 'round';
      sigCtx.strokeStyle = '#192c27';

      var startDraw = function (e) {
        drawing = true;
        var p = getCanvasPos(e);
        currentStroke = [[p.nx, p.ny]];
        sigCtx.beginPath();
        sigCtx.moveTo(p.x, p.y);
      };
      var moveDraw = function (e) {
        if (!drawing) return;
        e.preventDefault();
        var p = getCanvasPos(e);
        if (currentStroke) currentStroke.push([p.nx, p.ny]);
        sigCtx.lineTo(p.x, p.y);
        sigCtx.stroke();
      };
      var endDraw = function () {
        if (!drawing) return;
        drawing = false;
        if (currentStroke && currentStroke.length >= 2) {
          signatureStrokes.push(currentStroke);
        }
        currentStroke = null;
        var img = $('pvSigImg');
        if (img) { img.src = sigCanvas.toDataURL('image/png'); img.style.display = 'block'; }
      };

      sigCanvas.addEventListener('mousedown', startDraw);
      sigCanvas.addEventListener('mousemove', moveDraw);
      window.addEventListener('mouseup', endDraw);
      sigCanvas.addEventListener('touchstart', startDraw, { passive: false });
      sigCanvas.addEventListener('touchmove', moveDraw, { passive: false });
      sigCanvas.addEventListener('touchend', endDraw);
    }
    on('btnClearSig', 'click', clearSignature);

    /* Cambio de idioma */
    on('langEn', 'click', function () {
      if (currentLang === 'en') return;
      saveDraft();
      location.href = './en/';
    });
    on('langEs', 'click', function () {
      if (currentLang === 'es') return;
      saveDraft();
      location.href = '../';
    });

    /* Eventos de campos */
    on('airportCode', 'input', handleAirportCode);
    fieldIds.forEach(function (id) {
      if (id === 'airportCode') return;
      on(id, 'input', function () {
        if (id === 'airport') { pendingAirportValue = ''; pendingAirportIata = ''; }
        sanitizeField(this);
        updatePreview();
      });
      on(id, 'change', function () {
        if (id === 'airport') { pendingAirportValue = ''; pendingAirportIata = ''; }
        updatePreview();
      });
    });

    on('folioSearchInput', 'input', function () { sanitizeField(this); });

    document.querySelectorAll('.chk-annex').forEach(function (c) {
      c.addEventListener('change', function () { validateAndScore(); saveDraft(); });
    });

    /* Arranque */
    loadDraft();
    applyDynamicPrices();
    applyPlanEntitlements(null);
    updatePreview();
    initConsentBanner();
    restoreSavedSession();
    loadAirportsFromApi();
    loadConfigFromApi();
    checkPaymentReturn(0);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();