/**
 * AddPatientFab — the phone ward list's "Add patient" button, in thumb reach
 * above the tab bar.
 *
 * Always a round 56px ＋ (person-plus icon). It used to be a 175px-wide
 * "Add patient" pill that shrank only while scrolling down and grew back on
 * the way up or at the top, where it covered the third patient's card and
 * Labs button on the first screen. Admitting is a few times a day; reading
 * the list is all day, so the list gets the space.
 *
 * The accessible name stays "Add patient". An empty ward still says it in
 * words: its "No patients admitted" message has an "Admit patient" button.
 */
import React from 'react';
import { UserPlus } from 'lucide-react';

interface Props {
  onClick: () => void;
}

const AddPatientFab: React.FC<Props> = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label="Add patient"
    title="Add patient"
    className="md:hidden fixed right-4 z-30 w-14 h-14 flex items-center justify-center rounded-full bg-accent hover:bg-accent-pressed active:bg-accent-pressed text-white shadow-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
    style={{ bottom: 'var(--fab-bottom)' }}
  >
    <UserPlus className="w-6 h-6" aria-hidden="true" />
  </button>
);

export default AddPatientFab;
