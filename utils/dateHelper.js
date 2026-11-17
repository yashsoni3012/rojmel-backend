/**
 * Formats a Date object or ISO string to: dd/mm/yyyy hh:mm AM/PM
 * Example: 14/11/2026 05:30 PM
 */
const formatDate = (val) => {
  if (!val) return val;
  const d = val instanceof Date ? val : new Date(val);
  if (isNaN(d.getTime())) return val;

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(d);

  const map = {};
  parts.forEach((p) => {
    map[p.type] = p.value;
  });

  let hour = map.hour || '12';
  if (hour.length === 1) hour = '0' + hour;
  const dayPeriod = (map.dayPeriod || '').toUpperCase();

  return `${map.day}-${map.month}-${map.year} ${hour}:${map.minute} ${dayPeriod}`;
};

/**
 * Recursively formats all date fields in objects and arrays
 */
const formatDatesRecursively = (obj) => {
  if (!obj || typeof obj !== 'object') return obj;

  if (obj instanceof Date) {
    return formatDate(obj);
  }

  // Handle Mongoose documents safely
  if (typeof obj.toJSON === 'function' && !Array.isArray(obj)) {
    obj = obj.toJSON();
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => formatDatesRecursively(item));
  }

  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value instanceof Date) {
      result[key] = formatDate(value);
    } else if (
      typeof value === 'string' &&
      /date|createdat|updatedat|expire/i.test(key)
    ) {
      if (
        /^\d{1,2}-\d{1,2}-\d{4}\s+\d{2}:\d{2}\s+(AM|PM)$/i.test(value) ||
        /^[a-zA-Z]{3},\s+\d{1,2}\s+[a-zA-Z]{3},\s+\d{4}$/i.test(value)
      ) {
        result[key] = value;
      } else if (
        /^\d{4}-\d{2}-\d{2}/.test(value) ||
        /^\d{1,2}[-/]\d{1,2}[-/]\d{4}/.test(value) ||
        !isNaN(Date.parse(value))
      ) {
        result[key] = formatDate(value);
      } else {
        result[key] = value;
      }
    } else if (value && typeof value === 'object') {
      result[key] = formatDatesRecursively(value);
    } else {
      result[key] = value;
    }
  }
  return result;
};

/**
 * Robust date parser supporting DD-MM-YYYY, DD/MM/YYYY, with or without time (hh:mm AM/PM),
 * YYYY-MM-DD, and Date objects
 */
const parseDate = (dateVal) => {
  if (!dateVal) return new Date();
  if (dateVal instanceof Date && !isNaN(dateVal.getTime())) return dateVal;

  const str = String(dateVal).trim();

  // Handle DD/MM/YYYY or DD-MM-YYYY with optional time like "14/11/2026 05:30 PM" or "14-11-2026 10:15 am"
  const dmyTimeMatch = str.match(
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?:\s*([aApP][mM]))?)?$/
  );
  if (dmyTimeMatch) {
    const day = parseInt(dmyTimeMatch[1], 10);
    const month = parseInt(dmyTimeMatch[2], 10) - 1;
    const year = parseInt(dmyTimeMatch[3], 10);
    let hour = dmyTimeMatch[4] ? parseInt(dmyTimeMatch[4], 10) : 0;
    const minute = dmyTimeMatch[5] ? parseInt(dmyTimeMatch[5], 10) : 0;
    const ampm = dmyTimeMatch[6] ? dmyTimeMatch[6].toUpperCase() : null;

    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;

    const parsed = new Date(year, month, day, hour, minute);
    if (!isNaN(parsed.getTime())) return parsed;
  }

  // Handle standard ISO or JS date format
  const standardDate = new Date(str);
  if (!isNaN(standardDate.getTime())) return standardDate;

  return new Date();
};

module.exports = {
  formatDate,
  formatDatesRecursively,
  parseDate,
};

