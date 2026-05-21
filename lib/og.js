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
  if (!student) {
    return [
      tag('property', 'og:title', 'Name Pronunciation'),
      tag('property', 'og:description', "A page for hearing how a student's name is said.")
    ].join('\n  ');
  }

  const fullName = `${student.given_name || ''} ${student.surname || ''}`.trim();
  const title = `How to pronounce ${fullName}`;
  const description = student.phonetic
    ? `Phonetic: / ${student.phonetic} /. Hear ${student.given_name} say their name aloud.`
    : `Hear how ${fullName} says their name aloud.`;
  const base = String(baseUrl || '').replace(/\/+$/, '');
  const imageUrl = student.photo
    ? `${base}/photos/${encodeURIComponent(student.photo)}`
    : '';

  const meta = [
    tag('property', 'og:type', 'profile'),
    tag('property', 'og:site_name', 'Name Pronunciation'),
    tag('property', 'og:title', title),
    tag('property', 'og:description', description),
    tag('property', 'og:url', pageUrl),
    tag('name', 'description', description),
    tag('name', 'twitter:title', title),
    tag('name', 'twitter:description', description)
  ];
  if (imageUrl) {
    // A photo gives a large-image card; without one, a tidy text-only card.
    meta.push(tag('property', 'og:image', imageUrl));
    meta.push(tag('property', 'og:image:alt', `Photograph of ${fullName}`));
    meta.push(tag('name', 'twitter:card', 'summary_large_image'));
    meta.push(tag('name', 'twitter:image', imageUrl));
  } else {
    meta.push(tag('name', 'twitter:card', 'summary'));
  }
  return meta.join('\n  ');
}

module.exports = { studentCardMeta };
