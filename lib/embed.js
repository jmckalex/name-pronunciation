// lib/embed.js
// Renders a course group as a self-contained HTML fragment, so a group's
// pronunciation list can be embedded inside another institution's web page.
//
// The fragment is one <div> carrying its own scoped <style>; it uses only
// system fonts and references media (photos, recordings) by absolute URL back
// to this server. It contains no script, so it is safe to inject directly
// into another page's DOM. Everything here is pure and unit tested.

/**
 * Escape a value for safe interpolation into HTML text or an attribute.
 * @param {*} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/**
 * Human-readable label for a group, e.g. "Lecture" or "Class 2".
 * @param {string} type 'lecture', 'class', or 'seminar'.
 * @param {number|null} number the class/seminar number; null for a lecture.
 * @returns {string}
 */
function groupLabel(type, number) {
  const kind = String(type).charAt(0).toUpperCase() + String(type).slice(1);
  return number == null ? kind : `${kind} ${number}`;
}

// Scoped styling for the fragment. Every selector is prefixed with
// `.npg-embed` so the fragment neither styles nor is styled by its host page.
const EMBED_STYLE = `<style>
.npg-embed{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;max-width:560px;color:#1a1814;line-height:1.5;}
.npg-embed *{box-sizing:border-box;}
.npg-embed .npg-h{font-size:15px;font-weight:600;margin:0 0 2px;}
.npg-embed .npg-sub{font-size:13px;color:#6b665c;margin:0 0 12px;}
.npg-embed .npg-list{list-style:none;margin:0;padding:0;}
.npg-embed .npg-item{display:flex;align-items:center;gap:12px;padding:8px 0;border-top:1px solid #e7e1d3;}
.npg-embed .npg-item:first-child{border-top:none;}
.npg-embed .npg-empty{color:#9a958a;font-style:italic;font-size:13px;}
.npg-embed .npg-av{width:38px;height:38px;border-radius:50%;flex:0 0 38px;background:#efe9d8 center/cover no-repeat;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;color:#8a857a;}
.npg-embed .npg-nm{flex:1;min-width:0;font-size:14px;}
.npg-embed .npg-ph{display:block;font-size:12px;color:#6b665c;}
.npg-embed audio{height:34px;flex:0 0 auto;max-width:210px;}
.npg-embed .npg-no{font-size:12px;color:#9a958a;font-style:italic;flex:0 0 auto;}
.npg-embed .npg-ft{font-size:11px;color:#9a958a;margin:10px 0 0;}
.npg-embed .npg-ft a{color:#8a3324;}
</style>`;

/**
 * Render one student as an embed list item.
 * @param {object} s {given_name, surname, phonetic, photo, recording_filename}
 * @param {string} base the server's base URL, without a trailing slash.
 * @returns {string}
 */
function embedItem(s, base) {
  const initials = escapeHtml(
    (((s.given_name || '')[0] || '') + ((s.surname || '')[0] || '')).toUpperCase()
  );
  const avatar = s.photo
    ? `<span class="npg-av" style="background-image:url('${escapeHtml(base)}/photos/${encodeURIComponent(s.photo)}')"></span>`
    : `<span class="npg-av">${initials}</span>`;
  const phonetic = s.phonetic ? `<span class="npg-ph">/ ${escapeHtml(s.phonetic)} /</span>` : '';
  const audio = s.recording_filename
    ? `<audio controls preload="none" src="${escapeHtml(base)}/recordings/${encodeURIComponent(s.recording_filename)}"></audio>`
    : '<span class="npg-no">no recording</span>';
  return `<li class="npg-item">${avatar}` +
    `<span class="npg-nm"><b>${escapeHtml(s.surname)}</b>, ${escapeHtml(s.given_name)}${phonetic}</span>` +
    `${audio}</li>`;
}

/**
 * Render a course group as a self-contained HTML fragment for embedding.
 *
 * @param {object} group {code, type, courseCode, number, title}
 * @param {object[]} students each {given_name, surname, phonetic, photo,
 *   recording_filename}, in the order they should appear.
 * @param {string} baseUrl this server's base URL, e.g.
 *   "https://pronounce.lse.ac.uk" — used for media and the "listen online" link.
 * @returns {string} a single-rooted HTML fragment.
 */
function renderGroupEmbed(group, students, baseUrl) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  const label = groupLabel(group.type, group.number);
  const items = students.length
    ? students.map(s => embedItem(s, base)).join('\n')
    : '<li class="npg-empty">No students listed yet.</li>';
  const subtitle = group.title ? `\n<p class="npg-sub">${escapeHtml(group.title)}</p>` : '';
  return [
    '<div class="npg-embed">',
    EMBED_STYLE,
    `<p class="npg-h">${escapeHtml(group.courseCode)} &middot; ${escapeHtml(label)}</p>${subtitle}`,
    '<ul class="npg-list">',
    items,
    '</ul>',
    `<p class="npg-ft">Name pronunciations &mdash; ` +
      `<a href="${escapeHtml(base)}/g/${encodeURIComponent(group.code)}" target="_blank" rel="noopener">listen online</a></p>`,
    '</div>'
  ].join('\n');
}

module.exports = { escapeHtml, groupLabel, renderGroupEmbed };
