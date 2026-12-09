import { getLLMText, source } from '@/lib/source';
import { notFound } from 'next/navigation';

export const revalidate = false;

export const GET = async (_req: Request, { params }: RouteContext<'/llms.mdx/docs/[[...slug]]'>) => {
    const { slug } = await params;
    const page = source.getPage(slug);
    if(!page) notFound();

    return new Response(await getLLMText(page), { headers: { 'Content-Type': 'text/markdown' } });
};

export const generateStaticParams = () => source.generateParams();
