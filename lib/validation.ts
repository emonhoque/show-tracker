// Input validation and sanitization utilities
import { isDemoArtworkPath } from '@/lib/demo/presentation'

export interface ValidationResult {
  isValid: boolean
  error?: string
  sanitizedValue?: string
}

// Sanitize text input (remove dangerous characters). A value that is not text (a number or a list in a request) reads as empty.
export function sanitizeText(input: string): string {
  if (typeof input !== 'string') return ''
  return input
    .trim()
    .replace(/[<>]/g, '') // Remove angle brackets
    .replace(/javascript:/gi, '') // Remove javascript: protocol
    .replace(/on\w+=/gi, '') // Remove event handlers
}

// Validate and sanitize show title
export function validateTitle(title: string): ValidationResult {
  const sanitized = sanitizeText(title)
  
  if (!sanitized) {
    return { isValid: false, error: 'Title is required' }
  }
  
  if (sanitized.length > 100) {
    return { isValid: false, error: 'Title must be 100 characters or fewer' }
  }
  
  if (sanitized.length < 2) {
    return { isValid: false, error: 'Title must be at least 2 characters' }
  }
  
  return { isValid: true, sanitizedValue: sanitized }
}

// Validate and sanitize venue name
export function validateVenue(venue: string): ValidationResult {
  const sanitized = sanitizeText(venue)
  
  if (!sanitized) {
    return { isValid: false, error: 'Venue is required' }
  }
  
  if (sanitized.length > 100) {
    return { isValid: false, error: 'Venue must be 100 characters or fewer' }
  }
  
  if (sanitized.length < 2) {
    return { isValid: false, error: 'Venue must be at least 2 characters' }
  }
  
  return { isValid: true, sanitizedValue: sanitized }
}

// Validate and sanitize city name
export function validateCity(city: string): ValidationResult {
  // Composed form, so an accented letter counts as one character however it was typed (DR-233).
  const sanitized = sanitizeText(city).normalize('NFC')
  
  if (!sanitized) {
    return { isValid: false, error: 'City is required' }
  }
  
  if (sanitized.length > 50) {
    return { isValid: false, error: 'City must be 50 characters or fewer' }
  }
  
  if (sanitized.length < 2) {
    return { isValid: false, error: 'City must be at least 2 characters' }
  }
  
  // Only allow Latin letters (accented ones included), spaces, hyphens, apostrophes, commas, and periods
  if (!/^[\p{Script=Latin}\p{Mn}\s\-',.]+$/u.test(sanitized)) {
    return { isValid: false, error: 'City can only contain letters, spaces, hyphens, apostrophes, commas, and periods' }
  }
  
  return { isValid: true, sanitizedValue: sanitized }
}

// Validate and sanitize URL
export function validateUrl(url: string): ValidationResult {
  if (!url) {
    return { isValid: true, sanitizedValue: '' } // URL is optional
  }
  
  const sanitized = sanitizeText(url)
  
  if (sanitized.length > 500) {
    return { isValid: false, error: 'URL must be 500 characters or fewer' }
  }
  
  // The URL parser would skip a line break or a tab inside the address, but the address is stored and shown as it was sent.
  if (/\p{Cc}/u.test(sanitized)) {
    return { isValid: false, error: 'Enter a valid URL' }
  }
  
  // Basic URL validation
  try {
    const urlObj = new URL(sanitized)
    // Only allow http and https protocols
    if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
      return { isValid: false, error: 'URL must use http or https protocol' }
    }
    return { isValid: true, sanitizedValue: sanitized }
  } catch {
    return { isValid: false, error: 'Enter a valid URL' }
  }
}

/** A show's poster: a link, or in demo builds one of the demo's own pictures (`isDemoArtworkPath`, which is always false elsewhere). */
export function validatePosterUrl(url: string): ValidationResult {
  return isDemoArtworkPath(url) ? { isValid: true, sanitizedValue: url } : validateUrl(url)
}

// Validate and sanitize notes
export function validateNotes(notes: string): ValidationResult {
  if (!notes) {
    return { isValid: true, sanitizedValue: '' } // Notes are optional
  }
  
  const sanitized = sanitizeText(notes)
  
  if (sanitized.length > 500) {
    return { isValid: false, error: 'Notes must be 500 characters or fewer' }
  }
  
  return { isValid: true, sanitizedValue: sanitized }
}

/** The earliest year a show may be dated, so that a mistyped year cannot stretch the Recap's history (MAINT-14). */
export const FIRST_SHOW_YEAR = 2000

// Validate date format
export function validateDate(date: string): ValidationResult {
  if (!date) {
    return { isValid: false, error: 'Date is required' }
  }
  if (typeof date !== 'string') {
    return { isValid: false, error: 'Enter a valid date' }
  }
  
  const dateObj = new Date(date)
  if (isNaN(dateObj.getTime())) {
    return { isValid: false, error: 'Enter a valid date' }
  }
  
  if (dateObj.getUTCFullYear() < FIRST_SHOW_YEAR) {
    return { isValid: false, error: `Date cannot be before ${FIRST_SHOW_YEAR}` }
  }
  
  // Check if date is not too far in the future (more than 2 years)
  const twoYearsFromNow = new Date()
  twoYearsFromNow.setFullYear(twoYearsFromNow.getFullYear() + 2)
  
  if (dateObj > twoYearsFromNow) {
    return { isValid: false, error: 'Date cannot be more than 2 years in the future' }
  }
  
  return { isValid: true, sanitizedValue: date }
}

