/** Shared by the client picker and server checks; names must be complete phrases. */
export function containsIllustrationLabel(text: string, label: string): boolean {
  const normalize = (s: string) => s.normalize('NFKC').replace(/[’‘]/g, "'").replace(/\s+/gu, ' ').trim().toLowerCase();
  const needle = normalize(label);
  if (!needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_-])${escaped}(?![\\p{L}\\p{N}\\p{M}_-])`, 'u').test(normalize(text));
}

export type NeutralNames = Record<string, string>;
const grammar = new Set('no not never avoid use keep do does must tall short muscular slender black white brown dark light red blue green woman man female male skin hair stone wooden modern tactical medieval preindustrial a an the and or but of in on at to from with by for as is was were he she it they his her their this that there then while when after before'.split(' '));
/** Conservatively mask capitalized identifiers and metadata words, including partial titles.
 * The same map binds a reference label to its neutral identifier in the source prompt.
 * No later paragraphs or external character knowledge are consulted.
 */
export function neutralizeIllustrationText(text: string, metadata: string[], names: NeutralNames = {}, preserveSentenceStarts = false): { text: string; names: NeutralNames } {
  const metadataWords = new Set(metadata.flatMap(s => s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu) ?? []).filter(s => !grammar.has(s)));
  const result = text.replace(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu, (word, offset: number) => {
    const key = word.normalize('NFKC').replace(/’/g, "'").toLowerCase();
    const base = key.replace(/'s$/, '');
    const sentenceStart=offset===0||/[.!?\n:]\s*$/u.test(text.slice(0,offset));
    if (!names[key] && !names[base] && !metadataWords.has(key) && (!/^\p{Lu}/u.test(word) || grammar.has(key) || (preserveSentenceStarts&&sentenceStart))) return word;
    const id = names[key] ?? names[base] ?? `[subject ${Object.keys(names).length + 1}]`;
    names[key] = id;
    return id;
  });
  return { text: result, names };
}

/** Preserve descriptive language; replace identified names, not every capitalized word.
 * Institution names retain their generic type so anonymization cannot erase a guild,
 * hospital or company and leave an isolated occupation word behind.
 */
export function neutralizeNarrativeContext(text:string,metadata:{title:string;author:string},labels:string[],names:NeutralNames={}):{text:string;names:NeutralNames} {
  const replacement=(label:string)=>{
    const key=label.normalize('NFKC').toLowerCase();
    if(!Object.hasOwn(names,key))names[key]=`[subject ${Object.keys(names).length+1}]`;
    return names[key];
  };
  // Card headings capitalize descriptive labels. Preserve a descriptor when its
  // actual source use is lowercase and there is no matching proper-name form.
  const hasSurface=(label:string)=>{const safe=label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return new RegExp(`(?<![\\p{L}\\p{N}])${safe}(?![\\p{L}\\p{N}])`,'u').test(text);};
  for(const label of labels){const key=label.normalize('NFKC').toLowerCase();if(!Object.hasOwn(names,key)&&label!==key&&hasSurface(key)&&!hasSurface(label))names[key]=key;}
  let result=text;
  const replace=(label:string,value:string)=>{if(!label.trim())return;const safe=label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/['’]/g,"['’]");result=result.replace(new RegExp(`(?<![\\p{L}\\p{N}])${safe}(?![\\p{L}\\p{N}])`,'giu'),value);};
  const institutionType=(label:string)=>label.match(/\b(guild|society|company|hospital|university|school|army|order|temple|church|bank)\b/i)?.[1].toLowerCase();
  const identifiers=[...new Set(labels)].filter(label=>!institutionType(label)&&(/\p{Lu}/u.test(label)||Object.hasOwn(names,label.normalize('NFKC').toLowerCase())));
  for(const label of labels){const type=institutionType(label);if(type)replace(label,type);}
  for(const label of identifiers)replacement(label);
  for(const label of identifiers.sort((a,b)=>b.length-a.length))replace(label,replacement(label));
  replace(metadata.title,'[book title omitted]');replace(metadata.author,'[author omitted]');
  // Explicit bibliographic series labels and leading proper-name title fragments.
  const series=[...metadata.title.matchAll(/\(([^)]+)\)/g)].map(m=>m[1].replace(/,?\s*#\d+.*$/,'').trim());
  const leading=metadata.title.split(/\s+(?:and|or|of|—|:)\s+/i)[0];
  for(const term of [...series,leading]) {
    if(term.length<4)continue;
    const institution=term.match(/\b(guild|society|company|hospital|university|school|army|order|temple|church|bank)\b/i);
    if(institution){const match=term.match(new RegExp(`^(?:the\\s+)?[\\p{Lu}][\\p{L}'’ -]*?\\b${institution[1]}\\b`,'u'));if(match)replace(match[0],institution[1].toLowerCase());}
    else if(/^(?:\p{Lu}[\p{L}'’-]+\s+){1,2}\p{Lu}[\p{L}'’-]+$/u.test(term))replace(term,replacement(term));
  }
  return {text:result,names};
}
