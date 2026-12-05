// All paths are relative to the studio page.
export const presets = [{
  id: 'little-departure',
  title: 'A little departure',
  subtitle: 'Original animation · 17 seconds · 4 sounds',
  video: 'assets/little-departure.mp4',
  poster: 'assets/poster.png',
  duration: 17,
  credit: 'A little departure is an original animation released under CC0.',
  cues: [
    { id: 'steps', title: 'Footsteps', start: 1, end: 3.5, instruction: 'Create the sound of footsteps crossing the room.', props: 'Tap shoes on a book or a wooden board.', icon: 'steps' },
    { id: 'door', title: 'The door', start: 5, end: 7.5, instruction: 'Create a creaking door, then a gentle close.', props: 'Try a squeaky hinge and a book closing.', icon: 'door' },
    { id: 'paper', title: 'A paper note', start: 9, end: 11.5, instruction: 'Create the rustle of a note being folded.', props: 'Fold and crinkle a sheet of paper.', icon: 'paper' },
    { id: 'keys', title: 'The keys', start: 13, end: 15.5, instruction: 'Create the jingle of keys being picked up.', props: 'Use keys, coins, or metal cutlery.', icon: 'keys' }
  ]
}];
