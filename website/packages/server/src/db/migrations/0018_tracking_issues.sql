CREATE TABLE `trackingIssues` (
	`id` text PRIMARY KEY NOT NULL,
	`userID` text NOT NULL,
	`reason` text NOT NULL,
	`site` text NOT NULL,
	`sourceId` text,
	`chapterId` text,
	`chapterNumber` real,
	`url` text,
	`details` text,
	`extensionVersion` text,
	`occurredAt` integer NOT NULL,
	`receivedAt` integer NOT NULL,
	FOREIGN KEY (`userID`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `trackingIssues_receivedAt` ON `trackingIssues` (`receivedAt`);--> statement-breakpoint
CREATE INDEX `trackingIssues_user_receivedAt` ON `trackingIssues` (`userID`,`receivedAt`);