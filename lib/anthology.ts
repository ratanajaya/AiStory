export interface PublicCard {
  templateId: string;
  name: string;
  storyBackground: string;
  imageUrl: string | null;
}

interface Edition {
  id: string;
  original: string;
  cover: string;
  genre: string;
  hook: string;
  sample: string;
}

const editions: Edition[] = [
  {
    id: 'eMS-zWb7N',
    original: 'LCGycGKKr.jpg',
    cover: '/covers/lantern.webp',
    genre: 'Fantasy',
    hook: 'Every broken promise extinguishes a lantern. And the darkness is learning your name.',
    sample: `The first thing the mist took was the road. The second was the name of the village at its end. Mira knew there had been a village because she had drawn it herself.

She unfolded the map on the wet stones. Where a dozen little roofs had stood in red ink, a line of fresh handwriting curled across the paper.

It was her mother’s hand. Mira had buried her three winters ago.

“Darling, when you reach the bridge, don’t let the man with the bell tell you his name.”`,
  },
  {
    id: 'jNw2eORBa',
    original: 'KLrX_TkfV.jpg',
    cover: '/covers/signal.webp',
    genre: 'Science fiction',
    hook: 'Eleven days from now, you send a distress call. Today, you receive it.',
    sample: `Lena had listened to the recording forty-three times before she admitted what frightened her. It wasn’t the message. It was the little breath she always took before saying her own name.

She checked the timestamp again. Eleven days from now.

“Pip, how many people are awake on this station?”

“One,” said the computer.

Lena took off her headphones. From the other side of the locked door came three soft knocks. She rewound the recording ten seconds and heard them again, perfectly spaced, just before the breath.`,
  },
  {
    id: 'QHKXUh7pV',
    original: 'FbyiGDiBc.jpg',
    cover: '/covers/bookshop.webp',
    genre: 'Cozy mystery',
    hook: 'A missing author. An unsigned letter. A bookshop where every shelf hides a clue.',
    sample: `Captain found the letter first. By the time Nora noticed what the cat was chewing, he had already eaten the date and half of somebody’s confession.

She traded him a piece of smoked haddock for the rest.

The letter had fallen out of a battered atlas, open to a map of Briarhaven. Somebody had circled the lighthouse in blue pencil. Below it, in the neat, familiar hand of the author the entire town was out looking for, were five words.

“Nora, please stop selling clues.”`,
  },
];

// Private copies get new IDs but retain their original uploaded image. Never replace a custom upload.
export function coverSource(url?: string | null) {
  if (!url?.trim()) return null;
  const original = /^https:\/\/storage\.googleapis\.com\/[^/]+\/template-images\/([^/?#]+)$/.exec(url)?.[1];
  return editions.find(item => item.original === original)?.cover ?? url;
}

export function presentStories(cards: PublicCard[]) {
  return cards.map(card => {
    const edition = editions.find(item => item.id === card.templateId);
    const background = card.storyBackground.trim();
    const excerpt = background.length > 155 ? background.slice(0, 152).replace(/\s+\S*$/, '') + '…' : background;
    return {
      templateId: card.templateId,
      name: card.name,
      cover: coverSource(card.imageUrl),
      genre: edition?.genre ?? 'Original story',
      hook: edition?.hook ?? excerpt,
      sample: edition?.sample ?? background,
      featured: !!edition,
      order: edition ? editions.indexOf(edition) : editions.length,
    };
  }).sort((a, b) => a.order - b.order);
}
