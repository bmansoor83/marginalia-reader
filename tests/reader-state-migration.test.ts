import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DEFAULT_PREFERENCES} from '../src/lib/contracts';
import {openReaderState} from '../src/lib/server/reader-state';

test('a legacy library survives migration, restart and a bookmark update without rewriting the book',async()=>{
  const dir=mkdtempSync(path.join(tmpdir(),'reader-state-upgrade-'));
  const file=path.join(dir,'library.sqlite');
  let db=new DatabaseSync(file);
  try{
    const bookmark={cutoff:3,position:4,zoom:'text',cfi:'chapter2#ben'};
    const prefs={...DEFAULT_PREFERENCES,theme:'night'};
    db.exec('PRAGMA foreign_keys=ON; CREATE TABLE books(id TEXT PRIMARY KEY,detail TEXT NOT NULL,epub_path TEXT NOT NULL)');
    const source={id:'ada',paragraphCount:4,paragraphs:[{text:'sentinel'}]};
    db.prepare("INSERT INTO books VALUES('ada',?,'ada.epub')").run(JSON.stringify({...source,progress:bookmark,preferences:prefs}));
    openReaderState(db);
    db.close();
    db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON');
    const store=openReaderState(db);
    assert.deepEqual(JSON.parse(String(db.prepare('SELECT detail FROM books').get()!.detail)),source);
    db.exec("CREATE TRIGGER forbid_content_writes BEFORE UPDATE ON books BEGIN SELECT RAISE(ABORT,'bookmark rewrote content'); END");
    assert.deepEqual(store.update('ada',{progress:{cutoff:2}}),{progress:{...bookmark,cutoff:2},preferences:prefs});
    db.exec("DELETE FROM books WHERE id='ada'");
    assert.equal(store.update('ada',{}),null);
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
