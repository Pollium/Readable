import { docs } from 'collections/server';
import { type InferPageType, loader } from 'fumadocs-core/source';
import { lucideIconsPlugin } from 'fumadocs-core/source/lucide-icons';

export const source = loader({
    baseUrl: '/docs',
    source: docs.toFumadocsSource(),
    plugins: [lucideIconsPlugin()]
});

export const getPageImage = (page: InferPageType<typeof source>) => {
    const segments = [...page.slugs, 'image.webp'];

    return { segments, url: `/og/docs/${segments.join('/')}` };
};

export const getLLMText = async (page: InferPageType<typeof source>) =>
    `# ${page.data.title}\n\n${await page.data.getText('processed')}`;
