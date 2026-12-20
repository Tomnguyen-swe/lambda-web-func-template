// Playful, repeatable interpretations of the worker's randomized meows.
const phrases = {
  '?': ['Is that tuna?', 'Can you open the door?', 'Are you going to sit in my chair?', 'Where did the red dot go?'],
  '!': ['Feed me now!', 'The blanket moved!', 'I caught the red dot!', 'You’re home!'],
  '...': ['I was just resting my eyes...', 'I could eat again...', 'That glass looks a little too close to the edge...'],
  '.': ['I’ll take the sunny spot.', 'This box is mine.', 'I left you a sock.', 'I was saving that seat for you.', 'It’s time for a nap.'],
};

export function translateMeows(text) {
  return text.replace(/\bmeo+w\b(?:[ \t]+meo+w\b)*(\.\.\.|[.!?])?/gi, (sentence, end) => {
    if (!end && !sentence.includes(' ')) return sentence.length > 7 ? 'I need attention right now!' : 'Hello!';
    const options = phrases[end || '.'];
    let hash = 0;
    for (const char of sentence) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return options[hash % options.length];
  });
}
