CREATE TABLE `userSync` (
	`userID` text NOT NULL,
	`scope` text NOT NULL,
	`updatedAt` integer NOT NULL,
	PRIMARY KEY(`userID`, `scope`),
	FOREIGN KEY (`userID`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
