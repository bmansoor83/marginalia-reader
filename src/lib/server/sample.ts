import JSZip from 'jszip';
import type { Claim, Summary } from '../contracts';

export const SAMPLE_TITLE = 'The Last Ferry';
export const sampleParagraphs = [
  'At six in the morning, Mara Vale reached the island pier with a brass key sewn into her coat lining.',
  'The last ferry was due at dusk, and the wind had already turned the water the color of slate.',
  'Ivo, the keeper, counted the empty benches twice before he looked up and recognized her.',
  '“You came back,” he said. Mara answered that she had come for the lantern, not for him.',
  'A gull cried above the ticket hut. On its counter lay a damp envelope addressed to the old lighthouse.',
  'Ivo said the lighthouse had been dark for twelve years, ever since the storm took his sister Elin.',
  'Mara did not tell him that Elin had sent the envelope from the mainland three nights earlier.',
  'Instead, she asked whether the brass lantern was still kept below the pier.',
  '“It is,” Ivo said, “but the tide is rising, and the lower steps are already under water.”',
  'They waited for the rain to ease beneath the ticket-hut awning, listening to ropes knock against the pilings.',
  'When the clouds broke, Ivo unlocked the store room and handed Mara a lantern with a cracked blue glass pane.',
  'She fitted the brass key into its base. A hidden catch clicked, and a folded note slid into her palm.',
  'The note carried Elin’s handwriting: “If the light is lit, I will know you found your way home.”',
  'Ivo read the line over Mara’s shoulder, then turned toward the dark lighthouse across the channel.',
  'The ferry sounded its horn from the outer harbor. Neither of them moved toward the boat.',
  'Together they carried the lantern up the island road, while evening gathered around the empty pier.',
];

