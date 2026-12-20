// Keep the longer parts of each translation on one subject.
const scenes = [
  {
    subject: 'the tuna', place: 'the kitchen',
    lines: [
      'I heard a can open.', 'My bowl has a visible bottom.', 'I counted every crumb.',
      'Breakfast was almost an hour ago.', 'The fridge light came on without me.',
      'I’ve been practicing my hungry face.', 'I saved room for second breakfast.',
      'The dog got a bigger portion.', 'I can smell salmon through a closed door.',
      'One little bite would change everything.', 'I brought my own napkin.',
    ],
  },
  {
    subject: 'the blanket', place: 'the sofa',
    lines: [
      'I warmed this spot myself.', 'My paws are tucked in.', 'I just got comfortable.',
      'The sunbeam moved again.', 'I was dreaming about a much bigger bed.',
      'I left you a corner.', 'I can sleep through anything except a snack.',
      'There’s a perfect dent shaped like me.', 'The laundry is still warm.',
      'My tail is already asleep.', 'I have a very full afternoon of naps.',
    ],
  },
  {
    subject: 'the red dot', place: 'the hallway',
    lines: [
      'I saw it move.', 'I nearly had it.', 'It went right through my paws.',
      'I checked under every rug.', 'I slid past it on the hardwood floor.',
      'My whiskers picked up a signal.', 'I’ve been hiding behind the curtains.',
      'The ambush was going perfectly.', 'I’m wiggling into position.',
      'I can make that jump.', 'I need a running start.',
    ],
  },
  {
    subject: 'the box', place: 'the living room',
    lines: [
      'I fit just fine.', 'The flaps make excellent doors.', 'I moved in this morning.',
      'The rent is one sock a month.', 'My tail has its own little window.',
      'I chewed a skylight into the roof.', 'The packing paper stays.',
      'I asked for a cardboard castle.', 'I could use a bigger entrance.',
      'I’ve already marked the corners.', 'The shipping label has my name on it.',
    ],
  },
  {
    subject: 'the keyboard', place: 'your desk',
    lines: [
      'I typed a whole email.', 'I found the mute button.', 'I fixed your spreadsheet.',
      'Your coworkers waved at me.', 'I signed it with a paw print.',
      'The laptop is exactly my temperature.', 'I cleared your calendar for cuddles.',
      'I have strong opinions about fonts.', 'That cursor is teasing me.',
      'I just added six hundred spaces.', 'My chin hit send.',
    ],
  },
  {
    subject: 'the pigeon', place: 'the window',
    lines: [
      'I’m on patrol.', 'The birds know my schedule.', 'I counted seven sparrows.',
      'A squirrel just crossed the fence.', 'I gave my fiercest little chirp.',
      'My nose left a print on the glass.', 'The neighbors have a new bird feeder.',
      'I saw a feather float by.', 'Nobody told me about the new nest.',
      'I’m keeping a close eye on the garden.', 'I have the best seat in the house.',
    ],
  },
  {
    subject: 'my toy mouse', place: 'the stairs',
    lines: [
      'I brought you a gift.', 'It squeaks if you step on it.', 'I hid it in your shoe.',
      'I carried it all the way upstairs.', 'Its little felt ear is missing.',
      'I dug it out from under the couch.', 'I dropped it at your feet.',
      'We could play fetch until sunrise.', 'I put it somewhere very safe.',
      'The dog wants a turn.', 'I’m ready for another round.',
    ],
  },
  {
    subject: 'the vase', place: 'the shelf',
    lines: [
      'Gravity works.', 'I barely touched it.', 'There were no witnesses.',
      'My tail was acting on its own.', 'I was testing the edge.',
      'I heard a crash and came to help.', 'The dog looks awfully nervous.',
      'I think it looks better down there.', 'It wobbled before I got here.',
      'I would like to speak to my lawyer.', 'I can explain the paw prints.',
    ],
  },
];