// Validate time format
export function validateTime(time: string): ValidationResult {
  if (!time) {
    return { isValid: false, error: 'Time is required' }
  }
  
  // Validate HH:MM format
  if (!/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(time)) {
    return { isValid: false, error: 'Enter a valid time (HH:MM)' }
  }
  
  return { isValid: true, sanitizedValue: time }
}

// Validate RSVP status
export function validateRsvpStatus(status: string): ValidationResult {
  const validStatuses = ['going', 'maybe', 'not_going']
  
  if (!validStatuses.includes(status)) {
    return { isValid: false, error: 'Invalid RSVP status' }
  }
  
  return { isValid: true, sanitizedValue: status }
}

// ── Merch validation ────────────────────────────────────

const VALID_MERCH_CATEGORIES = [
  'shirt', 'hoodie', 'vinyl', 'poster', 'hat', 'pin',
  'sticker', 'flag', 'jersey', 'jacket', 'accessory', 'other'
]

const VALID_MERCH_CONDITIONS = ['new', 'good', 'worn', 'sealed']

const VALID_PURCHASE_SOURCES = ['concert', 'online', 'resale', 'gift', 'other']

export function validateMerchName(name: string): ValidationResult {
  const sanitized = sanitizeText(name)
  if (!sanitized) {
    return { isValid: false, error: 'Item name is required' }
  }
  if (sanitized.length > 150) {
    return { isValid: false, error: 'Item name must be 150 characters or fewer' }
  }
  if (sanitized.length < 2) {
    return { isValid: false, error: 'Item name must be at least 2 characters' }
  }
  return { isValid: true, sanitizedValue: sanitized }
}

export function validateArtistName(name: string): ValidationResult {
  const sanitized = sanitizeText(name)
  if (!sanitized) {
    return { isValid: false, error: 'Artist name is required' }
  }
  if (sanitized.length > 100) {
    return { isValid: false, error: 'Artist name must be 100 characters or fewer' }
  }
  if (sanitized.length < 1) {
    return { isValid: false, error: 'Artist name must be at least 1 character' }
  }
  return { isValid: true, sanitizedValue: sanitized }
}

export function validateMerchCategory(category: string): ValidationResult {
  if (!VALID_MERCH_CATEGORIES.includes(category)) {
    return { isValid: false, error: 'Invalid category' }
  }
  return { isValid: true, sanitizedValue: category }
}

export function validateMerchCondition(condition: string): ValidationResult {
  if (!condition) {
    return { isValid: true, sanitizedValue: 'new' }
  }
  if (!VALID_MERCH_CONDITIONS.includes(condition)) {
    return { isValid: false, error: 'Invalid condition' }
  }
  return { isValid: true, sanitizedValue: condition }
}

export function validatePurchaseSource(source: string): ValidationResult {
  if (!source) {
    return { isValid: true, sanitizedValue: '' }
  }
  if (!VALID_PURCHASE_SOURCES.includes(source)) {
    return { isValid: false, error: 'Invalid purchase source' }
  }
  return { isValid: true, sanitizedValue: source }
}

export function validateMerchVariant(variant: string): ValidationResult {
  if (!variant) {
    return { isValid: true, sanitizedValue: '' }
  }
  const sanitized = sanitizeText(variant)
  if (sanitized.length > 100) {
    return { isValid: false, error: 'Variant must be 100 characters or fewer' }
  }
  return { isValid: true, sanitizedValue: sanitized }
}

export function validateMerchNotes(notes: string): ValidationResult {
  if (!notes) {
    return { isValid: true, sanitizedValue: '' }
  }
  const sanitized = sanitizeText(notes)
  if (sanitized.length > 500) {
    return { isValid: false, error: 'Notes must be 500 characters or fewer' }
  }
  return { isValid: true, sanitizedValue: sanitized }
}

export function validateQuantity(quantity: number): ValidationResult {
  if (!Number.isInteger(quantity) || quantity < 1) {
    return { isValid: false, error: 'Quantity must be at least 1' }
  }
  if (quantity > 999) {
    return { isValid: false, error: 'Quantity must be 999 or fewer' }
  }
  return { isValid: true, sanitizedValue: String(quantity) }
}

// Format name for display (title case with special handling for prefixes)
export function formatNameForDisplay(normalizedName: string): string {
  if (!normalizedName || typeof normalizedName !== 'string') {
    return ''
  }
  
  return normalizedName
    .split(' ')
    .map(word => {
      if (!word) return word
      
      // Handle common prefixes that should keep the next letter capitalized
      // Only match if the prefix is followed by another character (not just the prefix alone)
      const prefixes = ['mc']
      
      const lowerWord = word.toLowerCase()
      for (const prefix of prefixes) {
        // Only match if the word starts with the prefix AND has more characters after it
        if (lowerWord.startsWith(prefix) && word.length > prefix.length) {
          return prefix.charAt(0).toUpperCase() + prefix.slice(1) + 
                 word.charAt(prefix.length).toUpperCase() + word.slice(prefix.length + 1)
        }
      }
      
      // Default title case for other words
      return word.charAt(0).toUpperCase() + word.slice(1)
    })
    .join(' ')
}
