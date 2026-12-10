CREATE TABLE `readingTimes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`userID` text NOT NULL,
	`mangaId` text NOT NULL,
	`chapterIndex` integer NOT NULL,
	`timeSpent` integer NOT NULL,
	`timestamp` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`userID`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mangaId`) REFERENCES `mangaData`(`mangaId`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `readingTimes_user_time_idx` ON `readingTimes` (`userID`,`timestamp`);