import type { Claim, Evidence, Paragraph, SummaryLevel } from '../contracts';
import { z } from 'zod';
import {visualAssertionSchema,visualExtractionInstructions} from './visual-assertion';

const DEFAULT_MODEL = 'gpt-4.1-mini';
const MAX_RETRIES = 2;
const REQUEST_TIMEOUT_MS = 45_000;
export const MAX_ANALYSIS_PARAGRAPH_CHARS = 12_000;
export const MAX_REQUEST_INPUT_CHARS = 60_000;

export type Candidate = {
  visual?:Claim['visual']; subject: string; predicate: string; object: string; kind: Claim['kind'];
  attribution: string; text: string; evidence: Evidence[];
  subjectKind?: 'person' | 'place' | 'object' | null; objectKind?: 'person' | 'place' | 'object' | null;
};
export type SupportDecision = { index: number; verdict: 'supported' | 'contradicted' | 'unclear'; reason: string };
export interface AnalysisProvider {
  readonly model: string;
  extract(paragraph: Paragraph, priorClaims: Claim[], contextParagraphs: Paragraph[], signal?: AbortSignal): Promise<Candidate[]>;
  review(paragraph: Paragraph, candidates: Candidate[], priorClaims: Claim[], contextParagraphs: Paragraph[], signal?: AbortSignal): Promise<SupportDecision[]>;
  summarize(level: SummaryLevel, paragraphs: Paragraph[], claims: Claim[], signal?: AbortSignal): Promise<string>;
  reviewSummary(text: string, paragraphs: Paragraph[], signal?: AbortSignal): Promise<boolean>;
}

export class ProviderUnavailableError extends Error {
  constructor() { super('Analysis is unavailable until an OpenAI API key is configured. Set OPENAI_API_KEY and restart the app.'); }
}

export function providerStatus() {
  return { configured: Boolean(process.env.OPENAI_API_KEY?.trim()), model: process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL, provider: 'openai' as const };
}

function schemaFormat(name: string, schema: unknown) {
  return { type: 'json_schema', name, strict: true, schema };
}

const { $schema: visualSchemaVersion, ...visualJSONSchema }=z.toJSONSchema(visualAssertionSchema.nullable(),{target:'draft-7'});
void visualSchemaVersion;
const candidateSchema = {
  type: 'object', additionalProperties: false, required: ['claims'], properties: {
    claims: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['subject', 'subjectKind', 'predicate', 'object', 'objectKind', 'kind', 'attribution', 'text', 'evidence', 'visual'], properties: {
        visual: visualJSONSchema,
        subject: { type: 'string' }, subjectKind: { type: ['string', 'null'], enum: ['person', 'place', 'object', null] }, predicate: { type: 'string' }, object: { type: 'string' }, objectKind: { type: ['string', 'null'], enum: ['person', 'place', 'object', null] },
        kind: { type: 'string', enum: ['assertion', 'belief', 'event', 'location', 'feeling', 'attitude', 'tone'] },
        attribution: { type: 'string' }, text: { type: 'string' },
        evidence: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['position', 'quote'], properties: { position: { type: 'integer' }, quote: { type: 'string' } } } }
      } }
    }
  }
};
const reviewSchema = { type: 'object', additionalProperties: false, required: ['decisions'], properties: { decisions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['index', 'verdict', 'reason'], properties: { index: { type: 'integer' }, verdict: { type: 'string', enum: ['supported', 'contradicted', 'unclear'] }, reason: { type: 'string' } } } } } };
const summaryReviewSchema = { type: 'object', additionalProperties: false, required: ['supported'], properties: { supported: { type: 'boolean' } } };
const summarySchema = { type: 'object', additionalProperties: false, required: ['summary'], properties: { summary: { type: 'string' } } };
const candidateOutput = z.object({ claims: z.array(z.object({ visual:visualAssertionSchema.nullable().optional(), subject: z.string(), subjectKind: z.enum(['person', 'place', 'object']).nullable(), predicate: z.string(), object: z.string(), objectKind: z.enum(['person', 'place', 'object']).nullable(), kind: z.enum(['assertion', 'belief', 'event', 'location', 'feeling', 'attitude', 'tone']), attribution: z.string(), text: z.string(), evidence: z.array(z.object({ position: z.number().int().positive(), quote: z.string() }).strict()) }).strict()) }).strict();
const reviewOutput = z.object({ decisions: z.array(z.object({ index: z.number().int().nonnegative(), verdict: z.enum(['supported', 'contradicted', 'unclear']), reason: z.string() }).strict()) }).strict();
const summaryReviewOutput = z.object({ supported: z.boolean() }).strict();
const summaryOutput = z.object({ summary: z.string() }).strict();
const contextInput = (paragraphs: Paragraph[]) => paragraphs.slice(-3).map(p => ({ position: p.position, text: p.text.slice(0, 1_500) }));
const priorInput = (claims: Claim[]) => claims.slice(-10).map(({ id, subject, predicate, object, kind, attribution, text, evidence }) => ({ id, subject: subject.slice(0, 160), predicate: predicate.slice(0, 120), object: object.slice(0, 160), kind, attribution: attribution.slice(0, 120), text: text.slice(0, 400), evidence: evidence.slice(0, 2).map(e => ({ position: e.position, quote: e.quote.slice(0, 240) })) }));

export class OpenAIProvider implements AnalysisProvider {
  readonly model: string;
  constructor(private readonly apiKey = process.env.OPENAI_API_KEY?.trim(), model = process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL, private readonly request: typeof fetch = fetch, private readonly options: {timeoutMs?:number;maxOutputTokens?:number;retries?:number} = {}) { this.model = model; }

