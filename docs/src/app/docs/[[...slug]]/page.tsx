import { source } from '@/lib/source';
import { getMDXComponents } from '@/components/mdx';
import { notFound } from 'next/navigation';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import type { Metadata } from 'next';

export default async function Page(props: PageProps<'/docs/[[...slug]]'>){
    const { slug } = await props.params;
    const page = source.getPage(slug);
    if(!page) notFound();

    const MDX = page.data.body;

    return (
        <DocsPage toc={page.data.toc} full={page.data.full}>
            <DocsTitle>{page.data.title}</DocsTitle>
            <DocsDescription>{page.data.description}</DocsDescription>
            <DocsBody>
                <MDX components={getMDXComponents({ a: createRelativeLink(source, page) })} />
            </DocsBody>
        </DocsPage>
    );
}

export const generateStaticParams = () => source.generateParams();

export const generateMetadata = async (props: PageProps<'/docs/[[...slug]]'>): Promise<Metadata> => {
    const { slug } = await props.params;
    const page = source.getPage(slug);
    if(!page) notFound();

    return { title: page.data.title, description: page.data.description };
};
