/** Shared wire contract. Source positions are one-based paragraph ordinals in an immutable edition. */
export type ZoomLevel = 'text' | 'paragraph' | 'scene' | 'chapter' | 'book';
export type SummaryLevel = Exclude<ZoomLevel, 'text'>;
export interface Paragraph { id: string; position: number; chapterId: string; sceneId: string; href: string; text: string; html: string }
export interface Chapter { sourceNumber?: number; id: string; title: string; href: string; start: number; end: number }
export interface Scene { id: string; chapterId: string; start: number; end: number }
export interface BookPage { id: string; label: string; start: number; end: number }
export interface ReaderPreferences { font: 'serif' | 'sans'; size: number; theme: 'system' | 'paper' | 'sepia' | 'night'; margins: boolean; context: boolean; layered: boolean; animate: boolean }
export interface ReaderProgress { position: number; cutoff: number; zoom: ZoomLevel; cfi?: string }
export interface BookSummary { id: string; title: string; author: string; paragraphCount: number; chapterCount: number; createdAt: string; analysisThrough: number; revision: number; isSample: boolean }
export interface BookDetail extends BookSummary { preparedOnly?: boolean; storyAidsRange?: { start: number; end: number; revision: number }; chapters: Chapter[]; scenes: Scene[]; paragraphs: Paragraph[]; pages: BookPage[]; progress: ReaderProgress; preferences: ReaderPreferences; epubUrl: string }
export interface Evidence { position: number; quote: string }
export type EntityKind = 'person' | 'group' | 'place' | 'object' | 'animal';
export interface PeoplePlaceFact { entityId: string; kind: EntityKind; name: string; visual?:VisualAssertion|null; role: 'introduction' | 'detail' | 'alias' | 'alternate-name' | 'scene-location' | 'mentioned-place' | 'scene-exit'; text: string; availableThrough: number; evidence: Evidence[]; context?: NarrativeContext }
export interface PeoplePlaceCard { id: string; kind: EntityKind; name: string; aliases: string[]; facts: PeoplePlaceFact[] }
export type StoryTime = 'current' | 'earlier' | 'habitual' | 'future' | 'timeless' | 'unknown';
export interface NarrativeContext { time: StoryTime; aboutTime: StoryTime | null; mode: 'narrated' | 'recollection' | 'reported' | 'plan' | 'hypothetical' | 'dream' | 'unknown' }
export interface GraphEventAnnotation { eventKey: string; fromId: string; toId: string; context?: NarrativeContext; availableThrough: number; sourceThrough: number; evidence: Evidence[] }
export interface GraphParticipantKind { entityId: string; kind: EntityKind; availableThrough: number; sourceThrough: number; evidence: Evidence[] }
export interface ConnectionEvent { id?:string; fromId: string; toId: string; label: string; text: string; availableThrough: number; evidence: Evidence[]; context?: NarrativeContext }
export interface StoryGraph { nodes: { id: string; name: string; kind: PeoplePlaceCard['kind'] }[]; edges: { id: string; a: string; b: string; history: ConnectionEvent[] }[] }
export interface ChapterFinding { id: string; version: 'draft' | 'suggestion'; kind: 'correction' | 'detail' | 'false-alarm'; issue: string; assessment: string; reviewedText: string; evidence: Evidence[]; edit?: { from: string; to: string }; decision: 'pending' | 'accepted' | 'dismissed' }
export interface ChapterReview { chapterId: string; start: number; end: number; baseText: string; findings: ChapterFinding[] }
/** Reviewed source semantics; visual projection does not create narrative truth. */
export interface VisualAssertion { category:'appearance'|'clothing'|'place'|'room'|'thing'|'world'|'setting'; slot:string; value:string; parent:string|null; continuity:'persistent'|'scene'; context:NarrativeContext }
export interface Claim { id: string; subjectId?:string; appearance?:AppearanceAssertion; visual?:VisualAssertion|null; subject: string; predicate: string; object: string; subjectKind?: EntityKind | null; objectKind?: EntityKind | null; kind: 'assertion' | 'belief' | 'event' | 'location' | 'feeling' | 'attitude' | 'tone'; attribution: string; text: string; evidence: Evidence[]; availableThrough: number; revision: number; derivedFrom?: string[] }
export interface Entity { id: string; name: string; kind: EntityKind; introducedAt: number; claims: Claim[] }
export interface Summary { id: string; level: SummaryLevel; start: number; end: number; text: string; evidence: Evidence[]; availableThrough: number; revision: number; origin: 'sample' | 'model' | 'extract' }
export interface Relationship { id: string; subject: string; predicate: string; object: string; claimId: string; evidence: Evidence[]; availableThrough: number }
export interface AnalysisJob { resumeAvailable?: boolean; recoveryRequired?: boolean; summaryMode?: 'separate'; id: string; bookId: string; target: number; completedThrough: number; status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'; error?: string; revision: number; createdAt: string; updatedAt: string }
export interface ContextSnapshot { bookId: string; cutoff: number; revision: number; analysisThrough: number; entities: Entity[]; relationships: Relationship[]; summaries: Summary[]; claims: Claim[]; job: AnalysisJob | null; chapterReviews?: ChapterReview[]; peoplePlaces?: { cards: PeoplePlaceCard[] }; storyGraph?: StoryGraph; graphCards?: PeoplePlaceCard[]; knowledgeVersion?:number; graphReplay?: {edits?:KnowledgeEdit[];strictMentions?:boolean;events:ConnectionEvent[];facts:PeoplePlaceFact[];identityFrom:number;identities?:{fromId:string;toId:string;availableThrough:number;sourceThrough:number;evidence:Evidence[]}[];annotations?:GraphEventAnnotation[];participantKinds?:GraphParticipantKind[]} }
export interface ProviderStatus { configured: boolean; model: string; provider: 'openai'; sampleAvailable: boolean }
export const DEFAULT_PREFERENCES: ReaderPreferences = { font: 'serif', size: 20, theme: 'system', margins: true, context: false, layered: true, animate: true };
export const DEFAULT_PROGRESS: ReaderProgress = { position: 1, cutoff: 0, zoom: 'text' };

export interface GraphBuildStatus {chapterId:string;state:'running'|'failed'|'complete'|'paused';done:number;total:number;usd:number;unpriced:number;message?:string;phase?:string;pending?:number}

export type IllustrationSubject = 'person' | 'thing' | 'place' | 'scene';
export interface IllustrationReference { id: string; subject: IllustrationSubject; label: string; sourceIllustrationId: string; profileDependencies?: VisualProfileDependency[]; entityId?: string; availableThrough: number; createdAt: string }
export interface PageIllustration { appearanceSources?:{label:string;position:number}[]; scenePeople?:string[]; usedReferenceLabels?:string[]; flaggedDetails?: string[]; id: string; bookId: string; pageId: string; revision: number; sourceStart: number; sourceEnd: number; availableThrough: number; caption: string; altText: string; evidence: Evidence[]; assetUrl: string; createdAt: string; model: string; reviewStatus: 'unreviewed'; styleVersion: string; briefVersion: string; subject?: IllustrationSubject; entityId?: string; referenceIds?: string[]; profileDependencies?: VisualProfileDependency[] }
export interface IllustrationJob { id: string; pageId: string; status: 'queued' | 'running' | 'succeeded' | 'failed'; createdAt: string; updatedAt: string; availableThrough?: number; error?: string; provider?: 'openai'; model?: string; usage?: unknown; costUsd: null }
export interface IllustrationResponse { readerHiddenImages?: {id:string; createdAt:string}[]; configured: boolean; provider: 'openai'; model: string; illustration: PageIllustration | null; job?: IllustrationJob; hidden: boolean; references?: IllustrationReference[]; illustrations?: PageIllustration[]; appliedProfiles?: VisualProfile[]; automaticReferenceIds?: string[]; eligibleReferenceIds?: string[] }

export type VisualProfileKind = 'world' | 'person' | 'place' | 'room' | 'thing';
export interface VisualProfileDetail { scope?:'identity'|'context'; claimId?:string; id:string; text:string; origin:'reader-fact'|'source'|'artistic-choice'; availableThrough:number; validFrom:number; validUntil?:number; evidence:Evidence[] }
export interface VisualProfile { automatic?:boolean; id:string; bookId:string; revision:number; kind:VisualProfileKind; label:string; entityId?:string; parentId?:string; availableThrough:number; approved:boolean; version:number; details:VisualProfileDetail[]; createdAt:string; updatedAt:string }
export interface VisualProfileDependency { automatic?:boolean; fingerprint?:string; referenceFingerprint?:string; at?:number; kind?:VisualProfileKind; entityId?:string; id:string; version:number; detailIds:string[]; availableThrough:number }

/** Depiction permissions never change the narrative claim's availability. */
export type AppearanceTrait = 'eye-color' | 'hair-color' | 'hair-texture' | 'skin-tone';
export interface AppearanceAssertion { entityId:string; trait:AppearanceTrait; value:string; context:NarrativeContext }
export interface DepictionPermission { id:string; claimId:string; entityId:string; trait:AppearanceTrait; value:string; disclosedAt:number; permittedFrom:number; risk:'low'|'restricted'|'uncertain'; reason:string; assessmentThrough:number; policyVersion:string }
export interface DepictionDependency { permissionId:string; fingerprint:string }

/** Reader amendments are revealed at the reading boundary where they were made. */
export interface KnowledgeEdit { id:string; availableThrough:number; kind:'merge'|'entity'|'event'|'split'|'decision'; entityId?:string; targetId?:string; name?:string; entityKind?:EntityKind; eventKey?:string; fromId?:string; toId?:string; label?:string; text?:string; context?:NarrativeContext; hidden?:boolean; findingId?:string; accept?:boolean }
export interface KnowledgeFinding { id:string; chapterId:string; availableThrough:number; title:string; evidence:Evidence[]; proposal: {facts:PeoplePlaceFact[];events:ConnectionEvent[]}; verdict:'supported'|'unclear'|'contradicted'; decision:'pending'|'accepted'|'dismissed' }

/** UTF-16 offsets into the normalized, immutable paragraph. No client-supplied prose. */
export type PassageOffsets = { start: number; end: number };
export type ReadingHelpRequest = {
  action: 'explain' | 'recap' | 'lead';
  position: number; cutoff: number; revision: number; knowledgeVersion: number;
  selection?: PassageOffsets;
};
export type ReadingHelpAnswer = {
  text: string; selection?: string; evidence: Evidence[];
};
