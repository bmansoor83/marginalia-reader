import {readingPointRecaps} from '../reader/recap-prefix';
import {knownThrough,passageWindow,readThrough} from '../reader/knowledge-window';
import type { BookDetail, Claim, ContextSnapshot, Entity, Relationship, Summary, PeoplePlaceCard, Evidence, ReadingHelpRequest } from '../contracts';
import {visualSubject,visualLocationRole} from './visual-assertion';
import {getAppearanceClaims} from './narrative-appearance';
import {preparedSource,knowledgeVersion} from './chapter-workflow-store';
import {builtGraph} from './chapter-graph-projection';
import {buildEditorialUnits} from '../reader/editorial-units';
import {projectPeoplePlaces, projectStoryGraph} from '../reader/story-projection';
export {projectPeoplePlaces, projectStoryGraph} from '../reader/story-projection';
import { getAnalysis, getBook, getBookJob, getChapterReviews, getConnections, getPeoplePlaces, reviewedChapterText } from './storage';
import { visibleAnalysisJob } from './analysis-job-store';

const key = (name: string) => name.trim().toLocaleLowerCase();
const id = (name: string) => key(name).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80);

/** Build all projections after filtering claims. No future records influence names or graph structure. */
export function projectKnowledge(book: BookDetail, cutoff: number): ContextSnapshot {
  const analysis = getAnalysis(book.id);
  const bounded = Math.max(0, Math.min(book.paragraphCount, Math.floor(cutoff)));
  const sharedAppearance = getAppearanceClaims(book).filter(claim=>claim.revision===book.revision&&knownThrough(claim,bounded));
  const candidateClaims = [...analysis.claims,...sharedAppearance].filter(claim => claim.revision===(claim.appearance?book.revision:analysis.revision) && knownThrough(claim,bounded));
  const candidateIds = new Set(candidateClaims.map(claim => claim.id));
  const claims = candidateClaims.filter(claim => (claim.derivedFrom ?? []).every(id => candidateIds.has(id)));
  const chapterReviews = getChapterReviews(book.id, book.revision, bounded, { book, analysis });
  const summaries = analysis.summaries.filter(summary => summary.revision===analysis.revision && summary.end <= bounded && knownThrough(summary,bounded)).map(summary => {
    const review = chapterReviews.find(r => summary.level === 'chapter' && r.start === summary.start && r.end === summary.end && r.baseText === summary.text);
    return review ? { ...summary, text: reviewedChapterText(review) } : summary;
  });
  // Prepared locally from source: no model call, no renumbering, no partial sentence on rewind.
  for (const unit of buildEditorialUnits(book.paragraphs)) {
    if (unit.kind!=='fragment'||unit.end>bounded||summaries.some(s=>s.level==='paragraph'&&s.start===unit.start&&s.end===unit.end)) continue;
    summaries.push({id:'source-fragment:'+unit.start,level:'paragraph',start:unit.start,end:unit.end,text:unit.text,
      availableThrough:unit.end,revision:book.revision,origin:'extract',
      evidence:book.paragraphs.slice(unit.start-1,unit.end).map(p=>({position:p.position,quote:p.text}))});
  }
  if(analysis.readingPointRecaps)summaries.push(...readingPointRecaps(book,summaries,bounded));
  const originalEntries = getPeoplePlaces(book.id, book.revision);
  const prepared=preparedSource(book,bounded);
  const curatedEntries = originalEntries??(prepared.facts.length?[]:undefined);
  if (curatedEntries !== undefined) {
    let peoplePlaces = projectPeoplePlaces(curatedEntries, bounded);
    for(const claim of sharedAppearance){
      const card=peoplePlaces.cards.find(c=>c.id===claim.subjectId);if(card&&!card.facts.some(f=>f.text===claim.text&&f.availableThrough===claim.availableThrough))card.facts.push({entityId:card.id,name:card.name,kind:'person',role:'detail',text:claim.text,availableThrough:claim.availableThrough,evidence:claim.evidence,context:claim.appearance?.context});
    }
    const connections = getConnections(book.id, book.revision);
    const graphProjection = builtGraph(book,bounded,curatedEntries,connections??[],prepared) ?? (connections === undefined ? {} : { storyGraph: projectStoryGraph(connections, peoplePlaces.cards, bounded) });
    if('peoplePlaces' in graphProjection&&graphProjection.peoplePlaces)peoplePlaces=graphProjection.peoplePlaces as {cards:PeoplePlaceCard[]};
    // A collective is inspectable in both views. Its facts come from this already
    // bounded graph, rather than turning a generated description into a person.
    for(const node of graphProjection.storyGraph?.nodes.filter(n=>n.kind==='group')??[]){
      if(peoplePlaces.cards.some(c=>c.id===node.id))continue;
      const history=graphProjection.storyGraph!.edges.flatMap(edge=>edge.history).filter(e=>e.fromId===node.id||e.toId===node.id).sort((a,b)=>a.availableThrough-b.availableThrough);
      peoplePlaces.cards.push({id:node.id,name:node.name,kind:'group',aliases:[],facts:history.map((e,i)=>({entityId:node.id,name:node.name,kind:'group',role:i===0?'introduction':'detail',text:e.text,availableThrough:e.availableThrough,evidence:e.evidence,...(e.context?{context:e.context}:{})}))});
    }
    // Automatic claims can contain a later identity even when their evidence is early.
    // Curated editions ground legacy graph nodes solely in the same revealed facts as cards.
    const entities: Entity[] = peoplePlaces.cards.map(card => ({
      id: card.id, name: card.name, kind: card.kind, introducedAt: card.facts[0].availableThrough,
      claims: [...card.facts.filter(fact=>!sharedAppearance.some(c=>c.subjectId===card.id&&c.text===fact.text&&c.availableThrough===fact.availableThrough)).map((fact, index): Claim => ({
        id: `${card.id}:fact:${index}`, subject: card.name, subjectKind: card.kind,
        predicate: fact.role, object: '', objectKind: null, kind: fact.role === 'scene-location' || fact.role === 'mentioned-place' ? 'location' : 'assertion',
        attribution: 'narrator', visual:fact.visual, text: fact.text, evidence: fact.evidence, availableThrough: fact.availableThrough, revision: book.revision,
      })),...sharedAppearance.filter(claim=>claim.subjectId===card.id),...claims.filter(c=>c.visual&&[card.name,...card.aliases].some(name=>key(name)===key(visualSubject(c)))).map(c=>({...c,subjectId:card.id}))],
    }));
    return { bookId: book.id, knowledgeVersion:knowledgeVersion(book), cutoff: bounded, revision: book.revision, analysisThrough: Math.min(analysis.analysisThrough, bounded),
      entities, relationships: [], summaries, claims: [...entities.flatMap(entity => entity.claims),...claims.filter(c=>c.visual?.category==='world')], job: visibleAnalysisJob(getBookJob(book.id)), chapterReviews, peoplePlaces, ...graphProjection };
  }
  const entityMap = new Map<string, Entity>();
  const candidateRelationships: Relationship[] = [];
  for (const claim of claims) {
    const names: Array<{ name: string; kind: Entity['kind'] | null | undefined }> = [{ name: claim.subject, kind: claim.subjectKind }, ...(!claim.visual||!['appearance','clothing','world'].includes(claim.visual.category)?[{ name: claim.object, kind: claim.objectKind }]:[])];
    for (const { name, kind } of names) {
      if (!name || !kind || !['person', 'place', 'object'].includes(kind)) continue;
      const normalized = key(name);
      const current = entityMap.get(normalized);
      if (current) current.claims.push(claim);
      else entityMap.set(normalized, { id: id(name), name, kind, introducedAt: Math.min(...claim.evidence.map(e => e.position)), claims: [claim] });
    }
    if (!claim.appearance && !claim.visual && (claim.kind === 'attitude' || claim.kind === 'assertion' || claim.kind === 'belief' || claim.kind === 'event')) {
      if (claim.object && claim.subject && key(claim.object) !== key(claim.subject)) candidateRelationships.push({ id: `${claim.id}-edge`, subject: claim.subject, predicate: claim.predicate, object: claim.object, claimId: claim.id, evidence: claim.evidence, availableThrough: claim.availableThrough });
    }
  }
  const knownEntities = new Set([...entityMap.keys()]);
  const relationships = candidateRelationships.filter(edge => knownEntities.has(key(edge.subject)) && knownEntities.has(key(edge.object)));
  const entities=[...entityMap.values()];
  const peoplePlaces={cards:entities.map((entity):PeoplePlaceCard=>({id:entity.id,name:entity.name,kind:entity.kind,aliases:[],facts:entity.claims.map((claim,index)=>({entityId:entity.id,name:entity.name,kind:entity.kind,role:claim.visual?.category==='setting'&&key(visualSubject(claim))===key(entity.name)?visualLocationRole(claim)??'mentioned-place':entity.kind==='place'&&index===0?'mentioned-place':index===0?'introduction':'detail',text:claim.text,visual:key(visualSubject(claim))===key(entity.name)?claim.visual:undefined,context:claim.visual?.context,availableThrough:claim.availableThrough,evidence:claim.evidence}))}))};
  return { bookId: book.id, knowledgeVersion:knowledgeVersion(book), cutoff: bounded, revision: analysis.revision, analysisThrough: Math.min(analysis.analysisThrough, bounded), entities, relationships, summaries, claims, ...(entities.length?{peoplePlaces}:{}), job: visibleAnalysisJob(getBookJob(book.id)), chapterReviews, ...builtGraph(book,bounded,[],[],prepared) };
}

