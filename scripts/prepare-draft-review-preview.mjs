import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

// Generates a theme-only snapshot. This never imports into Review Desk or writes Shopify data.
const root = new URL('../', import.meta.url);
const compiled = transformSync(readFileSync(new URL('lib/reviews.ts', root), 'utf8'), { loader: 'ts', format: 'esm', target: 'es2022' }).code;
const { parseCsv, cleanText, reviewDate } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
const input = process.argv[2] || fileURLToPath(new URL('outputs/lexar-demo-one-product-reviews.csv', root));
const rows = parseCsv(readFileSync(input, 'utf8'));
if (!rows.length || rows.length > 50) throw Error('Provide between 1 and 50 sample reviews.');
const ids = new Set();
const escape = value => String(value).replace(/[&<>"'{}]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '{': '&#123;', '}': '&#125;' }[char]));
const reviews = rows.map(row => {
  if (row.brand !== 'lexar' || row.product_id !== '7931597357107' || !/^DEMO-/.test(row.source_review_id)) throw Error('This preview accepts only Lexar TB-500 DEMO reviews.');
  if (ids.has(row.source_review_id)) throw Error('Duplicate sample review ID.');
  ids.add(row.source_review_id);
  const rating = Number(row.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw Error('Invalid rating.');
  return { author: cleanText(row.author, 'Name', 100), body: cleanText(row.body, 'Review', 5000, 10), rating, date: reviewDate(row.reviewed_at || '') };
});
const average = (reviews.reduce((sum, row) => sum + row.rating, 0) / reviews.length).toFixed(1);
const cards = reviews.map(row => `<article class="lexar-preview-reviews__card">
  <div class="lexar-preview-reviews__stars" aria-label="${row.rating} out of 5 stars">${'★'.repeat(row.rating)}${'☆'.repeat(5 - row.rating)}</div>
  <p>${escape(row.body)}</p>
  <footer><strong>${escape(row.author)}</strong>${row.date ? `<time datetime="${escape(row.date)}">${escape(row.date.slice(0, 10))}</time>` : ''}</footer>
</article>`).join('\n');
const output = `{% comment %}
  Sample review snapshot for test theme 146981748787 only.
  No Review Desk database, product metafields, or live theme are modified.
  Samples stop rendering if this theme is published or copied to another theme.
  Regenerate with node scripts/prepare-draft-review-preview.mjs from review-app.
{% endcomment %}
{% if theme.id == 146981748787 and theme.role == 'unpublished' %}
<section id="draft-product-reviews" class="lexar-preview-reviews">
  <div class="lexar-preview-reviews__notice"><strong>Draft preview · Sample reviews</strong><span>For layout testing only. These are not customer submissions. CSV snapshot; dashboard moderation does not update this preview automatically.</span></div>
  <h2>{{ section.settings.heading | default: 'Customer reviews' | escape }}</h2>
  {% if product.id == 7931597357107 %}
  <p class="lexar-preview-reviews__summary">${reviews.length} sample reviews for {{ product.title | escape }} · ${average} / 5</p>
  <div class="lexar-preview-reviews__grid">${cards}</div>
  {% else %}
  <p>No sample reviews for this product. Open <a href="{{ routes.root_url }}products/tb-500-10mg?preview_theme_id=146981748787#draft-product-reviews">TB-500</a> to view the preview.</p>
  {% endif %}
</section>
<style>
.lexar-preview-reviews{max-width:1200px;margin:64px auto;padding:0 24px;color:inherit;font-family:inherit}
.lexar-preview-reviews__notice{background:#f4f0ff;border:1px solid #ddd3f4;border-radius:10px;padding:16px 20px;margin-bottom:28px;color:#493965;font-size:14px;line-height:1.6}
.lexar-preview-reviews__notice strong,.lexar-preview-reviews__notice span{display:block}.lexar-preview-reviews__notice strong{font-size:16px}
.lexar-preview-reviews h2{font:inherit;font-size:30px;font-weight:600;margin:0 0 10px}.lexar-preview-reviews__summary{font-size:16px;margin:0 0 28px}
.lexar-preview-reviews__grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.lexar-preview-reviews__card{border:1px solid #dedede;border-radius:12px;padding:24px;display:flex;flex-direction:column;gap:14px;min-width:0}
.lexar-preview-reviews__stars{color:#a87d26;letter-spacing:3px;font-size:20px}.lexar-preview-reviews__card p{font-size:16px;line-height:1.7;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;flex:1}.lexar-preview-reviews__card footer{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;font-size:14px}.lexar-preview-reviews__card time{opacity:.65}
@media(max-width:900px){.lexar-preview-reviews__grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){.lexar-preview-reviews{margin:36px auto;padding:0 16px}.lexar-preview-reviews__grid{grid-template-columns:1fr}.lexar-preview-reviews h2{font-size:26px}}
</style>
{% endif %}
{% schema %}
{"name":"Customer Reviews","settings":[{"type":"text","id":"heading","label":"Heading","default":"Customer reviews"}],"presets":[{"name":"Customer Reviews"}]}
{% endschema %}
`;
const directory = new URL('outputs/draft-theme-preview/sections/', root);
mkdirSync(directory, { recursive: true });
const target = new URL('rv-product-reviews.liquid', directory);
writeFileSync(target, output);
console.log(`Prepared ${reviews.length} sample reviews (${average}/5) for unpublished test theme 146981748787 only.\n${fileURLToPath(target)}`);
