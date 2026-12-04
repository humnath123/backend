/**
 * Localization utilities for Nepali language support
 */

// Common UI strings in English and Nepali
const TRANSLATIONS = {
  en: {
    // General
    'app.name': 'eBlood',
    'app.tagline': 'Connecting donors, saving lives',
    'loading': 'Loading...',
    'error': 'Error',
    'success': 'Success',
    'retry': 'Retry',
    'cancel': 'Cancel',
    'confirm': 'Confirm',
    'save': 'Save',
    'delete': 'Delete',
    'edit': 'Edit',
    'view': 'View',
    'search': 'Search',
    'filter': 'Filter',
    'sort': 'Sort',
    'refresh': 'Refresh',
    'close': 'Close',
    'back': 'Back',
    'next': 'Next',
    'previous': 'Previous',
    'submit': 'Submit',
    'yes': 'Yes',
    'no': 'No',
    'ok': 'OK',
    
    // Auth
    'auth.login': 'Login',
    'auth.register': 'Register',
    'auth.logout': 'Logout',
    'auth.email': 'Email',
    'auth.password': 'Password',
    'auth.forgotPassword': 'Forgot Password?',
    'auth.resetPassword': 'Reset Password',
    'auth.rememberMe': 'Remember me',
    'auth.dontHaveAccount': "Don't have an account?",
    'auth.alreadyHaveAccount': 'Already have an account?',
    'auth.signUp': 'Sign Up',
    'auth.signIn': 'Sign In',
    'auth.googleSignIn': 'Continue with Google',
    'auth.otpSent': 'OTP sent to your email',
    'auth.verifyOtp': 'Verify OTP',
    'auth.resendOtp': 'Resend OTP',
    
    // User roles
    'role.customer': 'Donor',
    'role.hospital': 'Hospital',
    'role.ngo': 'NGO',
    'role.bloodBank': 'Blood Bank',
    'role.admin': 'Admin',
    'role.organization': 'Organization',
    
    // Blood
    'blood.donate': 'Donate Blood',
    'blood.request': 'Request Blood',
    'blood.group': 'Blood Group',
    'blood.component': 'Component',
    'blood.units': 'Units',
    'blood.urgency': 'Urgency',
    'blood.status.pending': 'Pending',
    'blood.status.fulfilled': 'Fulfilled',
    'blood.status.partial': 'Partial',
    'blood.status.expired': 'Expired',
    'blood.status.cancelled': 'Cancelled',
    'blood.emergency': 'Emergency',
    'blood.urgent': 'Urgent',
    'blood.routine': 'Routine',
    'blood.wholeBlood': 'Whole Blood',
    'blood.redCells': 'Red Cells',
    'blood.plasma': 'Plasma',
    'blood.platelets': 'Platelets',
    
    // Donation
    'donation.history': 'Donation History',
    'donation.certificate': 'Certificate',
    'donation.eligible': 'Eligible to Donate',
    'donation.notEligible': 'Not Eligible',
    'donation.nextEligible': 'Next Eligible Date',
    'donation.countdown': 'Days until eligible',
    'donation.lastDonation': 'Last Donation',
    'donation.totalDonations': 'Total Donations',
    'donation.digitalId': 'Digital Donor ID',
    'donation.qrCode': 'QR Code',
    'donation.verify': 'Verify Certificate',
    
    // Camps/Events
    'camp.title': 'Donation Camps',
    'camp.upcoming': 'Upcoming Camps',
    'camp.past': 'Past Camps',
    'camp.register': 'Register',
    'camp.registered': 'Registered',
    'camp.cancel': 'Cancel Registration',
    'camp.venue': 'Venue',
    'camp.date': 'Date',
    'camp.time': 'Time',
    'camp.capacity': 'Capacity',
    'camp.registeredCount': 'Registered',
    'camp.availableSpots': 'Available Spots',
    'camp.report': 'Camp Report',
    'camp.downloadReport': 'Download Report',
    
    // Notifications
    'notification.title': 'Notifications',
    'notification.markRead': 'Mark as Read',
    'notification.markAllRead': 'Mark All as Read',
    'notification.delete': 'Delete',
    'notification.noNotifications': 'No notifications',
    'notification.preferences': 'Preferences',
    'notification.email': 'Email',
    'notification.push': 'Push Notification',
    'notification.sms': 'SMS',
    
    // Profile
    'profile.title': 'Profile',
    'profile.edit': 'Edit Profile',
    'profile.name': 'Full Name',
    'profile.email': 'Email',
    'profile.phone': 'Phone',
    'profile.bloodGroup': 'Blood Group',
    'profile.district': 'District',
    'profile.address': 'Address',
    'profile.availableToDonate': 'Available to Donate',
    'profile.emergencyContact': 'Emergency Contact',
    
    // Gamification
    'gamification.badges': 'Badges',
    'gamification.achievements': 'Achievements',
    'gamification.leaderboard': 'Leaderboard',
    'gamification.monthly': 'Monthly',
    'gamification.allTime': 'All Time',
    'gamification.rank': 'Rank',
    'gamification.points': 'Points',
    'gamification.level': 'Level',
    'gamification.earned': 'Earned',
    'gamification.progress': 'Progress',
    
    // Admin
    'admin.dashboard': 'Dashboard',
    'admin.analytics': 'Analytics',
    'admin.users': 'Users',
    'admin.organizations': 'Organizations',
    'admin.camps': 'Camps',
    'admin.requests': 'Requests',
    'admin.donations': 'Donations',
    'admin.inventory': 'Inventory',
    'admin.export': 'Export',
    'admin.exportCsv': 'Export CSV',
    'admin.exportPdf': 'Export PDF',
    
    // Errors
    'error.unauthorized': 'Unauthorized',
    'error.forbidden': 'Access denied',
    'error.notFound': 'Not found',
    'error.serverError': 'Server error',
    'error.validationError': 'Validation error',
    'error.networkError': 'Network error',
    'error.tryAgain': 'Please try again',
    
    // Success
    'success.registered': 'Successfully registered',
    'success.updated': 'Successfully updated',
    'success.deleted': 'Successfully deleted',
    'success.sent': 'Successfully sent',
    'success.verified': 'Successfully verified',
    
    // Time
    'time.justNow': 'Just now',
    'time.minutesAgo': '{{count}} minutes ago',
    'time.hoursAgo': '{{count}} hours ago',
    'time.daysAgo': '{{count}} days ago',
    'time.weeksAgo': '{{count}} weeks ago',
    'time.monthsAgo': '{{count}} months ago',
    
    // AI
    'ai.suggestedQuestions': 'Suggested Questions',
    'ai.askQuestion': 'Ask a question...',
    'ai.typing': 'AI is typing...',
    'ai.disclaimer': 'General advice only. Please consult a doctor.',
    'ai.knowledgeBase': 'Knowledge Base',
    'ai.categories': 'Categories',
    'ai.search': 'Search articles...',
    'ai.helpful': 'Helpful',
    'ai.notHelpful': 'Not Helpful',
    'ai.feedback': 'Was this helpful?',
    
    // Date
    'date.today': 'Today',
    'date.tomorrow': 'Tomorrow',
    'date.yesterday': 'Yesterday',
    'date.thisWeek': 'This week',
    'date.lastWeek': 'Last week',
    'date.thisMonth': 'This month',
    'date.lastMonth': 'Last month'
  },
  
  ne: {
    // General
    'app.name': 'ई-ब्लड',
    'app.tagline': 'दाताहरूलाई जोड्दै, जीवन बचाउँदै',
    'loading': 'लोड हुँदै...',
    'error': 'त्रुटि',
    'success': 'सफल',
    'retry': 'फेरि प्रयास गर्नुहोस्',
    'cancel': 'रद्द गर्नुहोस्',
    'confirm': 'पुष्टि गर्नुहोस्',
    'save': 'सेभ गर्नुहोस्',
    'delete': 'मेटाउनुहोस्',
    'edit': 'सम्पादन गर्नुहोस्',
    'view': 'हेर्नुहोस्',
    'search': 'खोज्नुहोस्',
    'filter': 'फिल्टर',
    'sort': 'क्रमबद्ध गर्नुहोस्',
    'refresh': 'ताजा गर्नुहोस्',
    'close': 'बन्द गर्नुहोस्',
    'back': 'फर्कनुहोस्',
    'next': 'अगाडि',
    'previous': 'पछाडि',
    'submit': 'पेश गर्नुहोस्',
    'yes': 'हो',
    'no': 'होइन',
    'ok': 'ठिक छ',
    
    // Auth
    'auth.login': 'लगइन',
    'auth.register': 'दर्ता',
    'auth.logout': 'लगआउट',
    'auth.email': 'इमेल',
    'auth.password': 'पासवर्ड',
    'auth.forgotPassword': 'पासवर्ड बिर्सनुभयो?',
    'auth.resetPassword': 'पासवर्ड रिसेट गर्नुहोस्',
    'auth.rememberMe': 'मलाई सम्झनुहोस्',
    'auth.dontHaveAccount': 'खाता छैन?',
    'auth.alreadyHaveAccount': 'पहिले नै खाता छ?',
    'auth.signUp': 'साइन अप',
    'auth.signIn': 'साइन इन',
    'auth.googleSignIn': 'गूगलसँग जारी राख्नुहोस्',
    'auth.otpSent': 'तपाईंको इमेलमा OTC पठाइएको छ',
    'auth.verifyOtp': 'OTP प्रमाणित गर्नुहोस्',
    'auth.resendOtp': 'OTP फेरि पठाउनुहोस्',
    
    // User roles
    'role.customer': 'दाता',
    'role.hospital': 'अस्पताल',
    'role.ngo': 'एनजिओ',
    'role.bloodBank': 'रक्त बैंक',
    'role.admin': 'एडमिन',
    'role.organization': 'संगठन',
    
    // Blood
    'blood.donate': 'रक्तदान गर्नुहोस्',
    'blood.request': 'रक्त माग्नुहोस्',
    'blood.group': 'रक्त समूह',
    'blood.component': 'अवयव',
    'blood.units': 'युनिट',
    'blood.urgency': 'तात्कालिकता',
    'blood.status.pending': 'प्रतीक्षारत',
    'blood.status.fulfilled': 'पूरा भयो',
    'blood.status.partial': 'आंशिक',
    'blood.status.expired': 'समाप्त',
    'blood.status.cancelled': 'रद्द',
    'blood.emergency': 'आपतकालीन',
    'blood.urgent': 'अत्यावश्यक',
    'blood.routine': 'नियमित',
    'blood.wholeBlood': 'सम्पूर्ण रक्त',
    'blood.redCells': 'रेड सेल्स',
    'blood.plasma': 'प्लाज्मा',
    'blood.platelets': 'प्लेटलेट्स',
    
    // Donation
    'donation.history': 'दान इतिहास',
    'donation.certificate': 'प्रमाणपत्र',
    'donation.eligible': 'दान गर्न योग्य',
    'donation.notEligible': 'दान गर्न अयोग्य',
    'donation.nextEligible': 'अर्को योग्य मिति',
    'donation.countdown': 'योग्य हुन बाँकी दिन',
    'donation.lastDonation': 'अन्तिम दान',
    'donation.totalDonations': 'कुल दान',
    'donation.digitalId': 'डिजिटल दाता ID',
    'donation.qrCode': 'QR कोड',
    'donation.verify': 'प्रमाणपत्र प्रमाणित गर्नुहोस्',
    
    // Camps/Events
    'camp.title': 'रक्तदान शिविरहरू',
    'camp.upcoming': 'आउने शिविरहरू',
    'camp.past': 'गएको शिविरहरू',
    'camp.register': 'दर्ता गर्नुहोस्',
    'camp.registered': 'दर्ता भएको',
    'camp.cancel': 'दर्ता रद्द गर्नुहोस्',
    'camp.venue': 'स्थान',
    'camp.date': 'मिति',
    'camp.time': 'समय',
    'camp.capacity': 'क्षमता',
    'camp.registeredCount': 'दर्ता भएका',
    'camp.availableSpots': 'खाली ठाउँ',
    'camp.report': 'शिविर प्रतिवेदन',
    'camp.downloadReport': 'प्रतिवेदन डाउनलोड गर्नुहोस्',
    
    // Notifications
    'notification.title': 'सूचनाहरू',
    'notification.markRead': 'पढिएको चिन्ह लगाउनुहोस्',
    'notification.markAllRead': 'सबै पढिएको चिन्ह लगाउनुहोस्',
    'notification.delete': 'मेटाउनुहोस्',
    'notification.noNotifications': 'कुनै सूचना छैन',
    'notification.preferences': 'प्राथमिकताहरू',
    'notification.email': 'इमेल',
    'notification.push': 'पुश सूचना',
    'notification.sms': 'SMS',
    
    // Profile
    'profile.title': 'प्रोफाइल',
    'profile.edit': 'प्रोफाइल सम्पादन गर्नुहोस्',
    'profile.name': 'पूरा नाम',
    'profile.email': 'इमेल',
    'profile.phone': 'फोन',
    'profile.bloodGroup': 'रक्त समूह',
    'profile.district': 'जिल्ला',
    'profile.address': 'ठेगाना',
    'profile.availableToDonate': 'दान गर्न उपलब्ध',
    'profile.emergencyContact': 'आपतकालीन सम्पर्क',
    
    // Gamification
    'gamification.badges': 'ब्याज',
    'gamification.achievements': 'उपलब्धिहरू',
    'gamification.leaderboard': 'लीडरबोर्ड',
    'gamification.monthly': 'मासिक',
    'gamification.allTime': 'सबै समय',
    'gamification.rank': 'र्याङ्क',
    'gamification.points': 'पोइन्ट',
    'gamification.level': 'स्तर',
    'gamification.earned': 'प्राप्त',
    'gamification.progress': 'प्रगति',
    
    // Admin
    'admin.dashboard': 'ड्यास्बोर्ड',
    'admin.analytics': 'विश्लेषण',
    'admin.users': 'प्रयोगकर्ताहरू',
    'admin.organizations': 'संगठनहरू',
    'admin.camps': 'शिविरहरू',
    'admin.requests': 'अनुरोधहरू',
    'admin.donations': 'दानहरू',
    'admin.inventory': 'इनभेन्टरी',
    'admin.export': 'निर्यात गर्नुहोस्',
    'admin.exportCsv': 'CSV निर्यात',
    'admin.exportPdf': 'PDF निर्यात',
    
    // Errors
    'error.unauthorized': 'अधिकार रहित',
    'error.forbidden': 'पहुँच अस्वीकृत',
    'error.notFound': 'फेला परेन',
    'error.serverError': 'सेवक त्रुटि',
    'error.validationError': 'मान्यता त्रुटि',
    'error.networkError': 'नेटवर्क त्रुटि',
    'error.tryAgain': 'कृपया फेरि प्रयास गर्नुहोस्',
    
    // Success
    'success.registered': 'सफलतापूर्वक दर्ता भयो',
    'success.updated': 'सफलतापूर्वक अद्यावधिक भयो',
    'success.deleted': 'सफलतापूर्वक मेटाइयो',
    'success.sent': 'सफलतापूर्वक पठाइयो',
    'success.verified': 'सफलतापूर्वक प्रमाणित भयो',
    
    // Time
    'time.justNow': 'अहिले नै',
    'time.minutesAgo': '{{count}} मिनेट अगाडि',
    'time.hoursAgo': '{{count}} घण्टा अगाडि',
    'time.daysAgo': '{{count}} दिन अगाडि',
    'time.weeksAgo': '{{count}} हप्ता अगाडि',
    'time.monthsAgo': '{{count}} महिना अगाडि',
    
    // AI
    'ai.suggestedQuestions': 'सुझाव प्रश्नहरू',
    'ai.askQuestion': 'प्रश्न सोध्नुहोस्...',
    'ai.typing': 'AI लेख्दै...',
    'ai.disclaimer': 'सामान्य सल्लाह मात्र। कृपया डाक्टरसँग सल्लाह गर्नुहोस्।',
    'ai.knowledgeBase': 'ज्ञानको आधार',
    'ai.categories': 'श्रेणीहरू',
    'ai.search': 'लेखहरू खोज्नुहोस्...',
    'ai.helpful': 'उपयोगी',
    'ai.notHelpful': 'उपयोगी छैन',
    'ai.feedback': 'के यो उपयोगी थियो?',
    
    // Date
    'date.today': 'आज',
    'date.tomorrow': 'भोली',
    'date.yesterday': 'हिजो',
    'date.thisWeek': 'यो हप्ता',
    'date.lastWeek': 'गएको हप्ता',
    'date.thisMonth': 'यो महिना',
    'date.lastMonth': 'गएको महिना'
  }
};

