import JSZip from 'jszip';
import type { Summary } from '../contracts';

export const HIERARCHY_SAMPLE_TITLE = 'The Map of Quiet Tides';
export const hierarchyChapters = [
  {
    title: 'The Blue Line', scenes: [
      [
        'Surveyor Nadiya was summoned to the municipal archive before sunrise. A clerk laid a blue map across the table and asked her to find a lane that had vanished from the city plan.',
        'A silver pencil line crossed the map from the western gate to the harbor. The archive ledger called it Lantern Lane, though no street with that name appeared in the current register.',
        'The clerk said three survey teams had searched the route and found only walls. Nadiya studied the old paper, where the line dipped beneath a drawing of the clock shop.',
        'She packed her compass, measuring cord, and a lantern. At the western gate, rainwater traced a narrow channel between the stones, turning east exactly where the silver line began.',
      ],
      [
        'The clock shop stood between a bakery and a school garden. Its windows were dark, but a gray door opened when Nadiya knocked with the brass end of her measuring staff.',
        'Orin, the clockmaker, said the shop had been closed since his mother left for the coast. He recognized the old map and admitted that a tiled corridor crossed beneath his workroom.',
        'A leaf-shaped key hung from a nail beside the clocks. Orin had kept it because his mother once told him it belonged to the city, though she never explained which door it opened.',
        'Together they moved a cabinet and uncovered a tiled threshold. Nadiya measured the passage, then found nine paces missing between its length and the distance written on the archive map.',
      ],
      [
        'A boy named Sami was waiting in the school garden with a red kite. He had seen a square iron hatch beneath the fountain and offered to show them before the rain returned.',
        'The hatch had no ordinary keyhole. Orin pressed the leaf-shaped key into a shallow impression, and the cover shifted enough for Nadiya to lift it with her staff.',
        'Stone steps descended below the fountain. Nadiya counted twelve before they reached a dry landing, where an arrow painted in blue pointed toward the harbor.',
        'On the landing, the old map showed a small room labeled Bell Room. Nadiya copied the mark into her field book and asked the others to wait while she checked the lower passage.',
      ],
    ],
  },
  {
    title: 'The Rising Mark', scenes: [
      [
        'At the harbor archive, Nadiya found tide tables older than the clock shop. Their handwritten margins named Lantern Lane and recorded water heights beside each winter storm.',
        'Orin recognized his mother’s careful numerals in the margins. He did not know why she had kept the tide tables, but he remembered her checking the harbor gauge every spring.',
        'The latest table showed the water would reach the old brass mark before dusk. Sami pointed to the open channel below the fountain and asked whether the rising tide could flood it.',
        'Nadiya compared the map with the gauge readings. The underground route seemed to carry water away from the lower streets, but one section near the Bell Room was still unexplored.',
      ],
      [
        'They returned through the clock shop and followed the passage past the dry landing. A thin stream ran in the floor grooves, whispering toward a locked wooden door.',
        'The door opened onto a stone chamber with three high windows. Dust covered the table, except for a clean circle where a bell-shaped instrument had recently been moved.',
        'Nadiya found a brass scale fixed beside the eastern wall. Its pointer trembled with each change in the harbor water, and a faded line marked the safe level.',
        'The stream rose over that line while they watched. Orin said his mother had called the room the city’s quiet clock, a phrase he once thought was only a family joke.',
      ],
      [
        'Beyond the chamber, the passage divided around a block of old masonry. Nadiya measured both branches and found that the eastern one ended beneath the breakwater.',
        'Sami noticed a thread caught on the stone. It was blue, like the kite string wrapped around his wrist, and led to a small ring set just above the water.',
        'Orin tied the thread to Nadiya’s measuring cord and drew out a folded note. The paper listed three gate positions, each beside a tide height from the archive tables.',
        'The last gate position matched the brass scale. Nadiya marked it as a possible control point, then waited for daylight before deciding whether to move anything.',
      ],
    ],
  },
  {
    title: 'The Bell Room', scenes: [
      [
        'The next morning, the harbor water stood below the old brass mark. Nadiya led Orin and Sami through the eastern branch with a fresh lantern and a coil of rope.',
        'They climbed a narrow stair and emerged inside the breakwater tower. A small bell hung above a wooden lever, its bronze surface polished where many hands had touched it.',
        'Nadiya compared the lever positions with the note. The middle notch matched the current tide, while the lowest notch would open a channel toward the western gate.',
        'Orin recognized the bell’s maker mark as his mother’s family sign. He asked Nadiya to record the discovery before anyone touched the mechanism.',
      ],
      [
        'Rain returned as they measured the tower. Water crept through the lower stair, and the bell rope dragged across the stone floor with each gust.',
        'Sami held the lantern while Nadiya checked the rope for damage. A knot near the lever had been tied recently, but there was no name or date beside it.',
        'Orin proposed lowering the lever to the marked notch. Nadiya refused until they could compare the channel readings and be sure the change would not flood the market.',
        'They used the old table to calculate the expected flow. The numbers suggested a small release would reduce water near the fountain, though the result remained uncertain.',
      ],
      [
        'Back at the archive, the clerk found a second map tucked behind the tide tables. It showed the same route, but the Bell Room was labeled “listening chamber.”',
        'Nadiya laid both maps side by side. The older drawing showed one channel; the newer one included a second branch that could send water toward the garden cistern.',
        'The clerk said the council had never approved such a change. Orin replied that his mother believed the route had been built to share floodwater, not hide it.',
        'Nadiya copied the measurements and marked every uncertain connection. She would ask the council to inspect the chamber before deciding how the gates should be set.',
      ],
    ],
  },
  {
    title: 'A City Remembers', scenes: [
      [
        'The council met in the old market hall while rain tapped at its glass roof. Nadiya presented the maps, tide readings, and her measured route through Lantern Lane.',
        'Several members worried that opening the channel might damage the school garden. Sami described the fountain hatch, while Orin showed the key his mother had left behind.',
        'The archive clerk read the recorded water heights aloud. They matched Nadiya’s gauge, but none of the records explained who had tied the fresh knot in the tower.',
        'The council agreed to inspect the gates with Nadiya before changing them. They asked her to keep the route closed until the tide began to fall.',
      ],
      [
        'At the tower, Nadiya checked each mark while Orin held the rope. The middle notch was worn smooth, and a faint scratch showed where the lever had once rested lower.',
        'Sami spotted a drain grate beneath the western stair. Leaves covered it, blocking the water that should have flowed back toward the fountain.',
        'The council workers cleared the grate with long hooks. Water moved through the channel, but the brass scale barely shifted until the tide began to turn.',
        'Nadiya asked everyone to wait. The waterline fell a finger’s width, then another, matching the archive table more closely than the old wall gauge.',
      ],
      [
        'With the channel open, the council returned to the market hall. Nadiya drew a new map that showed both branches and labeled the uncertain passage beneath the garden.',
        'Orin placed his mother’s key beside the map. He said it should remain with the archive, where anyone could learn what it opened and how the gates worked.',
        'Sami hung the red kite from the fountain rail. Its tail fluttered above the hatch, a bright marker for the entrance to Lantern Lane.',
        'The rain stopped before evening. Nadiya checked the harbor mark once more, then wrote the final measurement beside the route and signed her field book.',
      ],
    ],
  },
] as const;

