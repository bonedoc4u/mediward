/**
 * The phone tab bar. Phones are built for four or five tabs; with six, the
 * hospital-named modules ("Procedure List", "Pre-op Clearance") wrapped onto
 * two lines in 10px text (interface review, 11 Dec 2026). Four tabs plus
 * "More", which opens the full menu, where every other screen lives,
 * Pre-op included.
 */
export const PHONE_TAB_IDS = ['dashboard', 'admissions', 'round-mode', 'otlist'] as const;

/** Tabs plus the "More" button. */
export const PHONE_BAR_SLOTS = PHONE_TAB_IDS.length + 1;
