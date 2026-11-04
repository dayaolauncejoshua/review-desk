ALTER TABLE `registered_stores` ADD `publishing_enabled` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `registered_stores` ADD `last_storefront_seen_at` text;--> statement-breakpoint
ALTER TABLE `registered_stores` ADD `last_storefront_product_id` text;
--> statement-breakpoint
UPDATE `registered_stores` SET `publishing_enabled`=1;