export const hierarchyParagraphs = hierarchyChapters.flatMap(chapter => chapter.scenes.flatMap(scene => [...scene]));
const paragraphBriefs = [
  'Nadiya is asked to find a missing lane.', 'An old map names Lantern Lane.', 'The route disappears beneath the clock shop.', 'Rainwater follows the mapped direction.',
  'A gray door opens at the clock shop.', 'Orin confirms a hidden corridor.', 'Orin has his mother’s leaf-shaped key.', 'The corridor is nine paces short.',
  'Sami offers to show them a hatch.', 'The key moves the fountain hatch.', 'Twelve steps reach a dry landing.', 'A map marks a Bell Room below.',
  'Old tide tables record the lane.', 'Orin recognizes his mother’s writing.', 'The tide may flood the passage.', 'The route appears to drain lower streets.',
  'A stream leads to a wooden door.', 'A clean circle marks where an instrument was moved.', 'A brass scale tracks harbor water.', 'The stream rises past the safe mark.',
  'The passage divides beneath the breakwater.', 'Blue thread leads to a hidden ring.', 'A note lists three gate positions.', 'The final mark matches the brass scale.',
  'The group returns with rope and lantern.', 'A stair leads into the breakwater tower.', 'The lever marks different tide positions.', 'Orin identifies his family mark on the bell.',
  'Rain sends water up the tower stair.', 'A recently tied knot has no signature.', 'Nadiya delays changing the lever.', 'A small release might lower water near the fountain.',
  'The archive reveals a second map.', 'A second branch leads toward a cistern.', 'Orin says his mother saw a flood route.', 'Nadiya records the uncertain connections.',
  'Nadiya presents her measurements to the council.', 'Council members worry about the garden.', 'The archive readings match Nadiya’s gauge.', 'The council waits for the falling tide.',
  'A scratch marks an earlier, lower lever position.', 'Leaves block the western drain grate.', 'Workers clear the grate.', 'The falling water matches old records.',
  'Nadiya draws both branches on a new map.', 'Orin leaves his mother’s key with the archive.', 'Sami marks the hatch with his kite.', 'Nadiya signs the final harbor measurement.',
];
const sceneSynopses = [
  'The archive sends Nadiya to trace Lantern Lane, a route missing from the city plan. An old map and rainwater lead her toward a passage beneath the clock shop.',
  'Clockmaker Orin reveals a tiled corridor under his shop and a leaf-shaped key left by his mother. Nadiya measures the passage and finds it nine paces shorter than the map.',
  'Sami shows Nadiya and Orin the fountain hatch, which the key opens. They descend to a landing, where the map identifies a Bell Room farther along the route.',
  'At the harbor archive, tide tables connect Lantern Lane to changing water levels. Orin recognizes his mother’s handwriting, and the group considers whether the rising tide could flood the route.',
  'The group follows a stream to a stone chamber where a moved instrument and brass scale suggest recent activity. The water climbs past the scale’s safe mark.',
  'A branch beneath the breakwater leads to a hidden ring, where Orin retrieves a note listing gate positions. Its last mark matches the brass scale, but Nadiya waits before acting.',
  'Nadiya, Orin, and Sami inspect the breakwater tower and find a bell beside a tide lever. Orin recognizes his mother’s family mark on the bell.',
  'As rain raises water in the tower, the group finds a recently tied, unsigned knot. Nadiya delays changing the lever while old readings suggest a small release might help.',
  'A second map adds a branch toward the garden cistern. Orin explains his mother’s flood-sharing theory, and Nadiya records what still needs council review.',
  'Nadiya presents the route and readings to the council, whose members worry about the school garden. Historical water records match her gauge, so they agree to inspect the gates at falling tide.',
  'The inspection finds a scratch below the worn middle notch and a leaf-blocked western drain. Workers clear it, and the falling water begins to match the archive table.',
  'Nadiya maps both branches and marks the uncertain passage. Orin leaves the key with the archive, Sami marks the hatch with his kite, and Nadiya signs her final reading.',
];
const chapterSynopses = [
  'Nadiya traces the vanished Lantern Lane from the western gate to the clock shop. With Orin’s key and Sami’s help, they open the fountain hatch and reach a landing, where the map points toward a Bell Room.',
  'Tide tables and a brass scale reveal that Lantern Lane carries changing harbor water. A note recovered beneath the breakwater lists gate positions, but Nadiya waits for more evidence before changing anything.',
  'The group finds a bell and lever in the breakwater tower, then discovers a fresh knot and a second map branch toward the garden cistern. Nadiya documents her measurements and plans to ask the council to inspect the chamber.',
  'The council inspects the gates, clears a blocked drain, and watches the water fall in line with the archive tables. Nadiya completes the route map, Orin leaves the key in the archive, and the survey is signed.',
];
const bookSynopsis = 'Surveyor Nadiya follows an erased map route called Lantern Lane with clockmaker Orin and Sami. Their search uncovers a tide-linked channel, an old bell and gate system, and evidence that the route may help manage floodwater. After recording uncertainties and consulting the council, they clear a blocked drain, document both branches, and leave the key and map in public care.';

