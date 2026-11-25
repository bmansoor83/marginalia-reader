import { createHash } from 'node:crypto';
import { libraryDatabase as db } from './storage';

db.exec(`CREATE TABLE IF NOT EXISTS reading_help_cache (
  book TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(book, fingerprint)
)`);
const read = db.prepare('SELECT result FROM reading_help_cache WHERE book=? AND fingerprint=?');
const write = db.prepare('INSERT OR IGNORE INTO reading_help_cache(book,fingerprint,result) VALUES (?,?,?)');

export function fingerprint(parts: unknown) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
export function savedExplanation(book: string, key: string): unknown {
  const row = read.get(book,key);
  return row ? JSON.parse(String(row.result)) : null;
}
export function saveExplanation(book: string, key: string, result: unknown) {
  write.run(book,key,JSON.stringify(result));
}

type Flight<T> = {controller:AbortController; promise:Promise<T>; readers:number};

// A quick second click or a second tab can arrive before the first result is saved.
// Each reader can leave independently. Cancel the model call when nobody needs it.
export function shareRequests<T>() {
  const pending = new Map<string,Flight<T>>();
  return async (key:string, generate:(signal:AbortSignal)=>Promise<T>, signal?:AbortSignal):Promise<T> => {
    signal?.throwIfAborted();
    let flight = pending.get(key);
    if (!flight) {
      const controller = new AbortController();
      flight = {controller, readers:0, promise:generate(controller.signal)};
      pending.set(key,flight);
    }
    const active = flight;
    active.readers++;
    let abort: (()=>void)|undefined;
    try {
      if (!signal) return await active.promise;
      const cancelled = new Promise<never>((_,reject)=>{
        abort=()=>reject(signal.reason);
        signal.addEventListener('abort',abort,{once:true});
        if (signal.aborted) abort();
      });
      return await Promise.race([active.promise,cancelled]);
    } finally {
      if (abort) signal?.removeEventListener('abort',abort);
      if (--active.readers===0) {
        pending.delete(key);
        active.controller.abort();
      }
    }
  };
}
