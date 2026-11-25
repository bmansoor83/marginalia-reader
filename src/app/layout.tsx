import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'Marginalia — a quieter way through a book', description: 'Read at your pace, with context that follows your place.' };
export default function RootLayout({children}:{children:React.ReactNode}) { return <html lang="en"><body>{children}</body></html>; }
