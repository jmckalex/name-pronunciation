# Vendored: Quill 2.0.3

These files are the prebuilt distribution of the [Quill](https://quilljs.com)
rich-text editor, copied verbatim from the `quill` npm package (version 2.0.3,
recorded in the project `devDependencies`).

They are vendored — rather than loaded from a CDN — deliberately: this app
handles personal data, and a CDN would expose every student's IP address to a
third party. Serving the editor from our own origin avoids that.

- `quill.js` — the full build, including the Snow theme.
- `quill.snow.css` — the Snow theme stylesheet.
- `quill.js.LICENSE.txt` — Quill's BSD-3-Clause licence header.

## Updating

Bump `quill` in `devDependencies`, run `npm install`, then copy
`node_modules/quill/dist/{quill.js,quill.snow.css,quill.js.LICENSE.txt}` here.
Do not edit these files by hand.