export function projectReviewedSummary(bookId: string, summary: Summary | null, cutoff: number): Summary | null {
  if (!summary || summary.level !== 'chapter') return summary;
  const review = getChapterReviews(bookId, summary.revision, cutoff).find(r => r.start === summary.start && r.end === summary.end && r.baseText === summary.text);
  return review ? { ...summary, text: reviewedChapterText(review) } : summary;
}

export function getContext(bookId: string, cutoff: number): ContextSnapshot | null {
  const book = getBook(bookId);
  return book ? projectKnowledge(book, cutoff) : null;
}

// External requests can rewind freely but cannot use a query string to pass the saved read mark.
export function getReaderContext(bookId:string,requested:number):ContextSnapshot|null {
  const book=getBook(bookId);
  return book?projectKnowledge(book,readThrough(book,requested)):null;
}

export function getEligibleRange(book: BookDetail, start: number, end: number, cutoff: number): BookDetail['paragraphs'] {
  const low = Math.max(1, Math.floor(start));
  const high = Math.min(book.paragraphCount, Math.floor(end), Math.floor(cutoff));
  return high < low ? [] : book.paragraphs.filter(p => p.position >= low && p.position <= high);
}

export function isClaimSupported(claim: Claim, paragraphText: string, position: number): boolean {
  return claim.evidence.length > 0 && claim.evidence.every(e => e.position === position && e.quote.trim().length > 0 && paragraphText.includes(e.quote));
}

