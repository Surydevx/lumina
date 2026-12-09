import { ReaderShell } from '@/components/reader/ReaderShell';

interface ReaderPageProps {
  params: Promise<{ docId: string }>;
  searchParams: Promise<{ page?: string; annotation?: string }>;
}

export default async function ReaderPage({
  params,
  searchParams,
}: ReaderPageProps) {
  const [{ docId }, sp] = await Promise.all([params, searchParams]);
  const parsedPage = sp.page ? Number.parseInt(sp.page, 10) : NaN;
  const targetPage =
    Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : null;
  const targetAnnotationId =
    typeof sp.annotation === 'string' && sp.annotation.length > 0
      ? sp.annotation
      : null;

  return (
    <ReaderShell
      docId={docId}
      targetPage={targetPage}
      targetAnnotationId={targetAnnotationId}
    />
  );
}