/**
 * Get translation for a key in specified language
 */
function t(key, language = 'en', params = {}) {
  const lang = TRANSLATIONS[language] ? language : 'en';
  let translation = TRANSLATIONS[lang][key] || TRANSLATIONS.en[key] || key;
  
  // Replace parameters
  for (const [param, value] of Object.entries(params)) {
    translation = translation.replace(new RegExp(`\\{\\{${param}\\}\\}`, 'g'), value);
  }
  
  return translation;
}

/**
 * Get all translations for a language (for frontend bundle)
 */
function getAllTranslations(language = 'en') {
  return TRANSLATIONS[language] || TRANSLATIONS.en;
}

/**
 * Middleware to detect language from request
 * Supports: Accept-Language header, ?lang= query param, user preference
 */
function localeMiddleware(req, res, next) {
  // Priority: query param > header > user preference > default
  let language = req.query.lang;
  
  if (!language) {
    const acceptLang = req.headers['accept-language'];
    if (acceptLang) {
      // Parse Accept-Language header (e.g., "ne-NP,ne;q=0.9,en-US;q=0.8,en;q=0.7")
      const langs = acceptLang.split(',').map(l => l.split(';')[0].trim().toLowerCase());
      for (const l of langs) {
        if (l.startsWith('ne')) { language = 'ne'; break; }
        if (l.startsWith('en')) { language = 'en'; break; }
      }
    }
  }
  
  if (!language && req.user && req.user.preferred_language) {
    language = req.user.preferred_language;
  }
  
  req.language = language || 'en';
  req.t = (key, params) => t(key, req.language, params);
  
  // Add to response locals for templates
  res.locals.language = req.language;
  res.locals.t = req.t;
  
  next();
}

