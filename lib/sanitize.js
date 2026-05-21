// lib/sanitize.js
// Server-side sanitisation of the student "About me" field.
//
// The bio is authored in a rich-text editor and stored as HTML, then rendered
// on other people's screens (the admin panel, and later the reader page). That
// makes it a stored-XSS vector: it MUST be sanitised before it is stored, and
// the stored value should already be safe to render as-is.
const sanitizeHtml = require('sanitize-html');

// A deliberately small allowlist. These are the only tags the student editor
// can produce (bold, italic, underline, strikethrough, lists, blockquote,
// links, paragraphs). Anything else — scripts, images, iframes, event
// handlers, style — is dropped.
const BIO_OPTIONS = {
  allowedTags: ['p', 'br', 'strong', 'em', 'u', 's', 'ol', 'ul', 'li',
                'blockquote', 'a'],
  // `rel` and `target` are listed because the transform below adds them; the
  // allowlist filter runs after transformTags, so anything the transform sets
  // must also appear here or it would be stripped straight back out.
  allowedAttributes: {
    a: ['href', 'title', 'rel', 'target']
  },
  // Only safe link schemes. In particular this rejects `javascript:` URLs.
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesAppliedToAttributes: ['href'],
  // Force every surviving link to open safely and not leak the referrer or
  // hand the opener window to the linked page.
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', {
      rel: 'noopener noreferrer nofollow',
      target: '_blank'
    })
  }
};

/**
 * Sanitise a student bio. Returns HTML that is safe to store and to render
 * verbatim. Non-string input (or none) yields an empty string.
 *
 * @param {*} html the untrusted HTML from the editor.
 * @returns {string} sanitised HTML, trimmed.
 */
function sanitizeBio(html) {
  if (typeof html !== 'string') return '';
  return sanitizeHtml(html, BIO_OPTIONS).trim();
}

module.exports = { sanitizeBio, BIO_OPTIONS };
