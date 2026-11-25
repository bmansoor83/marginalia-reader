import { Reader } from '@/components/reader';

export default async function BookPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?:string|string[]; peopleAt?: string | string[]; graphAt?: string | string[]; detail?: string | string[] }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  function paragraph(value: string | string[] | undefined) {
    if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) return undefined;
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : undefined;
  }
  const peopleAt = paragraph(query.peopleAt) || undefined;
  const graphAt = paragraph(query.graphAt);
  const detail = query.detail;
  const previewZoom = peopleAt !== undefined && detail === 'book' ? 'book' : 'chapter';
  return <Reader key={`${id}:${peopleAt ?? 'saved'}:${graphAt ?? ''}:${previewZoom}`} id={id} initialGraph={query.view==='connections'} peopleAt={peopleAt} graphAt={graphAt} previewZoom={previewZoom}/>;
}
