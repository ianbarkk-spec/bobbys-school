// The story of Hollow Oak Elementary, told through captions and six notes left around the school.

export const SCHOOL = 'Hollow Oak Elementary';

/** Shown one after another while Bobby counts to fifteen. */
export const INTRO: string[] = [
  'Hollow Oak Elementary. Closed since 1998.',
  'It was a dare. Go in, touch the trophy case, come out.',
  'The front doors locked behind you. There is no power.',
  'Somewhere below, something has started counting.',
];

export interface Note { title: string; from: string; body: string }

export const NOTES: Note[] = [
  {
    title: 'Memo to all staff', from: "Principal's office · March 1998",
    body: 'The mascot costume is NOT to be used for assemblies until further notice. I do not care who thinks it is funny. '
      + 'It was found standing in the gym on Monday morning. The gym was locked. Nobody had signed it out. '
      + 'Mr. Halloran says nobody was inside it. I would like that to be a joke.',
  },
  {
    title: 'Overdue notice, with handwriting on the back', from: 'Library',
    body: 'Bobby the Bobcat was stitched together in 1971 by the first class of Hollow Oak. Every child added a piece. '
      + 'He was made for one thing: hide-and-seek on the last day of term.\n\n'
      + 'He always counts to fifteen. He never cheats. If he did not see you hide, he will not open the door. '
      + 'He will stand outside it and breathe. That is worse.',
  },
  {
    title: "Coach's whiteboard", from: 'Gym',
    body: 'He hears EVERYTHING. Running, doors, a dropped ball. Walk and he hears you close by. Crouch and he hears nothing.\n\n'
      + 'I wound up the old alarm clock and slid it down the hall and he went for it like a dog. Stamped it flat. Bought me a minute.\n\n'
      + 'He does not like a camera flash in his face either.',
  },
  {
    title: 'Lab notebook, last page', from: 'Science lab',
    body: 'Observation: the green emergency lamps. He will not cross under them. He stands at the doorway and waits. '
      + 'Three rooms still have them: the nurse, the staff room, the janitor.\n\n'
      + 'Observation: he waits. The lamps only keep you about twenty seconds before your nerve goes and you run. '
      + 'After that you will not make yourself go back in for a while.\n\n'
      + 'Observation: he is getting impatient. He has started breaking the lockers.',
  },
  {
    title: 'Note taped inside a cupboard', from: 'Kitchen',
    body: 'If you are reading this you came in the same way we did. The doors run on the old electric locks. No power, no exit.\n\n'
      + 'Halloran pulled the three main fuses and hid them. We found one before it found us. '
      + 'Every fuse you put back brings some lights on, and every light makes it angrier and faster.\n\n'
      + 'We are going to try for the lobby.',
  },
  {
    title: "Custodian's log", from: 'Boiler room · R. Halloran',
    body: 'I pulled the fuses myself. With no power the doors stay shut and it stays in. So does anyone else. I am sorry about that.\n\n'
      + 'It only wants to play. It has wanted to play for twenty-seven years and nobody came. '
      + 'Now it will not let the game end.\n\n'
      + 'If you put the power back to get out, the doors open for everyone. Do you understand me? Everyone. '
      + 'Pull one fuse again on your way through and they will lock behind you.',
  },
];

export function ending(won: boolean, notes: number, bobby: boolean): string {
  if (bobby) return won ? 'Found you. Again? I will count to fifteen.' : 'The doors are open. The game goes on outside.';
  if (!won) return 'Fifteen. Fourteen. Thirteen. He has started counting again.';
  if (notes >= NOTES.length)
    return 'You read Halloran\'s log. On your way out you pulled one fuse back out. The locks dropped behind you. He is still in there, counting.';
  return `You are out. Behind you the doors stand open, the lights are on, and something orange is ducking under the frame. (You found ${notes} of ${NOTES.length} notes. Find them all to end it properly.)`;
}
