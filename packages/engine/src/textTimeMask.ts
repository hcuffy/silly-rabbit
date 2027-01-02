import { TIME_PATTERNS } from "./mask.js";

const MONTHS = [
  "Jan(?:uary?|uar)?",
  "Feb(?:ruary?|ruar)?",
  "Mar(?:ch)?",
  "Mär(?:z)?",
  "Apr(?:il)?",
  "Ma[yi]",
  "June?",
  "Juni",
  "July?",
  "Juli",
  "Aug(?:ust)?",
  "Sep(?:t(?:ember)?)?",
  "O[ck]t(?:ober)?",
  "Nov(?:ember)?",
  "De[cz](?:ember)?",
].join("|");
const MONTH = `(?:${MONTHS})(?![\\p{L}])\\.?`;
const DAY = "(?:3[01]|[12]\\d|0?[1-9])(?!\\d)(?:st|nd|rd|th|\\.)?";
const YEAR = "(?:,?\\s+\\d{4}(?!\\d))?";
const MONTH_FIRST_DATE = new RegExp(`(?<![\\p{L}])${MONTH}\\s+${DAY}${YEAR}`, "gu");
const DAY_FIRST_DATE = new RegExp(`(?<![\\p{L}\\d])${DAY}\\s+${MONTH}${YEAR}`, "gu");

const ENGLISH_UNITS = "(?:second|minute|hour|day|week|month|year)s?";
const GERMAN_UNITS = "(?:Sekunden?|Minuten?|Stunden?|Tage?n?|Wochen?|Monate?n?|Jahre?n?)";
const ENGLISH_ARTICLE = "(?:an?(?:\\s+(?:few|couple\\s+of))?)";
const GERMAN_ARTICLE = "(?:einer|einem|ein\\s+paar|wenigen)";
const WORDED_RELATIVE_TIMES = [
  new RegExp(`\\b${ENGLISH_ARTICLE}\\s+${ENGLISH_UNITS}\\s+ago\\b`, "gi"),
  new RegExp(`\\bin\\s+${ENGLISH_ARTICLE}\\s+${ENGLISH_UNITS}\\b`, "gi"),
  new RegExp(`\\b(?:vor|in)\\s+${GERMAN_ARTICLE}\\s+${GERMAN_UNITS}\\b`, "gi"),
  /\b(?:today|yesterday|heute|gestern)\b/gi,
];

const WEEKDAYS = "(?:(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Satur|Sat|Sun)(?:day)?|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag)";
const CONNECTOR = "[\\s,]*(?:(?:at|um)\\s+)?";
const MERIDIEM_AFTER_TIME = /<TIME>\s*[ap]\.?m(?![a-z])\.?/gi;
const WEEKDAY_BEFORE_TIME = new RegExp(`\\b${WEEKDAYS}\\b\\.?${CONNECTOR}<TIME>`, "g");
const WEEKDAY_AFTER_TIME = new RegExp(`<TIME>${CONNECTOR}\\b${WEEKDAYS}\\b`, "g");

const PATTERNS_BEFORE_MERIDIEM = [MONTH_FIRST_DATE, DAY_FIRST_DATE, ...TIME_PATTERNS, ...WORDED_RELATIVE_TIMES];
const PATTERNS_AROUND_TIME = [MERIDIEM_AFTER_TIME, WEEKDAY_BEFORE_TIME, WEEKDAY_AFTER_TIME];

export function maskVisibleTimes(text: string): string {
  return [...PATTERNS_BEFORE_MERIDIEM, ...PATTERNS_AROUND_TIME].reduce((current, pattern) => current.replace(pattern, "<TIME>"), text);
}