export function boundedSummaries(summaries: Summary[], level: Summary['level'], start: number, end: number, cutoff: number, revision: number): Summary | null {
  return summaries.find(s => s.level === level && s.start === start && s.end === end && s.availableThrough <= end && end <= cutoff && s.revision === revision && s.evidence.length > 0 && s.evidence.every(e => e.position >= start && e.position <= s.availableThrough)) ?? null;
}

/** Gather only knowledge released for this action. In particular a lead-in
 * cannot see an identity introduced by the target paragraph, even if it has
 * older supporting passages. The full scene recap can reach past nearby. */
export function readingKnowledge(book:BookDetail, request:ReadingHelpRequest) {
  const window=passageWindow(book,request);
  const {through,start,scene,end}=window;
  const snapshot=projectKnowledge(book,through);
  const exact=(e:Evidence)=>e.position>0 && e.position<=through && !!e.quote.trim() && !!book.paragraphs[e.position-1]?.text.includes(e.quote);
  const summary=(level:'scene'|'paragraph',first:number,last:number)=>{
    const value=boundedSummaries(snapshot.summaries,level,first,last,through,book.revision);
    return value && value.evidence.every(exact) ? value : null;
  };
  const claims=snapshot.claims.filter(c=>c.revision===book.revision && knownThrough(c,through) &&
    c.evidence.every(exact) && c.evidence.some(e=>e.position>=start));
  return {end,hasMarkedPassage:!!window.point,sameScene:window.sameScene,nearby:window.nearby,
    selectedParagraph:request.action==='explain'?window.point:undefined,claims,exact,paragraphSummary:(p:number)=>summary('paragraph',p,p),
    recap:request.action==='recap' && scene && window.sameScene ? summary('scene',scene.start,end) : null};
}
