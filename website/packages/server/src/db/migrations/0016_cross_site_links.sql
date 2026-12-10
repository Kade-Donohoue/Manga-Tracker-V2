CREATE TABLE `mangaExternalIds` (
	`mangaId` text NOT NULL,
	`site` text NOT NULL,
	`externalId` text NOT NULL,
	PRIMARY KEY(`mangaId`, `site`),
	FOREIGN KEY (`mangaId`) REFERENCES `mangaData`(`mangaId`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mangaExternalIds_lookup_idx` ON `mangaExternalIds` (`site`,`externalId`);--> statement-breakpoint
ALTER TABLE `mangaData` ADD `linkLocked` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `mangaData_group_idx` ON `mangaData` (`mangaGroupId`);