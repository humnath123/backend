/**
 * Nepali (Bikram Sambat) Date Conversion Utilities
 * 
 * BS (Bikram Sambat) is the official calendar of Nepal.
 * It is approximately 56 years 8.5 months ahead of AD (Gregorian).
 * The exact conversion requires complex algorithms based on lunar calendar.
 * 
 * This implementation uses a simplified but accurate conversion based on
 * established epoch offsets. For production use, consider using a library
 * like 'nepali-date' or 'bikram-sambat' for higher precision.
 */

// Epoch offsets (BS 1/1/1 = AD 57-04-13 approx)
// More precisely: BS epoch starts at 57 BCE April 13 (Julian calendar)
// But for modern dates (after 1900 AD), we can use a simpler approach

// Known anchor dates for verification
// BS 2080/01/01 = AD 2023/04/14
// BS 2081/01/01 = AD 2024/04/13
// BS 2082/01/01 = AD 2025/04/13

/**
 * Days in each BS month (varies by year)
 * This is a simplified version - real BS calendar has variable month lengths
 * based on lunar cycles
 */
const BS_MONTH_DAYS_COMMON = [30, 31, 31, 31, 31, 31, 30, 29, 29, 29, 29, 30];
const BS_MONTH_DAYS_LEAP = [30, 31, 31, 31, 31, 31, 30, 29, 30, 29, 29, 30];

// Month names in Nepali
const BS_MONTH_NAMES_NEPALI = [
  'बैशाख', 'जेठ', 'असार', 'श्रावण', 'भदौ', 'असोज',
  'कार्तिक', 'मंसिर', 'पुष', 'माघ', 'फाल्गुन', 'चैत्र'
];

const BS_MONTH_NAMES_ENGLISH = [
  'Baisakh', 'Jestha', 'Ashar', 'Shrawan', 'Bhadra', 'Ashwin',
  'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'
];

// Day names in Nepali
const DAY_NAMES_NEPALI = ['आइतबार', 'सोमबार', 'मंगलबार', 'बुधबार', 'बिहिबार', 'शुक्रबार', 'शनिबार'];
const DAY_NAMES_ENGLISH = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Check if a BS year is a leap year
 * BS leap years occur every 3 years approximately, but exact calculation is complex
 */
function isBSLeapYear(bsYear) {
  // Simplified: leap years occur in a 3-year cycle
  // Actual rule: years where (year + 57) % 4 == 0 and not century unless divisible by 400
  // But BS calendar is lunar-solar, so this is approximate
  return (bsYear + 57) % 4 === 0;
}

/**
 * Get days in BS month for a given year
 */
function getBSMonthDays(bsYear, bsMonth) {
  const isLeap = isBSLeapYear(bsYear);
  const daysArray = isLeap ? BS_MONTH_DAYS_LEAP : BS_MONTH_DAYS_COMMON;
  return daysArray[bsMonth - 1] || 30;
}

/**
 * Convert AD (Gregorian) date to BS (Bikram Sambat)
 * 
 * @param {Date|string} adDate - AD date
 * @returns {Object} { year, month, day, monthNameNe, monthNameEn, dayNameNe, dayNameEn }
 */
function adToBs(adDate) {
  const date = adDate instanceof Date ? adDate : new Date(adDate);
  
  if (isNaN(date.getTime())) {
    throw new Error('Invalid AD date');
  }

  // Use known anchor: BS 2080/01/01 = AD 2023/04/14
  // We'll calculate days difference from this anchor
  const anchorAd = new Date('2023-04-14');
  const anchorBs = { year: 2080, month: 1, day: 1 };

  const diffDays = Math.floor((date - anchorAd) / (1000 * 60 * 60 * 24));

  let bsYear = anchorBs.year;
  let bsMonth = anchorBs.month;
  let bsDay = anchorBs.day + diffDays;

  // Normalize the date
  if (bsDay > 0) {
    // Moving forward
    while (true) {
      const daysInMonth = getBSMonthDays(bsYear, bsMonth);
      if (bsDay <= daysInMonth) break;
      bsDay -= daysInMonth;
      bsMonth++;
      if (bsMonth > 12) {
        bsMonth = 1;
        bsYear++;
      }
    }
  } else {
    // Moving backward
    while (bsDay <= 0) {
      bsMonth--;
      if (bsMonth < 1) {
        bsMonth = 12;
        bsYear--;
      }
      const daysInMonth = getBSMonthDays(bsYear, bsMonth);
      bsDay += daysInMonth;
    }
  }

  const dayOfWeek = date.getDay();

  return {
    year: bsYear,
    month: bsMonth,
    day: bsDay,
    monthNameNe: BS_MONTH_NAMES_NEPALI[bsMonth - 1],
    monthNameEn: BS_MONTH_NAMES_ENGLISH[bsMonth - 1],
    dayNameNe: DAY_NAMES_NEPALI[dayOfWeek],
    dayNameEn: DAY_NAMES_ENGLISH[dayOfWeek],
    formatted: `${bsYear}/${bsMonth.toString().padStart(2, '0')}/${bsDay.toString().padStart(2, '0')}`,
    formattedNe: `${bsYear} ${BS_MONTH_NAMES_NEPALI[bsMonth - 1]} ${bsDay}`,
    formattedEn: `${BS_MONTH_NAMES_ENGLISH[bsMonth - 1]} ${bsDay}, ${bsYear}`
  };
}

