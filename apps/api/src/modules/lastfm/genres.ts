// Broad genre families for the Last.fm 1K real-data evaluation (docs/EVALUATION-LASTFM.md).
// MusicBrainz artist tags (community-voted, CC BY-NC-SA) are mapped to a small fixed set of
// families by ordered keyword rules; the first matching rule wins. Pure and unit-tested.
// The mapping is an approximation and is documented as such: it only has to be consistent,
// because every model compares people's genre *proportions*, never the labels themselves.

export const FAMILIES = [
  'Metal', 'Hip-Hop', 'Classical', 'Jazz & Blues', 'Reggae', 'Ambient', 'Electronic', 'Soul & R&B',
  'Indie & Alternative', 'Punk', 'Folk & Country', 'World & Latin', 'Pop', 'Rock',
] as const;
export type Family = typeof FAMILIES[number];

/** Names whose words would otherwise match the wrong rule. */
const EXACT: Record<string, Family> = {
  'dance-pop': 'Pop', 'pop rock': 'Pop', 'synth-pop': 'Electronic', 'synthpop': 'Electronic',
  'new wave': 'Indie & Alternative', 'post-punk': 'Indie & Alternative', 'singer-songwriter': 'Folk & Country',
};

/**
 * Ordered rules: the first family whose pattern matches the lower-case tag wins. Film and game
 * scores count as Classical; nationality, decade and mood tags map to nothing.
 */
const RULES: [Family, RegExp][] = [
  ['Metal', /metal|grindcore|djent/],
  ['Hip-Hop', /hip[ -]?hop|\brap\b|trap\b|grime|\bdrill\b|boom bap|turntablism/],
  ['Classical', /classical|baroque|opera|symphon|chamber music|choral|orchestral|minimalism|film score|soundtrack|film composer|video game music|\bvgm\b|\bromantic(ism)?$/],
  ['Jazz & Blues', /jazz|swing|bebop|bossa nova|big band|\bblues$/],
  ['Reggae', /reggae|\bdub\b|\bska\b|dancehall|rocksteady/],
  ['Ambient', /ambient|\bdrone\b|new age/],
  ['Electronic', /electro|techno|house|trance|dubstep|drum and bass|jungle|breakbeat|\bidm\b|\bedm\b|downtempo|trip hop|glitch|big beat|hardstyle|chiptune|synthwave|industrial|\bebm\b|\bdance\b|disco|uk garage|eurodance|chillout|\bbreaks\b/],
  ['Soul & R&B', /soul|r&b|rhythm and blues|\bfunk\b|gospel|motown/],
  ['Indie & Alternative', /indie|alternative|shoegaze|dream pop|post-rock|britpop|lo-fi|noise pop|math rock|emo\b|slowcore|dark ?wave|gothic|\bgoth\b/],
  ['Punk', /punk|hardcore|screamo|psychobilly/],
  ['Folk & Country', /folk|country|bluegrass|americana|singer[/ -]songwriter/],
  ['World & Latin', /latin|world|afro|flamenco|salsa|samba|cumbia|tango|fado|celtic|bollywood/],
  ['Pop', /\bpop\b|schlager|chanson|j-pop|k-pop|adult contemporary|boy band|europop/],
  ['Rock', /rock|grunge|psychedeli|progressive|\bprog\b|\baor\b|garage|visual kei/],
];

/** The family of one genre name, or null when no rule applies (e.g. "comedy", "experimental"). */
export function familyOf(genre: string): Family | null {
  const name = genre.trim().toLowerCase();
  if (EXACT[name]) return EXACT[name];
  for (const [family, pattern] of RULES) if (pattern.test(name)) return family;
  return null;
}

export type Tag = { name: string; count: number };

/**
 * An artist's family: the one with the largest total vote count over the artist's MusicBrainz
 * tags (ties broken by the order of FAMILIES). Tags that name no genre ("british", "seen live")
 * and tags with no positive votes are ignored. Null when nothing maps.
 */
export function artistFamily(tags: Tag[]): Family | null {
  const votes = new Map<Family, number>();
  for (const tag of tags) {
    const family = familyOf(tag.name);
    if (family && tag.count > 0) votes.set(family, (votes.get(family) ?? 0) + tag.count);
  }
  return votes.size ? [...votes].sort((a, b) => b[1] - a[1] || FAMILIES.indexOf(a[0]) - FAMILIES.indexOf(b[0]))[0]![0] : null;
}