const ev = (position: number) => ({ position, quote: sampleParagraphs[position - 1] });
export const sampleClaims: Claim[] = [
  { id: 'sample-claim-mara-key', subject: 'Mara', subjectKind: 'person', predicate: 'carries', object: 'brass key', objectKind: 'object', kind: 'assertion', attribution: 'narrator', text: 'Mara carries a brass key sewn into her coat.', evidence: [ev(1)], availableThrough: 1, revision: 0 },
  { id: 'sample-claim-ivo-keeper', subject: 'Ivo', subjectKind: 'person', predicate: 'keeps', object: 'the pier', objectKind: 'place', kind: 'assertion', attribution: 'narrator', text: 'Ivo is the keeper at the island pier.', evidence: [ev(3)], availableThrough: 3, revision: 0 },
  { id: 'sample-claim-el-in-mainland', subject: 'Elin', subjectKind: 'person', predicate: 'sent', object: 'an envelope from the mainland', objectKind: 'object', kind: 'event', attribution: 'narrator', text: 'Elin sent an envelope from the mainland three nights earlier.', evidence: [ev(7)], availableThrough: 7, revision: 0 },
  { id: 'sample-claim-lantern-note', subject: 'Mara', subjectKind: 'person', predicate: 'finds', object: 'Elin’s note', objectKind: 'object', kind: 'event', attribution: 'narrator', text: 'Mara finds a note from Elin inside the lantern.', evidence: [ev(12), ev(13)], availableThrough: 13, revision: 0 },
  { id: 'sample-claim-ivo-ferry', subject: 'Ivo', subjectKind: 'person', predicate: 'stays beside', object: 'Mara', objectKind: 'person', kind: 'assertion', attribution: 'narrator', text: 'Ivo stays with Mara as they carry the lantern up the island road.', evidence: [ev(15), ev(16)], availableThrough: 16, revision: 0 },
];
const makeSummary = (id: string, level: Summary['level'], start: number, end: number, text: string, positions: number[]): Summary => ({ id, level, start, end, text, evidence: positions.map(ev), availableThrough: end, revision: 0, origin: 'sample' });
const paragraphSynopsis = [
  'Mara reaches the pier carrying a brass key sewn into her coat.',
  'The last ferry is due at dusk as the weather turns rough.',
  'Keeper Ivo recognizes Mara at the island pier.',
  'Mara says she came for the lantern, not for Ivo.',
  'A damp envelope for the old lighthouse lies at the ticket hut.',
  'Ivo says the lighthouse has been dark since a storm took his sister Elin.',
  'Mara hides that Elin sent the envelope from the mainland.',
  'Mara asks whether the lantern is still below the pier.',
  'Ivo warns that the rising tide has covered the lower steps.',
  'Mara and Ivo wait for the rain to ease under the awning.',
  'Ivo gives Mara a lantern with a cracked blue pane.',
  'Mara’s key opens a hidden catch in the lantern and reveals a note.',
  'Elin’s note says she will know if the light is lit.',
  'Ivo reads the note and looks toward the lighthouse.',
  'The ferry sounds its horn, but neither moves toward it.',
  'Mara and Ivo carry the lantern up the island road.',
];
const scenePrefix = [
  'Mara arrives at the island pier carrying a brass key.',
  'Mara arrives at the pier with a brass key. The last ferry is due at dusk as rough weather gathers.',
  'Mara arrives with a brass key as rough weather gathers. Ivo, the keeper, recognizes her at the pier.',
  'At the pier, Ivo recognizes Mara, who carries a brass key. She says she returned for the lantern; the last ferry is due at dusk.',
  'Mara returns to the pier with a brass key and tells Ivo she came for the lantern. The last ferry is due at dusk, and an envelope addressed to the lighthouse lies at the ticket hut.',
  'Ivo says the lighthouse has been dark since a storm took his sister Elin.',
  'Ivo says the lighthouse has been dark since a storm took his sister Elin. Mara keeps quiet about an envelope Elin recently sent from the mainland.',
  'Ivo recalls the storm that took Elin. Hiding that Elin recently sent an envelope, Mara asks for the lantern below the pier.',
  'Mara hides her knowledge of Elin’s recent envelope and asks Ivo for the lantern. He confirms it is below the pier but warns that the tide is rising.',
  'Mara asks for the lantern while keeping Elin’s recent envelope secret. With the lower steps flooded, she and Ivo wait for the rain to ease.',
  'Mara keeps Elin’s recent envelope secret and asks for the lantern. After waiting out the rain, Ivo unlocks the store room and gives her the lantern with its cracked blue pane.',
  'Mara opens the lantern with her key and finds a hidden note.',
  'Mara’s key reveals a note inside the lantern. In Elin’s handwriting, it says a lit light will tell her that the reader found their way home.',
  'Mara finds Elin’s note inside the lantern. Ivo reads its message about lighting the light, then turns toward the lighthouse.',
  'After Mara unlocks Elin’s note inside the lantern, Ivo reads it and looks toward the lighthouse. The ferry sounds its horn, but neither moves toward the boat.',
  'Mara’s key reveals Elin’s note about lighting the light. Ivo reads it; when the ferry sounds its horn, they stay and carry the lantern up the island road together.',
];
const bookPrefix = [
  'Mara reaches the island pier with a brass key sewn into her coat.',
  'Mara arrives as the last ferry is due at dusk and rough weather gathers.',
  'Mara meets Ivo, the pier keeper, who recognizes her.',
  'Mara returns to the island and tells Ivo she came for the lantern.',
  'Mara returns to the island with a brass key and tells keeper Ivo she came for the lantern. An envelope addressed to the lighthouse lies at the ticket hut as they await the last ferry.',
  'Mara returns for a lantern, carrying a brass key. At the pier, Ivo says the lighthouse has been dark since a storm took his sister Elin.',
  'Mara returns for a lantern and hears Ivo recall the storm that took Elin. She keeps secret that Elin recently sent an envelope from the mainland.',
  'Mara returns with a brass key and asks Ivo for the lantern below the pier, keeping Elin’s recent envelope secret while he recalls losing his sister in a storm.',
  'Mara returns with a brass key and asks Ivo for the lantern, without revealing Elin’s recent envelope. He confirms its location below the pier but warns of the rising tide.',
  'Mara returns for the lantern while hiding her knowledge of Elin’s recent envelope. The rising tide blocks the lower steps, and she and Ivo shelter from the rain.',
  'Mara returns with a brass key, keeping Elin’s recent envelope secret from Ivo. After they wait out the rain, he hands her the lantern she came to collect.',
  'Mara returns for a lantern while keeping Elin’s recent envelope secret from Ivo. Once he gives her the lantern, her brass key opens a hidden catch and reveals a note.',
  'Mara returns with a brass key and obtains the lantern from Ivo. Inside, she finds Elin’s note saying that a lit light will tell her the reader found their way home.',
  'Mara returns for a lantern and uses her key to reveal Elin’s note inside it. Ivo reads its message about lighting the light and turns toward the lighthouse.',
  'Mara returns for the lantern and finds Elin’s note inside it. After Ivo reads its message about lighting the light, the ferry sounds its horn; neither moves toward the boat.',
  'Mara returns with a key and obtains the lantern from Ivo, keeping Elin’s recent envelope secret. The key reveals Elin’s note about lighting the light; they let the ferry call go unanswered and carry the lantern up the island road.',
];
const sceneStart = (position: number) => position <= 5 ? 1 : position <= 11 ? 6 : 12;
const evidencePositions = (start: number, end: number) => Array.from({ length: end - start + 1 }, (_, index) => start + index);
export const sampleSummaries: Summary[] = [];
for (let position = 1; position <= sampleParagraphs.length; position++) {
  const start = sceneStart(position);
  sampleSummaries.push(makeSummary(`sample-p-${position}`, 'paragraph', position, position, paragraphSynopsis[position - 1], [position]));
  sampleSummaries.push(makeSummary(`sample-scene-${start}-${position}`, 'scene', start, position, scenePrefix[position - 1], evidencePositions(start, position)));
  sampleSummaries.push(makeSummary(`sample-chapter-${start}-${position}`, 'chapter', start, position, scenePrefix[position - 1], evidencePositions(start, position)));
  sampleSummaries.push(makeSummary(`sample-book-${position}`, 'book', 1, position, bookPrefix[position - 1], evidencePositions(1, position)));
}

export async function createSampleEpub(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">last-ferry-original-2026</dc:identifier><dc:title>${SAMPLE_TITLE}</dc:title><dc:creator>Marginalia sample</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="chapter1" href="chapter1.xhtml" media-type="application/xhtml+xml"/><item id="chapter2" href="chapter2.xhtml" media-type="application/xhtml+xml"/><item id="chapter3" href="chapter3.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chapter1"/><itemref idref="chapter2"/><itemref idref="chapter3"/></spine></package>`);
  const chapters = [sampleParagraphs.slice(0, 5), sampleParagraphs.slice(5, 11), sampleParagraphs.slice(11)];
  chapters.forEach((paragraphs, index) => zip.file(`OEBPS/chapter${index + 1}.xhtml`, `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter ${index + 1}</title></head><body><h1>Chapter ${index + 1}</h1>${paragraphs.map(p => `<p>${escapeHtml(p)}</p>`).join('\n')}</body></html>`));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
function escapeHtml(value: string): string { return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
