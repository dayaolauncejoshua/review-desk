import { sqliteTable, text, integer, uniqueIndex, index, primaryKey } from 'drizzle-orm/sqlite-core';

export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(), ownerId: text('owner_id').notNull(), createdAt: text('created_at').notNull(),
});
export const brandFamilies = sqliteTable('brand_families', {
  name: text('name').primaryKey(), createdAt: text('created_at').notNull(),
});
export const brands = sqliteTable('brands', {
  id: text('id').primaryKey(), name: text('name').notNull(), domain: text('domain').notNull(),
  website: text('website').notNull(), catalogAt: text('catalog_at'), createdAt: text('created_at').notNull(),
  brandFamily: text('brand_family').notNull().default('Lexar'),
});
export const products = sqliteTable('products', {
  brandId: text('brand_id').notNull().references(() => brands.id), id: text('id').notNull(),
  handle: text('handle').notNull(), title: text('title').notNull(), image: text('image'), updatedAt: text('updated_at').notNull(),
}, t => [primaryKey({ columns: [t.brandId, t.id] }), uniqueIndex('product_brand_handle').on(t.brandId, t.handle)]);
export const registeredStores = sqliteTable('registered_stores', {
  brandId: text('brand_id').primaryKey().references(() => brands.id),
  shopDomain: text('shop_domain').notNull().unique(),
  publishingEnabled: integer('publishing_enabled').notNull().default(0),
  lastStorefrontSeenAt: text('last_storefront_seen_at'),
  lastStorefrontProductId: text('last_storefront_product_id'),
  removedAt: text('removed_at'),
  createdAt: text('created_at').notNull(),
});
export const importBatches = sqliteTable('import_batches', {
  id: text('id').primaryKey(), brandId: text('brand_id').notNull().references(() => brands.id),
  actorId: text('actor_id').notNull(), filename: text('filename').notNull(), total: integer('total').notNull(),
  createdAt: text('created_at').notNull(),
});
export const reviews = sqliteTable('reviews', {
  id: text('id').primaryKey(), brandId: text('brand_id').notNull().references(() => brands.id),
  productId: text('product_id').notNull(), productTitle: text('product_title').notNull(),
  sourceId: text('source_id'), author: text('author').notNull(), rating: integer('rating').notNull(),
  body: text('body').notNull(), status: text('status').notNull().default('pending'),
  source: text('source').notNull(), reviewedAt: text('reviewed_at'), receivedAt: text('received_at').notNull(),
  fingerprint: text('fingerprint').notNull(), batchId: text('batch_id').references(() => importBatches.id),
  version: integer('version').notNull().default(1),
}, t => [uniqueIndex('review_brand_fingerprint').on(t.brandId, t.fingerprint),
  uniqueIndex('review_brand_source').on(t.brandId, t.sourceId),
  index('review_brand_status_product').on(t.brandId, t.status, t.productId),
  index('review_brand_received').on(t.brandId, t.receivedAt, t.id)]);
export const auditEvents = sqliteTable('audit_events', {
  id: text('id').primaryKey(), brandId: text('brand_id').notNull().references(() => brands.id),
  reviewId: text('review_id'), actorId: text('actor_id').notNull(), action: text('action').notNull(),
  fromStatus: text('from_status'), toStatus: text('to_status'), detail: text('detail'), createdAt: text('created_at').notNull(),
}, t => [index('audit_brand_created').on(t.brandId, t.createdAt)]);
export const rateLimits = sqliteTable('rate_limits', {
  key: text('key').primaryKey(), count: integer('count').notNull(), expiresAt: integer('expires_at').notNull(),
});
