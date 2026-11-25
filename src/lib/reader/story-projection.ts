import {knownThrough} from './knowledge-window';
import type { ConnectionEvent, PeoplePlaceCard, PeoplePlaceFact, StoryGraph } from '../contracts';

const key = (name: string) => name.trim().toLocaleLowerCase();

/** Derive names and aliases from the eligible prefix only; seed IDs never depend on later names. */
export function projectPeoplePlaces(entries: PeoplePlaceFact[], cutoff: number): { cards: PeoplePlaceCard[] } {
  const cards = new Map<string, PeoplePlaceCard>();
  const visible = entries.filter(f => knownThrough(f,cutoff)).sort((a, b) => a.availableThrough - b.availableThrough);
  for (const fact of visible) {
    if (fact.role === 'introduction') {
      cards.set(fact.entityId, { id: fact.entityId, kind: fact.kind, name: fact.name, aliases: [], facts: [fact] });
      continue;
    }
    const card = cards.get(fact.entityId);
    if (!card) continue;
    if (fact.role === 'alias' && key(card.name) !== key(fact.name)) {
      card.aliases = [...card.aliases, card.name].filter((name, index, names) => key(name) !== key(fact.name) && names.findIndex(n => key(n) === key(name)) === index);
      card.name = fact.name;
    }
    if (fact.role === 'alternate-name' && ![card.name, ...card.aliases].some(name => key(name) === key(fact.name))) {
      card.aliases.push(fact.name);
    }
    card.facts.push(fact);
  }
  return { cards: [...cards.values()] };
}

/** Pair IDs are independent of names and event direction; history retains both directions. */
export function projectStoryGraph(events: ConnectionEvent[], cards: PeoplePlaceCard[], cutoff: number): StoryGraph {
  const eligibleCards = projectPeoplePlaces(cards.flatMap(card => card.facts), cutoff).cards;
  const known = new Map(eligibleCards.map(card => [card.id, card]));
  const edges = new Map<string, StoryGraph['edges'][number]>();
  const connected = new Set<string>();
  const eligible = events.filter(event => knownThrough(event,cutoff)
    && event.fromId !== event.toId && known.has(event.fromId) && known.has(event.toId)).sort((a, b) => a.availableThrough - b.availableThrough);
  for (const event of eligible) {
    const [a, b] = [event.fromId, event.toId].sort();
    const id = `connection:${JSON.stringify([a, b])}`;
    const edge = edges.get(id) ?? { id, a, b, history: [] };
    edge.history.push(event);
    edges.set(id, edge);
    connected.add(a); connected.add(b);
  }
  return { nodes: [...known.values()].filter(card => connected.has(card.id)).map(({ id, name, kind }) => ({ id, name, kind })), edges: [...edges.values()] };
}

