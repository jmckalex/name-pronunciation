// lib/og.js
// Builds the Open Graph / Twitter Card <meta> tags for a student's shared card
// page (/p/<share_token>). When that link is posted somewhere that reads these
// tags — a chat app, a social network, a mail client — it unfurls into a tidy
// preview instead of a bare URL.
//
// These tags must be present in the HTML the server sends, because link-preview
// crawlers do not run JavaScript: the /p/ route injects this block server-side.
// Pure and unit tested.
const { escapeHtml } = require('./embed');

/** One <meta> tag. `name` is a literal (og:title etc.); `content` is escaped. */
function tag(attr, name, content) {
  return `<meta ${attr}="${name}" content="${escapeHtml(content)}">`;
}

/**
 * Build the Open Graph / Twitter Card meta tags for a shared student card.
 *
 * @param {object|null} student the student, or null for an unrecognised link.
 *   When given: {given_name, surname, phonetic, photo}.
 * @param {string} pageUrl the absolute URL of the card page itself.
 * @param {string} baseUrl this server's base URL — used to build the photo URL.
 * @returns {string} a block of <meta> tags, newline-separated.
 */
function studentCardMeta(student, pageUrl, baseUrl) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  // A branded 1200x630 image (public/og-card.png) used whenever there is no
  // student photo, so every shared link still unfurls with an image rather
  // than collapsing to a bare title-and-domain strip.
  const fallbackImage = `${base}/og-card.png`;

  if (!student) {
    return [
      tag('property', 'og:title', 'Name Pronunciation'),
      tag('property', 'og:description', "A page for hearing how a student's name is said."),
      tag('property', 'og:image', fallbackImage),
      tag('name', 'twitter:card', 'summary_large_image')
    ].join('\n  ');
  }

  const fullName = `${student.given_name || ''} ${student.surname || ''}`.trim();
  const title = `How to pronounce ${fullName}`;
  const description = student.phonetic
    ? `Phonetic: / ${student.phonetic} /. Hear ${student.given_name} say their name aloud.`
    : `Hear how ${fullName} says their name aloud.`;

  // The student's own photo when they have one; otherwise the branded card.
  const usingPhoto = Boolean(student.photo);
  const imageUrl = usingPhoto
    ? `${base}/photos/${encodeURIComponent(student.photo)}`
    : fallbackImage;

  const meta = [
    tag('property', 'og:type', 'profile'),
    tag('property', 'og:site_name', 'Name Pronunciation'),
    tag('property', 'og:title', title),
    tag('property', 'og:description', description),
    tag('property', 'og:url', pageUrl),
    tag('property', 'og:image', imageUrl),
    tag('property', 'og:image:alt',
        usingPhoto ? `Photograph of ${fullName}` : 'Name Pronunciation'),
    tag('name', 'description', description),
    tag('name', 'twitter:card', 'summary_large_image'),
    tag('name', 'twitter:title', title),
    tag('name', 'twitter:description', description),
    tag('name', 'twitter:image', imageUrl)
  ];
  if (!usingPhoto) {
    // The fallback image's dimensions are known and fixed.
    meta.push(tag('property', 'og:image:width', '1200'));
    meta.push(tag('property', 'og:image:height', '630'));
  }
  return meta.join('\n  ');
}

module.exports = { studentCardMeta };
