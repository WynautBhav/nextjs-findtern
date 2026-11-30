/**
 * The AI interview's employer: every AI interview is an `interviews` row whose employer is this account (id "admin").
 * Migration 0061 creates the row when it is missing and its email and phone are free; if not, `npm run db:health`
 * reports interviews pointing at nothing. One place for both values; every other module imports them from here. Pure.
 */
export const AI_EMPLOYER_ID = "admin";
export const AI_INTERVIEW_EMAIL = "ai-interview@findtern.ai";
