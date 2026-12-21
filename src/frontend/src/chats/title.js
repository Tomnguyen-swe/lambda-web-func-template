const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const words = new Intl.Segmenter(undefined, { granularity: 'word' });

export function chatTitle(chat) {
  const name = chat?.name ?? 'New chat';
  if (name.length <= 20) return name;
  let count = 0;
  for (const { index } of characters.segment(name)) {
    if (count++ < 20) continue;
    const word = words.segment(name).containing(index);
    if (!word.isWordLike || word.index === index) return name.slice(0, index).trimEnd();
    // Keep an unusually long first word intact so the title is never blank.
    return name.slice(0, word.index).trimEnd() || word.segment;
  }
  return name;
}