  async json<T>(instructions: string, input: string, name: string, schema: unknown, parse: (value: unknown) => T, signal?: AbortSignal): Promise<T> {
    if (!this.apiKey) throw new ProviderUnavailableError();
    if (input.length > MAX_REQUEST_INPUT_CHARS) throw new Error(`Analysis input exceeds the ${MAX_REQUEST_INPUT_CHARS.toLocaleString()} character request limit.`);
    let last: unknown;
    for (let attempt = 0; attempt <= (this.options.retries??MAX_RETRIES); attempt++) {
      if (signal?.aborted) throw new DOMException('Analysis cancelled', 'AbortError');
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(() => controller.abort(), this.options.timeoutMs??REQUEST_TIMEOUT_MS);
      try {
        const response = await this.request('https://api.openai.com/v1/responses', {
          method: 'POST', signal: controller.signal,
          headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model: this.model, store: false, max_output_tokens: this.options.maxOutputTokens??1800, instructions, input,
            text: { format: schemaFormat(name, schema) } })
        });
        if (!response.ok) {
          if (response.status < 500 && response.status !== 429) throw new Error(`OpenAI request failed (${response.status})`);
          throw new Error(`OpenAI request failed (${response.status})`);
        }
        const payload = await response.json() as { output?: Array<{ content?: Array<{ type?: string; text?: string }> }>; output_text?: string };
        const output = payload.output_text ?? payload.output?.flatMap(item => item.content ?? []).find(part => part.type === 'output_text')?.text;
        if (!output) throw new Error('OpenAI returned no structured output');
        return parse(JSON.parse(output));
      } catch (error) {
        last = error;
        if (signal?.aborted) throw new DOMException('Analysis cancelled', 'AbortError');
        if (attempt >= (this.options.retries??MAX_RETRIES) || (error instanceof Error && /\(4\d\d\)/.test(error.message) && !error.message.includes('(429)'))) throw error;
        await new Promise(resolve => setTimeout(resolve, 250 * 2 ** attempt));
      } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
    }
    throw last;
  }

  async extract(paragraph: Paragraph, priorClaims: Claim[], contextParagraphs: Paragraph[], signal?: AbortSignal) {
    const result = await this.json<{ claims: Candidate[] }>(
      'Extract only useful narrative propositions explicitly supported by the supplied paragraph. Preserve attribution, uncertainty, negation, plans, and reported speech. Do not use outside knowledge. Each claim must cite an exact substring from this paragraph and its exact paragraph position. Include claims that update identity, relationships, events, places, objects, feelings, attitudes, or tone only when supported. Return an empty list when none qualify. '+visualExtractionInstructions,
      JSON.stringify({ context: contextInput(contextParagraphs), paragraph: { position: paragraph.position, text: paragraph.text }, eligiblePriorClaims: priorInput(priorClaims) }), 'paragraph_claims', candidateSchema, value => candidateOutput.parse(value), signal);
    return result.claims;
  }
  async review(paragraph: Paragraph, candidates: Candidate[], priorClaims: Claim[], contextParagraphs: Paragraph[], signal?: AbortSignal) {
    const result = await this.json<{ decisions: SupportDecision[] }>(
      'Review each proposed claim independently against only the supplied paragraph and eligible prior claims. Decide whether its exact wording, attribution and certainty are supported, contradicted, or unclear. Check visual metadata too: category, value, property slot, parent location, narrative time and continuity must all be explicitly supported. An unsupported visual annotation makes the candidate unclear. This is a conservative semantic support check, not a truth check. Return one decision per candidate index.',
      JSON.stringify({ context: contextInput(contextParagraphs), paragraph: { position: paragraph.position, text: paragraph.text }, eligiblePriorClaims: priorInput(priorClaims), candidates }), 'claim_support_review', reviewSchema, value => reviewOutput.parse(value), signal);
    return result.decisions;
  }
  async summarize(level: SummaryLevel, paragraphs: Paragraph[], claims: Claim[], signal?: AbortSignal) {
    const result = await this.json<{ summary: string }>(
      `Write a concise ${level} synopsis using only the supplied bounded inputs and eligible claims. ${level === 'paragraph' ? 'The input passage is original source text.' : 'The input passages are already-reviewed child synopses, not source quotations; condense their supported content and do not treat them as evidence quotes.'} Do not add plot knowledge, foreshadowing, or facts absent from these inputs. Describe beliefs as beliefs and uncertainty as uncertainty.`,
      JSON.stringify({ range: [paragraphs[0]?.position, paragraphs.at(-1)?.position], passages: paragraphs.map(p => ({ position: p.position, text: p.text })), eligibleClaims: priorInput(claims) }), 'bounded_summary', summarySchema, value => summaryOutput.parse(value), signal);
    return result.summary.trim();
  }
  async reviewSummary(text: string, paragraphs: Paragraph[], signal?: AbortSignal) {
    const result = await this.json<{ supported: boolean }>(
      'Check whether every factual assertion in this summary is supported by the supplied source passages, with attribution and uncertainty preserved. Return true only if all assertions are supported; omission is acceptable.',
      JSON.stringify({ summary: text, passages: paragraphs.map(p => ({ position: p.position, text: p.text })) }), 'summary_support_review', summaryReviewSchema, value => summaryReviewOutput.parse(value), signal);
    return result.supported;
  }
}

export function createProvider(): AnalysisProvider { return new OpenAIProvider(); }
