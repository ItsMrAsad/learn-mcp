-- One member record per person and company, even when two invites are accepted close together.
CREATE UNIQUE INDEX member_company_user_unique ON member (organizationId, userId);