function partialScene(start: number, end: number): string {
  if (end === start + 3) return sceneSynopses[Math.floor((start - 1) / 4)];
  return paragraphBriefs.slice(start - 1, end).join(' ');
}
function partialChapter(end: number): string {
  const start = chapterStart(end);
  if (end === start + 11) return chapterSynopses[Math.floor((start - 1) / 12)];
  const parts: string[] = [];
  for (let scene = start; scene <= end; scene += 4) {
    const sceneEnd = Math.min(end, scene + 3);
    parts.push(partialScene(scene, sceneEnd));
  }
  return parts.join(' ');
}
function partialBook(end: number): string {
  if (end === hierarchyParagraphs.length) return bookSynopsis;
  const parts: string[] = [];
  for (let chapter = 1; chapter <= end; chapter += 12) {
    const chapterEnd = Math.min(end, chapter + 11);
    parts.push(partialChapter(chapterEnd));
  }
  return parts.join(' ');
}

const evidence = (position: number) => ({ position, quote: hierarchyParagraphs[position - 1] });
const rangeEvidence = (start: number, end: number) => Array.from({ length: end - start + 1 }, (_, i) => evidence(start + i));
const summary = (id: string, level: Summary['level'], start: number, end: number, text: string): Summary => ({ id, level, start, end, text, evidence: rangeEvidence(start, end), availableThrough: end, revision: 0, origin: 'sample' });
const chapterStart = (position: number) => Math.floor((position - 1) / 12) * 12 + 1;
const sceneStart = (position: number) => Math.floor((position - 1) / 4) * 4 + 1;
export const hierarchySampleFixture = { title: HIERARCHY_SAMPLE_TITLE, paragraphs: hierarchyParagraphs, paragraphBriefs, summaries: [] as Summary[] };
for (let position = 1; position <= hierarchyParagraphs.length; position++) {
  const scene = sceneStart(position);
  const chapter = chapterStart(position);
  hierarchySampleFixture.summaries.push(summary(`hierarchy-p-${position}`, 'paragraph', position, position, paragraphBriefs[position - 1]));
  hierarchySampleFixture.summaries.push(summary(`hierarchy-scene-${scene}-${position}`, 'scene', scene, position, partialScene(scene, position)));
  hierarchySampleFixture.summaries.push(summary(`hierarchy-chapter-${chapter}-${position}`, 'chapter', chapter, position, partialChapter(position)));
  hierarchySampleFixture.summaries.push(summary(`hierarchy-book-${position}`, 'book', 1, position, partialBook(position)));
}

