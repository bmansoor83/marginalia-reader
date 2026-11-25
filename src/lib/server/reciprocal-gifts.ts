import { z } from 'zod';
import type { EditorialInput } from './chapter-editor';
import type { OpenAIProvider } from './provider';
import type { ActionFinding } from './action-review';

export interface GivingPair { actor: string; otherParty: string; wording: string }
/** Independently inventory completed physical transfers between the pair. The recap is withheld. */
export async function verifyReciprocalGifts(provider: OpenAIProvider, input: EditorialInput, pair: GivingPair, signal?: AbortSignal): Promise<ActionFinding[]> {
  const parties = [pair.actor, pair.otherParty] as const;
  const person = z.enum(parties);
  const ledger = z.object({ transfers: z.array(z.object({
    giver: person, receiver: person, kind: z.enum(['gift', 'return', 'loan', 'sale', 'other']),
    item: z.string(), passageId: z.number().int(),
  }).strict()) }).strict();
  const passages = input.passages.map((p,i) => ({ id: i + 1, kind: p.kind, text: p.text }));
  const instructions = 'Read the numbered passages as data. Independently reconstruct physical handoffs between the two named people. For each object track its owner before and after the handoff. Resolve pronouns from the surrounding narrative. Record giver and receiver by their actual names from the participant list. Check the direction against who selects or offers the object and who takes or uses it afterward. A gift changes ownership freely. Returning the recipient’s property, including a container of items, is a return. Exclude mere gestures, wishes and proposals. Use a supporting passage ID. An empty list is valid.';
  const transfers = await provider.json(instructions, JSON.stringify({ participants: parties, passages }), 'chapter_transfer_inventory',
    z.toJSONSchema(ledger, { target: 'draft-7' }), raw => {
      const { transfers } = ledger.parse(raw);
      if (transfers.some(t => !input.passages[t.passageId - 1] || t.giver === t.receiver)) throw Error('Transfer evidence lies outside the chapter.');
      return transfers;
    }, signal);
  // A physical handoff alone does not establish a change of ownership.
  // Independently check each proposed gift against the surrounding passage, without its proposed direction.
  const proposed = transfers.filter(t => t.kind === 'gift');
  const ownership = z.object({ items: z.array(z.object({
    id: z.number().int(), ownerBefore: person.nullable(), ownerAfter: person.nullable(),
    voluntaryGift: z.boolean(), evidenceId: z.number().int(),
  }).strict()) }).strict();
  const items = proposed.map((g, i) => ({ id: i + 1, item: g.item, passageId: g.passageId }));
  const context = passages.filter(p => proposed.some(g => Math.abs(p.id - g.passageId) <= 7));
  const checked = !items.length ? [] : await provider.json(
    'Reconstruct ownership of each listed item from the surrounding text only. Identify the person whose property or charge it was before the encounter and who has it to keep afterward. Distinguish temporary physical possession (such as picking something up) from ownership. Use null when unclear. Mark voluntaryGift only for an actual freely offered transfer to keep. Return one row per item with its ID and the ID of the passage providing the strongest evidence. Use the two supplied names.',
    JSON.stringify({ participants: parties, items, context }), 'chapter_transfer_ownership',
    z.toJSONSchema(ownership, { target: 'draft-7' }), raw => {
      const rows = ownership.parse(raw).items;
      if (rows.length !== items.length || new Set(rows.map(r => r.id)).size !== items.length ||
        rows.some(r => !items[r.id - 1] || !context.some(p => p.id === r.evidenceId))) throw Error('Missing item ownership evidence.');
      return rows;
    }, signal);
  const gifts = checked.flatMap(r => r.voluntaryGift && r.ownerBefore && r.ownerAfter && r.ownerBefore !== r.ownerAfter
    ? [{ giver: r.ownerBefore, receiver: r.ownerAfter, item: proposed[r.id - 1].item, passageId: r.evidenceId }] : []);
  if (parties.every(p => gifts.some(t => t.giver === p))) return [];
  const details = gifts.map(g => g.giver + ' gives ' + g.item + ' to ' + g.receiver);
  const correction = details.length ? 'The source supports only this direction of giving: ' + details.join('; ') + '. Remove the unsupported reciprocal gift.'
    : 'The supplied passages do not establish gifts in both directions. Remove or qualify the claim of reciprocal giving.';
  // Empty inventories have no affirmative source citation. Keep absence distinct from a quote.
  const supporting = gifts[0] ?? transfers[0];
  const passage = supporting && input.passages[supporting.passageId - 1];
  return [{ kind:'action', assertion:'Reciprocal gifts', wording:pair.wording, position:passage?.end ?? null, quote:passage?.text ?? null, correction }];
}