const endings = {
  '': ['Hey!', 'Purr', 'Hi!', 'Mrrp', 'Psst!', 'Howdy!', 'Pet me!', 'Feed me!', 'Over here!', 'Look at me!', 'I need a nap!', 'I missed you!', 'I want attention!', 'Come sit with me!', 'Please open the door!', 'I need attention right now!', 'I have a very important request!'],
  '?': ['Tuna?', 'Food?', 'Who?', 'Why?', 'Now?', 'More?', 'Again?', 'A snack?', 'You sure?', 'More fish?', 'Did you see?', 'Is that tuna?', 'Are you awake?', 'What was that?', 'Is it dinner yet?', 'Can I come along?', 'Can you open the door?', 'Where did the red dot go?', 'Are you going to sit in my chair?'],
  '!': ['Mine!', 'Play!', 'Run!', 'Hey!', 'Yes!', 'Wait!', 'Pet me!', 'Got it!', 'Feed me!', 'Look out!', 'You’re home!', 'I knew it!', 'I found a box!', 'That was close!', 'The blanket moved!', 'I caught the red dot!', 'That was my favorite box!', 'Get this cucumber away from me!', 'The birds are back at the window!'],
  '...': ['Hmm...', 'Oh...', 'Shh...', 'Well...', 'Wait...', 'Oops...', 'Maybe...', 'A nap...', 'If only...', 'Not yet...', 'I wonder...', 'Let me see...', 'One more nap...', 'I could eat again...', 'I might move in a minute...', 'I was just resting my eyes...', 'I could use a little more sleep...'],
  '.': ['Mine.', 'Purr.', 'Yep.', 'Nope.', 'Fine.', 'I win.', 'My box.', 'Too late.', 'Nap time.', 'I’m hungry.', 'I own this.', 'I approve.', 'I meant that.', 'This box is mine.', 'I left you a sock.', 'It’s time for a nap.', 'I’ll take the sunny spot.', 'I was saving that seat for you.', 'My favorite blanket is missing.'],
};

function sceneEndings({ subject, place, lines }, end) {
  switch (end) {
    case '?': return [`Where’s ${subject}?`, `Did you check ${place}?`, `Can you see ${subject} from here?`];
    case '!': return [`Look at ${subject}!`, `Meet me by ${place}!`, `I knew it was ${subject}!`];
    case '...': return [`About ${subject}...`, `Maybe by ${place}...`, `I keep thinking about ${subject}...`];
    case '.': return lines;
    default: return [];
  }
}

export function translateMeows(text) {
  const used = new Set();
  return text.replace(/\bmeo+w\b(?:[ \t]+meo+w\b)*(\.\.\.|[.!?])?/gi, (sentence, end = '', offset) => {
    // Include the position so identical meows in a list can get different readings.
    let seed = offset;
    for (const char of sentence) seed = (Math.imul(seed, 31) + char.charCodeAt(0)) >>> 0;
    const pick = items => items[((seed ^ (seed >>> 16)) >>> 0) % items.length];
    const scene = scenes[((seed ^ (seed >>> 12)) >>> 0) % scenes.length];
    const lines = [...scene.lines];
    let prefix = '';
    let remaining = sentence.length;
    while (remaining > 33) {
      const fitting = lines.filter(line => line.length + 8 <= remaining);
      if (!fitting.length) {
        // Bridge the gap when the remaining scene lines are too long.
        fitting.push('I have a plan.', 'Trust me.', 'Just listen.', 'Stay close.');
      }
      const fresh = fitting.filter(line => !used.has(line));
      const line = pick(fresh.length ? fresh : fitting);
      if (lines.includes(line)) lines.splice(lines.indexOf(line), 1);
      used.add(line);
      prefix += line + ' ';
      remaining -= line.length + 1;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    }

    const options = [...sceneEndings({ ...scene, lines }, end), ...endings[end]];
    const distance = phrase => Math.abs(phrase.length - remaining);
    const best = Math.min(...options.map(distance));
    const close = options.filter(phrase => distance(phrase) <= Math.min(4, best + 1));
    const fresh = close.filter(phrase => !used.has(phrase));
    const ending = pick(fresh.length ? fresh : close);
    used.add(ending);
    return prefix + ending;
  });
}