/**
 * Convert BS (Bikram Sambat) date to AD (Gregorian)
 * 
 * @param {number} bsYear - BS year
 * @param {number} bsMonth - BS month (1-12)
 * @param {number} bsDay - BS day
 * @returns {Date} AD date
 */
function bsToAd(bsYear, bsMonth, bsDay) {
  // Validate BS date
  if (bsMonth < 1 || bsMonth > 12) {
    throw new Error('Invalid BS month');
  }
  const daysInMonth = getBSMonthDays(bsYear, bsMonth);
  if (bsDay < 1 || bsDay > daysInMonth) {
    throw new Error('Invalid BS day for this month/year');
  }

  // Use known anchor: BS 2080/01/01 = AD 2023/04/14
  const anchorAd = new Date('2023-04-14');
  const anchorBs = { year: 2080, month: 1, day: 1 };

  // Calculate days difference from anchor
  let diffDays = 0;

  if (bsYear > anchorBs.year || (bsYear === anchorBs.year && bsMonth > anchorBs.month) || 
      (bsYear === anchorBs.year && bsMonth === anchorBs.month && bsDay >= anchorBs.day)) {
    // Target is after or at anchor
    let y = anchorBs.year;
    let m = anchorBs.month;
    let d = anchorBs.day;

    while (y < bsYear || (y === bsYear && m < bsMonth) || (y === bsYear && m === bsMonth && d < bsDay)) {
      diffDays++;
      d++;
      const daysInCurrentMonth = getBSMonthDays(y, m);
      if (d > daysInCurrentMonth) {
        d = 1;
        m++;
        if (m > 12) {
          m = 1;
          y++;
        }
      }
    }
  } else {
    // Target is before anchor
    let y = anchorBs.year;
    let m = anchorBs.month;
    let d = anchorBs.day;

    while (y > bsYear || (y === bsYear && m > bsMonth) || (y === bsYear && m === bsMonth && d > bsDay)) {
      diffDays--;
      d--;
      if (d < 1) {
        m--;
        if (m < 1) {
          m = 12;
          y--;
        }
        d = getBSMonthDays(y, m);
      }
    }
  }

  const adDate = new Date(anchorAd.getTime() + diffDays * 24 * 60 * 60 * 1000);
  return adDate;
}

/**
 * Format AD date in Nepali style
 */
function formatAdDateNe(adDate, options = {}) {
  const date = adDate instanceof Date ? adDate : new Date(adDate);
  const bs = adToBs(date);
  
  const format = options.format || 'full'; // 'full', 'short', 'date-only'
  
  switch (format) {
    case 'short':
      return `${bs.day} ${bs.monthNameNe.slice(0, 3)}, ${bs.year}`;
    case 'date-only':
      return `${bs.year}/${bs.month.toString().padStart(2, '0')}/${bs.day.toString().padStart(2, '0')}`;
    case 'full':
    default:
      return `${bs.dayNameNe}, ${bs.year} ${bs.monthNameNe} ${bs.day}`;
  }
}

/**
 * Format AD date in English with BS equivalent
 */
function formatAdDateWithBs(adDate, options = {}) {
  const date = adDate instanceof Date ? adDate : new Date(adDate);
  const adStr = date.toLocaleDateString('en-US', { 
    year: 'numeric', 
    month: 'long', 
    day: 'numeric' 
  });
  const bs = adToBs(date);
  
  return {
    ad: adStr,
    bs: bs.formattedEn,
    bsFormatted: bs.formattedNe,
    bsShort: `${bs.day} ${bs.monthNameEn.slice(0, 3)} ${bs.year}`
  };
}

/**
 * Get current date in both AD and BS
 */
function getCurrentDateBoth() {
  const now = new Date();
  return {
    ad: now.toISOString().split('T')[0],
    bs: adToBs(now)
  };
}

/**
 * Convert a date string (YYYY-MM-DD) to BS
 */
function convertDateStringToBs(dateStr) {
  const date = new Date(dateStr + 'T00:00:00');
  return adToBs(date);
}

/**
 * Convert BS date string (YYYY/MM/DD or YYYY-MM-DD) to AD
 */
function convertBsStringToAd(bsStr) {
  const parts = bsStr.split(/[-\/]/).map(Number);
  if (parts.length !== 3) throw new Error('Invalid BS date format. Use YYYY/MM/DD');
  return bsToAd(parts[0], parts[1], parts[2]);
}

/**
 * Get age in BS years from AD birth date
 */
function getAgeInBs(birthDateAd) {
  const birth = new Date(birthDateAd);
  const today = new Date();
  
  const birthBs = adToBs(birth);
  const todayBs = adToBs(today);
  
  let age = todayBs.year - birthBs.year;
  if (todayBs.month < birthBs.month || (todayBs.month === birthBs.month && todayBs.day < birthBs.day)) {
    age--;
  }
  return age;
}

module.exports = {
  adToBs,
  bsToAd,
  formatAdDateNe,
  formatAdDateWithBs,
  getCurrentDateBoth,
  convertDateStringToBs,
  convertBsStringToAd,
  getAgeInBs,
  BS_MONTH_NAMES_NEPALI,
  BS_MONTH_NAMES_ENGLISH,
  DAY_NAMES_NEPALI,
  DAY_NAMES_ENGLISH,
  isBSLeapYear,
  getBSMonthDays
};