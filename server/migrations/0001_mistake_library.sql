CREATE TABLE `mistake` (
	`id` text NOT NULL,
	`user_id` text NOT NULL,
	`game_id` text NOT NULL,
	`ply` integer NOT NULL,
	`fen` text NOT NULL,
	`side` text NOT NULL,
	`move_number` integer NOT NULL,
	`played_uci` text NOT NULL,
	`played_san` text NOT NULL,
	`alternatives` text NOT NULL,
	`classification` text NOT NULL,
	`game_info` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mistake_user_game_ply_idx` ON `mistake` (`user_id`,`game_id`,`ply`);--> statement-breakpoint
CREATE INDEX `mistake_user_created_idx` ON `mistake` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `mistake_revision` (
	`id` text NOT NULL,
	`user_id` text NOT NULL,
	`mistake_id` text NOT NULL,
	`result` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`,`mistake_id`) REFERENCES `mistake`(`user_id`,`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mistake_revision_mistake_idx` ON `mistake_revision` (`user_id`,`mistake_id`);