-- One membership per person per company, so a person's role in a company is never ambiguous.
create unique index "member_organizationId_userId_uidx" on "member" ("organizationId", "userId");
