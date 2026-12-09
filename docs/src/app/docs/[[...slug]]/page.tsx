import { getPageImage, source } from '@/lib/source';
import { repository } from '@/lib/layout.shared';
import { getMDXComponents } from '@/components/mdx';
import { notFound } from 'next/navigation';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import type { Metadata } from 'next';
import {
    DocsBody,
    DocsDescription,
    DocsPage,
    DocsTitle,
    MarkdownCopyButton,
    ViewOptionsPopover
} from 'fumadocs-ui/layouts/docs/page';

export default async function Page(props: PageProps<'/docs/[[...slug]]'>){
    const { slug } = await props.params;
    const page = source.getPage(slug);
    if(!page) notFound();

    const MDX = page.data.body;

    return (
        <DocsPage toc={page.data.toc} full={page.data.full}>
            <DocsTitle>{page.data.title}</DocsTitle>
            <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
            <div className="flex flex-row gap-2 items-center border-b pb-6">
                <MarkdownCopyButton markdownUrl={`${page.url}.mdx`} />
                <ViewOptionsPopover
                    markdownUrl={`${page.url}.mdx`}
                    githubUrl={`${repository}/blob/main/docs/content/docs/${page.path}`}
                />
            </div>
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

    return {
        title: page.data.title,
        description: page.data.description,
        openGraph: { images: getPageImage(page).url }
    };
};
