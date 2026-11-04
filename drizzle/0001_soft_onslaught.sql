CREATE TABLE `registered_stores` (
	`brand_id` text PRIMARY KEY NOT NULL,
	`shop_domain` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brands`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `registered_stores_shop_domain_unique` ON `registered_stores` (`shop_domain`);
--> statement-breakpoint
INSERT INTO `registered_stores` (`brand_id`,`shop_domain`,`created_at`)
SELECT `id`,`domain`,`created_at` FROM `brands` WHERE `id`='lexar';