export async function createHierarchySampleEpub(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const items = hierarchyChapters.map((_, i) => `<item id="chapter${i + 1}" href="chapter${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const spine = hierarchyChapters.map((_, i) => `<itemref idref="chapter${i + 1}"/>`).join('');
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">map-of-quiet-tides-original-2026</dc:identifier><dc:title>${HIERARCHY_SAMPLE_TITLE}</dc:title><dc:creator>Marginalia sample</dc:creator><dc:language>en</dc:language></metadata><manifest>${items}</manifest><spine>${spine}</spine></package>`);
  hierarchyChapters.forEach((chapter, chapterIndex) => {
    const body = chapter.scenes.map((scene, sceneIndex) => `${sceneIndex ? '<hr class="scene-break"/>' : ''}${scene.map(text => `<p>${escapeHtml(text)}</p>`).join('')}`).join('\n');
    zip.file(`OEBPS/chapter${chapterIndex + 1}.xhtml`, `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escapeHtml(chapter.title)}</title></head><body><h1>${escapeHtml(chapter.title)}</h1>${body}</body></html>`);
  });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

/** Install the bundled demo without changing reader state when it already exists. */
export async function installHierarchySample(epubBytes?: Uint8Array): Promise<{ bookId: string; created: boolean; analysisUpdated: boolean }> {
  const [{ importEpub }, storage] = await Promise.all([
    import('./epub'),
    import('./storage'),
  ]);
  const existing = storage.listBooks().find(book => book.isSample && book.title === HIERARCHY_SAMPLE_TITLE);
  let bookId: string;
  let created = false;
  const matchesFixture = (book: import('../contracts').BookDetail) => book.isSample && book.revision === 0 && book.paragraphCount === hierarchySampleFixture.paragraphs.length && book.paragraphs.every((paragraph, index) => paragraph.position === index + 1 && paragraph.text.trim() === hierarchySampleFixture.paragraphs[index].trim());
  if (existing) {
    bookId = existing.id;
  } else {
    const { book, sanitizedEpub } = await importEpub(epubBytes ?? await createHierarchySampleEpub(), { isSample: true, titleOverride: HIERARCHY_SAMPLE_TITLE });
    if (!matchesFixture(book)) throw new Error('Bundled hierarchy EPUB does not match its prepared source fixture');
    storage.saveBook(book, sanitizedEpub);
    const saved = storage.listBooks().find(item => item.isSample && item.title === HIERARCHY_SAMPLE_TITLE);
    if (!saved) throw new Error('Could not save hierarchy sample');
    bookId = saved.id;
    created = true;
    storage.updateReader(bookId, { progress: { position: 1, cutoff: book.paragraphCount, zoom: 'book' } });
  }

  const detail = storage.getBook(bookId);
  if (!detail) throw new Error('Hierarchy sample disappeared during installation');
  if (!matchesFixture(detail)) throw new Error('A sample with this title has changed source text or revision; refusing to attach prepared analysis');
  const current = storage.getAnalysis(bookId);
  const fixtureIds = new Set(hierarchySampleFixture.summaries.map(summary => summary.id));
  const currentFixture = new Map(current.summaries.filter(summary => fixtureIds.has(summary.id)).map(summary => [summary.id, summary]));
  const fixtureChanged = hierarchySampleFixture.summaries.some(summary => JSON.stringify(currentFixture.get(summary.id)) !== JSON.stringify(summary));
  const analysisUpdated = current.analysisThrough < detail.paragraphCount || fixtureChanged || current.revision !== detail.revision;
  if (analysisUpdated) {
    storage.saveAnalysis(bookId, {
      claims: current.claims,
      summaries: [...current.summaries.filter(summary => !fixtureIds.has(summary.id)), ...hierarchySampleFixture.summaries],
      analysisThrough: detail.paragraphCount,
      revision: detail.revision,
    });
  }
  return { bookId, created, analysisUpdated };
}

function escapeHtml(value: string) { return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