/**
 * Format response with localized messages
 */
function localizeResponse(data, language = 'en') {
  if (!data || typeof data !== 'object') return data;
  
  // If response has message field, translate it
  if (data.message && typeof data.message === 'string') {
    // Check if message is a translation key
    if (TRANSLATIONS[language]?.[data.message] || TRANSLATIONS.en[data.message]) {
      data.message = t(data.message, language);
      data.messageKey = data.message; // Keep original key for reference
    }
  }
  
  // Recursively localize nested objects
  for (const key of Object.keys(data)) {
    if (data[key] && typeof data[key] === 'object') {
      data[key] = localizeResponse(data[key], language);
    }
  }
  
  return data;
}

/**
 * Get date formatting function for language
 */
function getDateFormatter(language = 'en') {
  const nepaliDate = require('./nepaliDate');
  
  return {
    formatAd: (date, options = {}) => {
      if (language === 'ne') {
        return nepaliDate.formatAdDateNe(date, options);
      }
      return new Date(date).toLocaleDateString('en-US', { 
        year: 'numeric', 
        month: 'long', 
        day: 'numeric' 
      });
    },
    formatAdWithBs: (date) => {
      return nepaliDate.formatAdDateWithBs(date);
    },
    getCurrentBoth: () => nepaliDate.getCurrentDateBoth(),
    convertToBs: (dateStr) => nepaliDate.convertDateStringToBs(dateStr),
    convertBsToAd: (bsStr) => nepaliDate.convertBsStringToAd(bsStr)
  };
}

module.exports = {
  t,
  getAllTranslations,
  localeMiddleware,
  localizeResponse,
  getDateFormatter,
  TRANSLATIONS
};