import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ParagraphCanvas } from '../src/components/paragraph-canvas';
import type { Paragraph, Summary } from '../src/lib/contracts';

const paragraphs: Paragraph[] = [1,2,3].map(position=>({
  id:`p${position}`,position,chapterId:'c1',sceneId:'s1',href:`c1.xhtml#p${position}`,
  text:`Source paragraph ${position}.`,html:`<p>Source paragraph ${position}.</p>`,
}));
const summary=(position:number,text:string):Summary=>({id:`s${position}`,level:'paragraph',start:position,end:position,text,evidence:[{position,quote:`Source paragraph ${position}.`}],availableThrough:position,revision:0,origin:'sample'});
const render=(summaries:Summary[],cutoff:number,layered=true)=>renderToStaticMarkup(createElement(ParagraphCanvas,{
  paragraphs,summaries,cutoff,layered,busy:false,onJump:()=>{},onPrepare:()=>{},
}));

test('paragraph overview shows available synopses and one progress notice without unread source',()=>{
  const html=render([summary(1,'First synopsis.'),summary(2,'Second synopsis.'),summary(3,'Future interpretation.')],2);
  assert.match(html,/First synopsis\./);
  assert.match(html,/Second synopsis\./);
  assert.doesNotMatch(html,/Source paragraph 3\.|Return to paragraph 3|Paragraph 3</);
  assert.equal((html.match(/Your reading progress ends at paragraph 2/g)||[]).length,1);
  assert.equal((html.match(/class="paragraph-source"/g)||[]).length,2);
  assert.match(html,/class="paragraph-source"[^>]*aria-hidden="true"[^>]*>Source paragraph 2\.<\/p>/);
  const plain=render([summary(1,'First synopsis.')],1,false);
  assert.match(plain,/First synopsis\./);
  assert.doesNotMatch(plain,/paragraph-source|Source paragraph 1\./);
  assert.doesNotMatch(html,/Future interpretation/);
  assert.match(html,/Return to paragraph 1/);
  assert.match(html,/Return to paragraph 2/);
  assert.doesNotMatch(html,/Prepare page summaries/);
});

test('zero progress and a finished book have distinct endings',()=>{
  const initial=render([],0);
  assert.match(initial,/at the start of the book/);
  assert.doesNotMatch(initial,/Source paragraph|paragraph-entry|Prepare page summaries/);
  const complete=render([summary(3,'Third synopsis.')],3);
  assert.doesNotMatch(complete,/Read on in the full text/);
});

test('a broader range or later interpretation cannot substitute for a missing individual paragraph synopsis',()=>{
  const broad={...summary(1,'Combined text.'),end:2};
  const late={...summary(2,'Later interpretation.'),availableThrough:3};
  const html=render([broad,late],2);
  assert.doesNotMatch(html,/Combined text\.|Later interpretation\./);
  assert.equal((html.match(/A synopsis for this paragraph is not ready yet/g)||[]).length,2);
  assert.equal((html.match(/Prepare page summaries/g)||[]).length,1);
});

test('reviewed typographic fragments render one aligned paragraph and baseline remains separate',()=>{
  const source=['Life','before','death.'].map((text,index)=>({...paragraphs[index],text,html:`<p>${text}</p>`}));
  const group:Summary={...summary(1,'Life before death.'),end:3,origin:'extract',availableThrough:3,evidence:source.map(p=>({position:p.position,quote:p.text}))};
  const markup=(visible:Paragraph[],summaries:Summary[],cutoff=3)=>renderToStaticMarkup(createElement(ParagraphCanvas,{
    paragraphs:visible,sourceParagraphs:source,summaries,cutoff,layered:true,busy:false,onJump:()=>{},onPrepare:()=>{},
  }));
  const html=markup(source,[group]);
  assert.equal((html.match(/class="paragraph-entry"/g)||[]).length,1);
  assert.match(html,/Paragraphs 1–3/);
  assert.match(html,/Life before death\./);
  assert.doesNotMatch(html,/Prepare page summaries/);
  assert.equal((markup(source,[]).match(/class="paragraph-entry"/g)||[]).length,3);
  for(const html of [markup(source.slice(1),[group]),markup(source,[group],2),markup(source,[{...group,origin:'model'}])]) {
    assert.doesNotMatch(html,/Life before death\.|Paragraphs 1–3/);
  }
});
