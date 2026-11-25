import type {DatabaseSync} from 'node:sqlite';
import {DEFAULT_PREFERENCES,DEFAULT_PROGRESS, type ReaderPreferences,type ReaderProgress} from '../contracts';

export type ReaderState={progress:ReaderProgress; preferences:ReaderPreferences};
type Stored={progress:string; preferences:string; paragraph_count:number};

/** Migrate under a write lock: another worker may open the same library.
 * DDL and the copy commit together, so interruption leaves the old layout intact. */
export function openReaderState(db:DatabaseSync) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reader_state'").get()){
      db.exec(`CREATE TABLE reader_state(
        book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
        paragraph_count INTEGER NOT NULL, progress TEXT NOT NULL, preferences TEXT NOT NULL
      )`);
      db.prepare(`INSERT INTO reader_state
        SELECT id,json_extract(detail,'$.paragraphCount'),coalesce(json_extract(detail,'$.progress'),?),
          coalesce(json_extract(detail,'$.preferences'),?) FROM books`).run(JSON.stringify(DEFAULT_PROGRESS),JSON.stringify(DEFAULT_PREFERENCES));
      db.exec("UPDATE books SET detail=json_remove(detail,'$.progress','$.preferences')");
    }
    db.exec('COMMIT');
  } catch(error){db.exec('ROLLBACK');throw error;}

  const put=db.prepare(`INSERT INTO reader_state VALUES(?,?,?,?)
    ON CONFLICT(book_id) DO UPDATE SET paragraph_count=excluded.paragraph_count,
    progress=excluded.progress, preferences=excluded.preferences`);
  const read=db.prepare('SELECT paragraph_count,progress,preferences FROM reader_state WHERE book_id=?');
  const write=db.prepare('UPDATE reader_state SET progress=?, preferences=? WHERE book_id=?');
  return {
    install(id:string,count:number,state:ReaderState){
      put.run(id,count,JSON.stringify(state.progress),JSON.stringify(state.preferences));
    },
    update(id:string,patch:{advanceOnly?:boolean;progress?:Partial<ReaderProgress>;preferences?:Partial<ReaderPreferences>}):ReaderState|null {
      db.exec('BEGIN IMMEDIATE');
      try {
        const row=read.get(id) as Stored|undefined;
        if(!row){db.exec('COMMIT');return null;}
        const saved:ReaderProgress=JSON.parse(row.progress);
        const progress:ReaderProgress={...DEFAULT_PROGRESS,...saved,...patch.progress};
        const preferences:ReaderPreferences={...DEFAULT_PREFERENCES,...JSON.parse(row.preferences),...patch.preferences};
        progress.position=Math.max(1,Math.min(row.paragraph_count,Math.floor(Number(progress.position)||1)));
        progress.cutoff=Math.max(0,Math.min(row.paragraph_count,Math.floor(Number(progress.cutoff)||0)));
        if(patch.advanceOnly)progress.cutoff=Math.max(saved.cutoff,progress.cutoff);
        if(!['text','paragraph','scene','chapter','book'].includes(progress.zoom))progress.zoom='text';
        preferences.size=Math.max(12,Math.min(40,Number(preferences.size)||20));
        if(!['serif','sans'].includes(preferences.font))preferences.font='serif';
        if(!['system','paper','sepia','night'].includes(preferences.theme))preferences.theme='system';
        write.run(JSON.stringify(progress),JSON.stringify(preferences),id);
        db.exec('COMMIT');
        return {progress,preferences};
      } catch(error){db.exec('ROLLBACK');throw error;}
    }
  };
}
