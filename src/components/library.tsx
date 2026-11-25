'use client';
import { useEffect, useRef, useState } from 'react';
import { BookOpen, BookPlus, LoaderCircle, Search, Trash2, Upload } from 'lucide-react';
import Link from 'next/link';
import type { BookSummary } from '@/lib/contracts';
import { api } from '@/lib/client';

export function Library(){
 const [books,setBooks]=useState<BookSummary[]>([]),[busy,setBusy]=useState(''),[error,setError]=useState(''),[query,setQuery]=useState(''); const input=useRef<HTMLInputElement>(null);
 const refresh=async()=>{try{setBooks((await api.books()).books);setError('')}catch(e){setError(e instanceof Error?e.message:'Could not load library')}};
 useEffect(()=>{void refresh()},[]);
 const handleFile=async(file?:File)=>{if(!file)return;setBusy('Importing EPUB…');setError('');try{const {book}=await api.upload(file);location.href=`/books/${encodeURIComponent(book.id)}`}catch(e){setError(e instanceof Error?e.message:'Import failed')}finally{setBusy('')}};
 const sample=async()=>{setBusy('Preparing the sample…');setError('');try{const {book}=await api.sample();location.href=`/books/${encodeURIComponent(book.id)}`}catch(e){setError(e instanceof Error?e.message:'Sample unavailable');setBusy('')}};
 const remove=async(book:BookSummary)=>{if(!window.confirm(`Remove “${book.title}” and its saved reading data?`))return;try{await api.remove(book.id);setBooks(b=>b.filter(x=>x.id!==book.id))}catch(e){setError(e instanceof Error?e.message:'Could not remove book')}};
 const shown=books.filter(b=>`${b.title} ${b.author}`.toLowerCase().includes(query.toLowerCase()));
 return <main className="library-shell">
   <header className="library-nav"><Link className="brand" href="/"><span className="brand-mark"><BookOpen size={19}/></span><span>margin<span className="brand-dot">.</span></span></Link><div className="nav-note">A reading companion</div><button className="button button-subtle" onClick={()=>input.current?.click()}><Upload size={16}/> Import a book</button><input ref={input} className="visually-hidden" type="file" accept=".epub,application/epub+zip" onChange={e=>void handleFile(e.target.files?.[0])}/></header>
   <section className="library-hero"><span className="eyebrow">YOUR PRIVATE LIBRARY</span><h1>Stay with the story.</h1><p>Read the book as written. Find your place again when you need a hand.</p><div className="hero-actions"><button className="button button-primary" onClick={()=>input.current?.click()}><BookPlus size={17}/> Add an EPUB</button><button className="button button-quiet" onClick={()=>void sample()} disabled={!!busy}><BookOpen size={17}/> Try the sample book</button></div>{busy&&<div className="inline-status"><LoaderCircle size={15} className="spin"/>{busy}</div>}</section>
   {error&&<div className="notice notice-error" role="alert">{error}</div>}
   <section className="library-list"><div className="section-head"><div><span className="eyebrow">PICK UP WHERE YOU LEFT OFF</span><h2>Your books <span className="count">{books.length}</span></h2></div>{books.length>0&&<label className="search-field"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Find a book" aria-label="Find a book"/></label>}</div>
    {!books.length&&!error?<div className="empty-state"><div className="empty-icon"><BookOpen/></div><h3>A little room for a good story.</h3><p>Your books will live here, along with your place and reading settings.</p></div>:null}
    {!!shown.length&&<div className="book-grid">{shown.map(book=><article className="book-card" key={book.id}><Link className="book-open" href={`/books/${encodeURIComponent(book.id)}`}><div className={`book-cover ${book.isSample?'cover-sample':''}`}><span className="cover-kicker">{book.isSample?'A SAMPLE STORY':'IN YOUR LIBRARY'}</span><BookOpen size={29}/><span className="cover-lines"/></div><div className="book-info"><h3>{book.title}</h3><p>{book.author}</p><div className="book-meta"><span>{book.chapterCount} chapters</span><span>·</span><span>{book.paragraphCount} paragraphs</span></div><small>Open your book</small></div></Link><button className="remove-book" title={`Remove ${book.title}`} aria-label={`Remove ${book.title}`} onClick={()=>void remove(book)}><Trash2 size={15}/></button></article>)}</div>}
    {books.length>0&&!shown.length&&<div className="empty-state compact"><p>No books match “{query}”.</p></div>}
   </section><footer className="library-footer"><span>Read at your pace.</span><span>Books stay on this device.</span></footer>
 </main>
}
